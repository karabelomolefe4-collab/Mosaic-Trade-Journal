/* Mosaic quant analytics — pure functions, no DOM access.
 * Records are plain objects: { date: "YYYY-MM-DD", pnl: Number, risk?: Number, symbol, side, setup }
 * and must be passed in chronological order. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MosaicQuant = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MIN_SAMPLE = 30;

  const sum = values => values.reduce((total, value) => total + value, 0);
  const mean = values => (values.length ? sum(values) / values.length : 0);

  function stdev(values) {
    if (values.length < 2) return 0;
    const m = mean(values);
    return Math.sqrt(sum(values.map(value => (value - m) ** 2)) / (values.length - 1));
  }

  function percentile(sortedValues, p) {
    if (!sortedValues.length) return 0;
    const position = (sortedValues.length - 1) * p;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sortedValues[lower] + (sortedValues[upper] - sortedValues[lower]) * (position - lower);
  }

  // Two-sided 95% Student-t critical values for df = 1..30.
  const T_95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
    2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
    2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
  function tCritical95(df) {
    if (df < 1) return NaN;
    if (df <= 30) return T_95[df - 1];
    if (df <= 60) return 2.0;
    if (df <= 120) return 1.98;
    return 1.96;
  }

  // Standard normal CDF (Abramowitz & Stegun 7.1.26 erf approximation).
  function normalCdf(z) {
    const x = Math.abs(z) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * x);
    const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
    const erf = 1 - poly * Math.exp(-x * x);
    return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function equityAndDrawdown(pnls) {
    const equity = [0];
    const drawdown = [0]; // <= 0, distance below running peak
    let peak = 0, maxDrawdown = 0, longest = 0, currentLength = 0, maxDrawdownIndex = 0;
    pnls.forEach((value, index) => {
      const eq = equity[equity.length - 1] + value;
      equity.push(eq);
      if (eq >= peak) { peak = eq; currentLength = 0; }
      else currentLength++;
      longest = Math.max(longest, currentLength);
      const dd = eq - peak;
      drawdown.push(dd);
      if (-dd > maxDrawdown) { maxDrawdown = -dd; maxDrawdownIndex = index + 1; }
    });
    return {
      equity, drawdown, maxDrawdown, maxDrawdownIndex,
      currentDrawdown: -drawdown[drawdown.length - 1],
      longestDrawdownTrades: longest,
      currentDrawdownTrades: currentLength
    };
  }

  function streaks(pnls) {
    let bestWin = 0, worstLoss = 0, run = 0, runSign = 0;
    pnls.forEach(value => {
      const sign = value > 0 ? 1 : value < 0 ? -1 : 0;
      if (sign !== 0 && sign === runSign) run++;
      else { run = sign === 0 ? 0 : 1; runSign = sign; }
      if (runSign > 0) bestWin = Math.max(bestWin, run);
      if (runSign < 0) worstLoss = Math.max(worstLoss, run);
    });
    return { maxWinStreak: bestWin, maxLossStreak: worstLoss, current: run, currentSign: runSign };
  }

  function groupStats(records, keyFn, labelFn) {
    const groups = new Map();
    records.forEach(record => {
      const key = keyFn(record);
      let group = groups.get(key);
      if (!group) { group = { key, label: labelFn ? labelFn(key, record) : String(key), pnls: [] }; groups.set(key, group); }
      group.pnls.push(record.pnl);
    });
    return [...groups.values()].map(group => {
      const wins = group.pnls.filter(value => value > 0);
      const losses = group.pnls.filter(value => value < 0);
      const grossLoss = Math.abs(sum(losses));
      return {
        key: group.key,
        label: group.label,
        count: group.pnls.length,
        winRate: wins.length / group.pnls.length,
        net: sum(group.pnls),
        expectancy: mean(group.pnls),
        profitFactor: grossLoss ? sum(wins) / grossLoss : (wins.length ? Infinity : null)
      };
    });
  }

  function histogram(values, binCount) {
    if (!values.length) return [];
    const min = Math.min(...values), max = Math.max(...values);
    if (min === max) return [{ lo: min - 0.5, hi: max + 0.5, count: values.length }];
    const bins = Math.max(6, Math.min(binCount || Math.ceil(Math.log2(values.length) + 1) * 2, 24));
    const width = (max - min) / bins;
    const result = Array.from({ length: bins }, (_, i) => ({ lo: min + i * width, hi: min + (i + 1) * width, count: 0 }));
    values.forEach(value => {
      const index = Math.min(bins - 1, Math.floor((value - min) / width));
      result[index].count++;
    });
    return result;
  }

  function volumeSurface(records, options = {}) {
    const buckets = Math.max(6, Math.min(Number(options.buckets) || 14, 24));
    const priceBins = Math.max(6, Math.min(Number(options.priceBins) || 12, 24));
    const values = records.filter(record => Number.isFinite(record.entry) && Number.isFinite(record.quantity) && record.quantity > 0);
    if (!values.length) return null;
    const prices = values.map(record => (Number(record.entry) + Number(record.exit)) / 2);
    const minPrice = Math.min(...prices), maxPrice = Math.max(...prices);
    const span = maxPrice - minPrice || 1;
    const dates = values.map(record => record.date).sort();
    const minDate = dates[0], maxDate = dates[dates.length - 1];
    const minTime = Date.parse(`${minDate}T12:00:00`);
    const maxTime = Date.parse(`${maxDate}T12:00:00`);
    const timeSpan = maxTime - minTime || 864e5;
    const cells = Array.from({ length: buckets }, () => Array(priceBins).fill(0));
    values.forEach(record => {
      const price = (Number(record.entry) + Number(record.exit)) / 2;
      const time = Date.parse(`${record.date}T12:00:00`);
      const column = Math.min(buckets - 1, Math.max(0, Math.floor(((time - minTime) / timeSpan) * buckets)));
      const row = Math.min(priceBins - 1, Math.max(0, Math.floor(((price - minPrice) / span) * priceBins)));
      cells[column][row] += Number(record.quantity);
    });
    const peak = Math.max(1, ...cells.flat());
    return { buckets, priceBins, minPrice, maxPrice, minDate, maxDate, peak, cells };
  }

  /* Bootstrap Monte Carlo: resample the trade P&Ls with replacement, keeping the
   * same number of trades, and look at the spread of outcomes. Seeded so the
   * numbers are stable between renders. This assumes trades are independent and
   * that the future resembles the past sample — treat it as a sanity check, not a forecast. */
  function monteCarlo(pnls, options = {}) {
    const n = pnls.length;
    const sims = options.sims || 1000;
    const maxPoints = options.points || 60;
    if (n < 2) return null;
    const rng = mulberry32(options.seed || 20260101);
    const stepCount = Math.min(n, maxPoints);
    const steps = Array.from({ length: stepCount }, (_, i) => Math.max(1, Math.round((i + 1) * n / stepCount)));
    const atStep = steps.map(() => new Float64Array(sims));
    const finals = new Float64Array(sims);
    const drawdowns = new Float64Array(sims);
    for (let s = 0; s < sims; s++) {
      let equity = 0, peak = 0, worst = 0, pointer = 0;
      for (let i = 1; i <= n; i++) {
        equity += pnls[Math.floor(rng() * n)];
        if (equity > peak) peak = equity;
        else if (peak - equity > worst) worst = peak - equity;
        while (pointer < steps.length && steps[pointer] === i) { atStep[pointer][s] = equity; pointer++; }
      }
      finals[s] = equity;
      drawdowns[s] = worst;
    }
    const bands = steps.map((step, k) => {
      const sorted = Float64Array.from(atStep[k]).sort();
      return { step, p5: percentile(sorted, .05), p25: percentile(sorted, .25), p50: percentile(sorted, .5), p75: percentile(sorted, .75), p95: percentile(sorted, .95) };
    });
    const sortedFinals = Float64Array.from(finals).sort();
    const sortedDrawdowns = Float64Array.from(drawdowns).sort();
    let profitable = 0;
    for (let s = 0; s < sims; s++) if (finals[s] > 0) profitable++;
    return {
      sims, trades: n, bands,
      finalP5: percentile(sortedFinals, .05), finalP50: percentile(sortedFinals, .5), finalP95: percentile(sortedFinals, .95),
      probProfit: profitable / sims,
      drawdownP50: percentile(sortedDrawdowns, .5), drawdownP95: percentile(sortedDrawdowns, .95)
    };
  }

  function analyze(records, options = {}) {
    const pnls = records.map(record => record.pnl);
    const n = pnls.length;
    if (!n) return null;
    const wins = pnls.filter(value => value > 0);
    const losses = pnls.filter(value => value < 0);
    const grossWin = sum(wins), grossLoss = Math.abs(sum(losses));
    const avgWin = wins.length ? grossWin / wins.length : 0;
    const avgLoss = losses.length ? grossLoss / losses.length : 0;
    const winRate = wins.length / n;
    const m = mean(pnls), sd = stdev(pnls);
    const downside = Math.sqrt(sum(pnls.map(value => Math.min(0, value) ** 2)) / n);
    const payoff = avgLoss ? avgWin / avgLoss : null;
    const book = equityAndDrawdown(pnls);
    const net = sum(pnls);

    // Statistical edge: is mean P&L per trade distinguishable from zero?
    const se = n > 1 ? sd / Math.sqrt(n) : 0;
    const tStat = se ? m / se : null;
    const crit = tCritical95(n - 1);
    const ci = se ? [m - crit * se, m + crit * se] : null;
    const pValue = tStat !== null && n >= MIN_SAMPLE ? 2 * (1 - normalCdf(Math.abs(tStat))) : null;
    const requiredTrades = m !== 0 && sd ? Math.ceil((1.96 * sd / Math.abs(m)) ** 2) : null;

    // R-multiples, only for trades that have a planned risk amount.
    const rValues = records.filter(record => Number.isFinite(record.risk) && record.risk > 0).map(record => record.pnl / record.risk);
    const rSd = stdev(rValues);
    const sqn = rValues.length >= 2 && rSd ? Math.sqrt(Math.min(rValues.length, 100)) * mean(rValues) / rSd : null;

    const kelly = payoff !== null && losses.length ? winRate - (1 - winRate) / payoff : null;

    const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
    const dayOf = record => new Date(`${record.date}T12:00:00`).getDay();

    return {
      count: n, wins: wins.length, losses: losses.length, winRate, net,
      avgWin, avgLoss, payoff, expectancy: m, stdev: sd,
      profitFactor: grossLoss ? grossWin / grossLoss : (grossWin ? Infinity : null),
      sharpePerTrade: sd ? m / sd : null,
      sortinoPerTrade: downside ? m / downside : null,
      maxDrawdown: book.maxDrawdown, currentDrawdown: book.currentDrawdown,
      longestDrawdownTrades: book.longestDrawdownTrades, currentDrawdownTrades: book.currentDrawdownTrades,
      recoveryFactor: book.maxDrawdown ? net / book.maxDrawdown : null,
      equity: book.equity, drawdown: book.drawdown,
      streaks: streaks(pnls),
      tStat, ci, pValue, requiredTrades, smallSample: n < MIN_SAMPLE,
      rCount: rValues.length, expectancyR: rValues.length ? mean(rValues) : null, sqn,
      kelly,
      histogram: histogram(pnls),
      byWeekday: groupStats(records, dayOf, key => weekdayNames[key])
        .sort((a, b) => weekdayOrder.indexOf(a.key) - weekdayOrder.indexOf(b.key)),
      bySymbol: groupStats(records, record => record.symbol).sort((a, b) => b.count - a.count || b.net - a.net),
      bySide: groupStats(records, record => record.side),
      monteCarlo: n >= 10 ? monteCarlo(pnls, options.monteCarlo) : null
    };
  }

  return { analyze, groupStats, monteCarlo, equityAndDrawdown, streaks, percentile, volumeSurface, mean, stdev, normalCdf, tCritical95, MIN_SAMPLE };
});
