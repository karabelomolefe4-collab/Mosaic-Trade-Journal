/* Mosaic market module — pure functions (no DOM, no network), unit-tested in Node.
 * Candles are arrays: [date "YYYY-MM-DD", open, high, low, close, volume]. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MosaicMarket = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const D = 0, O = 1, H = 2, L = 3, C = 4, V = 5;

  /* ---------- indicators ---------- */
  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  // Wilder's ATR.
  function atr(candles, period) {
    const out = new Array(candles.length).fill(null);
    let prev = null, running = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const tr = i === 0 ? c[H] - c[L] : Math.max(c[H] - c[L], Math.abs(c[H] - candles[i - 1][C]), Math.abs(c[L] - candles[i - 1][C]));
      if (i < period) {
        running += tr;
        if (i === period - 1) { prev = running / period; out[i] = prev; }
      } else {
        prev = (prev * (period - 1) + tr) / period;
        out[i] = prev;
      }
    }
    return out;
  }

  function percentRank(series, index, lookback) {
    const value = series[index];
    if (value === null || value === undefined) return null;
    const window = series.slice(Math.max(0, index - lookback + 1), index + 1).filter(v => v !== null);
    if (window.length < 20) return null;
    return window.filter(v => v <= value).length / window.length;
  }

  /* ---------- symbols ---------- */
  const FX = new Set(["USD", "EUR", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD", "ZAR", "SEK", "NOK", "MXN", "SGD", "HKD", "TRY", "PLN", "CNH"]);
  const CRYPTO = ["BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "DOGE", "LTC", "AVAX", "LINK", "DOT", "MATIC", "TRX"];
  const PROXIES = {
    XAUUSD: ["GC=F", "Gold futures"], XAGUSD: ["SI=F", "Silver futures"],
    USOIL: ["CL=F", "WTI crude futures"], WTI: ["CL=F", "WTI crude futures"], XTIUSD: ["CL=F", "WTI crude futures"],
    UKOIL: ["BZ=F", "Brent futures"], BRENT: ["BZ=F", "Brent futures"], XBRUSD: ["BZ=F", "Brent futures"],
    US30: ["^DJI", "Dow Jones index"], DJ30: ["^DJI", "Dow Jones index"],
    NAS100: ["^NDX", "Nasdaq 100 index"], USTEC: ["^NDX", "Nasdaq 100 index"], US100: ["^NDX", "Nasdaq 100 index"],
    SPX500: ["^GSPC", "S&P 500 index"], US500: ["^GSPC", "S&P 500 index"],
    GER40: ["^GDAXI", "DAX index"], DE40: ["^GDAXI", "DAX index"], DAX: ["^GDAXI", "DAX index"],
    UK100: ["^FTSE", "FTSE 100 index"], JP225: ["^N225", "Nikkei 225 index"], JPN225: ["^N225", "Nikkei 225 index"]
  };


  function symbolToProvider(rawSymbol, overrides = {}) {
    const symbol = String(rawSymbol || "").toUpperCase().trim();
    if (!symbol) return null;
    if (overrides[symbol]) return Object.assign({ note: "Custom mapping" }, overrides[symbol]);
    const bare = symbol.replace(/[^A-Z0-9]/g, "");
    const crypto = CRYPTO.find(base => new RegExp(`^${base}(USDT|USD|USDC)$`).test(bare));
    if (crypto) return { provider: "binance", symbol: `${crypto}USDT`, yahoo: `${crypto}-USD`, note: "" };
    if (PROXIES[bare]) return { provider: "yahoo", symbol: PROXIES[bare][0], note: `Charted with ${PROXIES[bare][1]}; prices differ slightly from broker CFDs.` };
    if (/^[A-Z]{6}$/.test(bare) && FX.has(bare.slice(0, 3)) && FX.has(bare.slice(3))) {
      return { provider: "yahoo", symbol: `${bare}=X`, note: "Forex has no central volume, so volume is usually empty. Import MT5 tick-volume CSV for volume." };
    }
    return { provider: "yahoo", symbol: symbol.replace(/\s+/g, "-"), note: "" };
  }

  function currenciesFromSymbol(rawSymbol) {
    const bare = String(rawSymbol || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const found = new Set();
    if (/^[A-Z]{6}$/.test(bare) && FX.has(bare.slice(0, 3)) && FX.has(bare.slice(3))) { found.add(bare.slice(0, 3)); found.add(bare.slice(3)); }
    else if (/^(XAU|XAG)(USD|EUR)$/.test(bare)) { found.add("USD"); }
    else if (CRYPTO.some(base => bare.startsWith(base))) found.add("USD");
    else if (PROXIES[bare]) found.add(/^(UK100)$/.test(bare) ? "GBP" : /^(GER40|DE40|DAX)$/.test(bare) ? "EUR" : /^(JP225|JPN225)$/.test(bare) ? "JPY" : "USD");
    else if (/^[A-Z]{1,5}$/.test(bare)) found.add("USD");
    return [...found];
  }

  /* ---------- parsers: price data ---------- */
  const isNum = x => typeof x === "number" && Number.isFinite(x);

  function parseYahoo(json) {
    const result = json && json.chart && json.chart.result && json.chart.result[0];
    if (!result) {
      const description = json && json.chart && json.chart.error && json.chart.error.description;
      throw new Error(description || "Yahoo returned no data for this symbol.");
    }
    const offset = (result.meta && result.meta.gmtoffset) || 0;
    const q = result.indicators && result.indicators.quote && result.indicators.quote[0];
    if (!result.timestamp || !q) return [];
    const out = [];
    result.timestamp.forEach((t, i) => {
      const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
      if (![o, h, l, c].every(isNum)) return;
      const date = new Date((t + offset) * 1000).toISOString().slice(0, 10);
      const row = [date, o, h, l, c, isNum(q.volume && q.volume[i]) ? q.volume[i] : 0];
      if (out.length && out[out.length - 1][D] === date) out[out.length - 1] = row; else out.push(row);
    });
    return out;
  }

  function parseBinance(rows) {
    if (!Array.isArray(rows)) throw new Error("Unexpected Binance response.");
    return rows.map(r => [new Date(r[0]).toISOString().slice(0, 10), +r[1], +r[2], +r[3], +r[4], +r[5]]).filter(r => r.slice(1).every(isNum));
  }

  function splitLine(line, delimiter) { return line.split(delimiter).map(cell => cell.trim().replace(/^"|"$/g, "")); }
  function normDate(text) {
    const m = String(text).trim().match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }

  // Accepts MT5 exports ("<DATE> <TIME> <OPEN> ... <TICKVOL> <VOL> <SPREAD>") and generic Date,Open,High,Low,Close[,Volume].
  // Intraday rows are rolled up into daily candles.
  function parseCandlesCsv(text) {
    const lines = String(text).split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) throw new Error("The file has no price rows.");
    const delimiter = [",", ";", "\t"].map(d => [d, lines[0].split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const headers = splitLine(lines[0], delimiter).map(h => h.toLowerCase().replace(/[<>_\s]/g, ""));
    const col = (...names) => headers.findIndex(h => names.includes(h));
    const idx = {
      date: col("date", "time", "datetime", "timestamp", "gmttime"), open: col("open"), high: col("high"), low: col("low"), close: col("close", "price"),
      vol: col("tickvol", "tickvolume", "volume", "vol", "realvolume")
    };
    const mtVolume = col("vol", "realvolume");
    if (idx.date < 0 || idx.open < 0 || idx.high < 0 || idx.low < 0 || idx.close < 0) throw new Error("Could not find Date, Open, High, Low and Close columns.");
    const volIndex = idx.vol >= 0 && headers[idx.vol] !== "vol" ? idx.vol : (idx.vol >= 0 ? idx.vol : mtVolume);
    const byDate = new Map();
    for (const line of lines.slice(1)) {
      const cells = splitLine(line, delimiter);
      const date = normDate(cells[idx.date]);
      const [o, h, l, c] = [idx.open, idx.high, idx.low, idx.close].map(i => parseFloat(String(cells[i]).replace(/,/g, "")));
      const v = volIndex >= 0 ? parseFloat(String(cells[volIndex]).replace(/,/g, "")) || 0 : 0;
      if (!date || ![o, h, l, c].every(isNum)) continue;
      const day = byDate.get(date);
      if (!day) byDate.set(date, [date, o, h, l, c, v]);
      else { day[H] = Math.max(day[H], h); day[L] = Math.min(day[L], l); day[C] = c; day[V] += v; }
    }
    const out = [...byDate.values()].sort((a, b) => a[D].localeCompare(b[D]));
    if (!out.length) throw new Error("No valid price rows were found.");
    return out;
  }

  /* ---------- trade context & review ---------- */
  function barIndexOnOrBefore(candles, date) {
    let lo = 0, hi = candles.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid][D] <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
  }

  /* Context for one trade. SMA/ATR come from the bar BEFORE the trade date (what you could see at the open),
   * day range/volume come from the trade-date bar. Daily data cannot say what happened intraday. */
  function tradeContext(trade, candles, opts = {}) {
    const fast = opts.smaFast || 20, slow = opts.smaSlow || 50, atrPeriod = opts.atrPeriod || 14;
    const i = barIndexOnOrBefore(candles, trade.date);
    if (i < 1) return null;
    const bar = candles[i];
    if (bar[D] !== trade.date && (new Date(trade.date) - new Date(bar[D])) / 864e5 > 5) return null; // no data near that date
    const closes = candles.map(c => c[C]);
    const smaFast = sma(closes, fast), smaSlow = sma(closes, slow), atrSeries = atr(candles, atrPeriod);
    const p = i - 1; // last completed bar before the trade date
    const direction = trade.side === "Short" ? -1 : 1;
    const entry = Number(trade.entry), exit = Number(trade.exit), qty = Number(trade.quantity);
    const ctx = { date: bar[D], index: i, bar, smaFastValue: smaFast[p], smaSlowValue: smaSlow[p] };
    if (smaFast[p] !== null) {
      const slopeFrom = smaFast[p - 5] ?? null;
      ctx.smaSlope = slopeFrom ? (smaFast[p] - slopeFrom) / slopeFrom : null;
      ctx.priceVsSma = (entry - smaFast[p]) / smaFast[p];
      const above = entry > smaFast[p];
      const rising = ctx.smaSlope !== null ? ctx.smaSlope > 0 : null;
      const flat = ctx.smaSlope !== null && Math.abs(ctx.smaSlope) < 0.0005;
      ctx.alignment = flat ? "flat" : (above === (direction === 1) && (rising === null || rising === (direction === 1))) ? "with" : "against";
    } else ctx.alignment = null;
    ctx.atr = atrSeries[p];
    ctx.atrPct = ctx.atr !== null ? ctx.atr / candles[p][C] : null;
    ctx.atrRank = percentRank(atrSeries.map((a, k) => (a === null ? null : a / candles[k][C])), p, 120);
    ctx.volRegime = ctx.atrRank === null ? null : ctx.atrRank >= 0.67 ? "high" : ctx.atrRank <= 0.33 ? "low" : "normal";
    ctx.distanceAtr = ctx.atr ? (entry - (smaFast[p] ?? entry)) * direction / ctx.atr : null;
    ctx.dayRange = bar[H] - bar[L];
    ctx.rangeVsAtr = ctx.atr ? ctx.dayRange / ctx.atr : null;
    const volumes = candles.slice(Math.max(0, i - 20), i).map(c => c[V]);
    const avgVolume = volumes.length ? volumes.reduce((a, b) => a + b, 0) / volumes.length : 0;
    ctx.volumeRatio = bar[V] > 0 && avgVolume > 0 ? bar[V] / avgVolume : null;
    // Excursions bounded by the trade-date range (upper bounds on what was possible that day).
    const inRange = x => x >= bar[L] && x <= bar[H];
    ctx.dayContainsEntry = inRange(entry);
    ctx.maxFavourable = Math.max(0, direction === 1 ? bar[H] - entry : entry - bar[L]);
    ctx.maxAdverse = Math.max(0, direction === 1 ? entry - bar[L] : bar[H] - entry);
    ctx.captured = (exit - entry) * direction;
    ctx.efficiency = ctx.maxFavourable > 0 && ctx.captured > 0 ? Math.min(1, ctx.captured / ctx.maxFavourable) : null;
    ctx.potentialProfit = ctx.maxFavourable * qty;
    if (Number(trade.risk) > 0 && qty > 0) {
      ctx.stopDistance = Number(trade.risk) / qty;
      ctx.maxAdverseVsStop = ctx.maxAdverse / ctx.stopDistance;
      ctx.potentialR = ctx.potentialProfit / Number(trade.risk);
    }
    return ctx;
  }

  const fmtPct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;

  function reviewTrade(trade, pnlValue, ctx, settings = {}, rules = []) {
    const tips = [];
    const add = (level, title, detail) => tips.push({ level, title, detail });
    const risk = Number(trade.risk);
    if (!(risk > 0)) add("warn", "No planned risk recorded", "Without a stop-loss amount you cannot measure R-multiples, SQN or position risk. Decide the dollar risk before you enter.");
    else {
      if (settings.accountSize > 0 && settings.maxRiskPct > 0) {
        const pct = risk / settings.accountSize * 100;
        if (pct > settings.maxRiskPct) add("warn", `Risk was ${pct.toFixed(1)}% of the account`, `Your limit is ${settings.maxRiskPct}% per trade. Size down or tighten the stop to stay inside it.`);
        else add("good", `Risk was ${pct.toFixed(1)}% of the account`, `Inside your ${settings.maxRiskPct}% limit.`);
      }
      const r = pnlValue / risk;
      add(r >= 1 ? "good" : r < -1.05 ? "warn" : "info", `Result: ${r >= 0 ? "+" : ""}${r.toFixed(2)}R`, r < -1.05 ? "The loss was bigger than the planned risk, so the stop was moved, slipped or not respected." : "Measured against the amount you planned to lose.");
    }
    const grossMove = Math.abs((Number(trade.exit) - Number(trade.entry)) * Number(trade.quantity));
    if (trade.pnlOverride === undefined && Number(trade.fees) > 0 && grossMove > 0 && Number(trade.fees) / grossMove > 0.2) {
      add("warn", "Fees ate a large share of the move", `Fees were ${fmtPct(Number(trade.fees) / grossMove, 0)} of the gross price move. Trade larger moves or cheaper execution.`);
    }
    if (ctx) {
      const fastLabel = `SMA${settings.smaFast || 20}`;
      if (ctx.alignment === "against") add("warn", `Traded against the ${fastLabel} trend`, `Entry was ${trade.side === "Long" ? "below" : "above"} a ${ctx.smaSlope !== null && ctx.smaSlope > 0 ? "rising" : "falling"} ${fastLabel}. If your plan needs trend alignment, this entry broke the filter.`);
      else if (ctx.alignment === "with") add("good", `With the ${fastLabel} trend`, "Entry direction matched the side of a sloping SMA.");
      else if (ctx.alignment === "flat") add("info", `${fastLabel} was flat`, "A flat average gives no trend edge. Range conditions favour mean-reversion setups over trend entries.");
      if (ctx.distanceAtr !== null && ctx.distanceAtr > 2) add("warn", "Entry was extended from the average", `Entry sat ${ctx.distanceAtr.toFixed(1)} ATR from the ${fastLabel}. Chasing extended moves gives poor reward-to-risk; wait for a pullback.`);
      if (ctx.rangeVsAtr !== null && ctx.rangeVsAtr > 1.6) add("info", "Unusually volatile day", `The day's range was ${ctx.rangeVsAtr.toFixed(1)}× the prior ATR. On days like this, wider stops with smaller size or standing aside can both be sensible.`);
      if (ctx.volRegime === "low" && pnlValue < 0) add("info", "Low-volatility regime", "ATR was in the bottom third of its recent range. Breakouts fail more often in quiet markets.");
      if (ctx.volumeRatio !== null) add(ctx.volumeRatio < 0.7 ? "info" : "info", `Volume ${ctx.volumeRatio.toFixed(1)}× the 20-day average`, ctx.volumeRatio < 0.7 ? "Thin participation, so moves are less trustworthy." : ctx.volumeRatio > 1.5 ? "Heavy participation. Moves have more conviction." : "Normal participation.");
      if (ctx.efficiency !== null && ctx.efficiency < 0.35) add("info", `Captured about ${fmtPct(ctx.efficiency, 0)} of the day's favourable move`, "A trailing stop or a scale-out plan could have kept more of it. Daily data only gives an upper bound.");
      if (ctx.potentialProfit > 0 && pnlValue > 0 && pnlValue < ctx.potentialProfit * 0.35) add("info", "Profit left on the table", `The day's range allowed up to roughly ${ctx.potentialProfit.toFixed(2)} on this size; you kept ${pnlValue.toFixed(2)}.`);
      if (ctx.maxAdverseVsStop !== undefined && ctx.maxAdverseVsStop > 1 && pnlValue > 0) add("warn", "Stop may have been too tight or luck was involved", `Price moved ${ctx.maxAdverseVsStop.toFixed(1)}× your stop distance against you that day, yet you won. Check where the stop actually sat.`);
      if (ctx.maxAdverseVsStop !== undefined && ctx.maxAdverseVsStop <= 0.5 && pnlValue < 0) add("info", "Loss despite shallow adverse move", "Price never travelled far against entry on this day. The loss may have come from a later day or a discretionary exit.");
    } else {
      add("info", "No price data for technical review", "Fetch market data (Market tab) or import a price CSV for this symbol to see SMA, volatility and volume context.");
    }
    const checks = trade.rules || {};
    const broken = rules.filter(rule => checks[rule.id] === false).map(rule => rule.text);
    const followed = rules.filter(rule => checks[rule.id] === true).length;
    if (broken.length) add("warn", `Broke ${broken.length} rule${broken.length > 1 ? "s" : ""}`, broken.join(" · "));
    else if (followed) add("good", "Followed every rule you checked", "Discipline held on this trade.");
    return tips;
  }

  /* ---------- parsers: news ---------- */
  function parseCalendar(json) {
    if (!Array.isArray(json)) throw new Error("Unexpected calendar format.");
    return json.map(e => {
      const time = Date.parse(e.date);
      return {
        title: String(e.title || ""), currency: String(e.country || "").toUpperCase(), impact: String(e.impact || "Low"),
        time: Number.isNaN(time) ? null : time, forecast: e.forecast || "", previous: e.previous || "", actual: e.actual || ""
      };
    }).filter(e => e.title && e.time !== null);
  }

  function stripHtml(text) { return String(text || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim(); }

  function parseRss(text, source, ParserImpl) {
    const Parser = ParserImpl || (typeof DOMParser !== "undefined" ? DOMParser : null);
    if (!Parser) throw new Error("No XML parser available.");
    const doc = new Parser().parseFromString(text, "text/xml");
    if (doc.querySelector && doc.querySelector("parsererror")) throw new Error("The feed is not valid XML.");
    const nodes = [...doc.querySelectorAll("item, entry")];
    return nodes.map(node => {
      const get = name => { const el = node.querySelector(name); return el ? el.textContent : ""; };
      const linkEl = node.querySelector("link");
      const link = linkEl ? (linkEl.getAttribute("href") || linkEl.textContent || "").trim() : "";
      const time = Date.parse(get("pubDate") || get("published") || get("updated") || get("dc\\:date"));
      return { title: stripHtml(get("title")), link, time: Number.isNaN(time) ? null : time, summary: stripHtml(get("description") || get("summary")).slice(0, 220), source };
    }).filter(item => item.title);
  }

  /* ---------- "will it move the market?" scoring ---------- */
  const EVENT_WEIGHTS = [
    [/non[- ]?farm|nfp|employment change|unemployment rate|adp/i, 3, "Jobs data is one of the most volatile releases"],
    [/\bcpi\b|inflation|\bppi\b|pce/i, 3, "Inflation data drives rate expectations"],
    [/fomc|federal funds|interest rate|rate decision|cash rate|bank rate|monetary policy|mpc|refinancing/i, 3, "Central-bank rate decisions reprice currencies"],
    [/press conference|speaks|speech|testifies|statement|minutes|powell|lagarde|bailey|ueda|governor/i, 2, "Central-bank commentary can shift rate expectations"],
    [/gdp|retail sales|pmi|ism|trade balance|consumer confidence|housing|durable/i, 1.5, "Growth indicators can confirm or challenge the trend"]
  ];

  function scoreEvent(event, myCurrencies = [], now = Date.now()) {
    const base = { High: 3, Medium: 1.8, Low: 0.8, Holiday: 0.2 }[event.impact] ?? 0.8;
    let score = base, reasons = [];
    if (/^high$/i.test(event.impact)) reasons.push("Rated high impact by the calendar");
    const hit = EVENT_WEIGHTS.find(([regex]) => regex.test(event.title));
    if (hit) { score += hit[1]; reasons.push(hit[2]); }
    const mine = myCurrencies.includes(event.currency) || event.currency === "ALL";
    if (mine) { score *= 1.5; reasons.push(`Touches ${event.currency}, which is in pairs you trade`); }
    const hours = (event.time - now) / 36e5;
    if (hours >= -1 && hours <= 24) { score *= 1.3; reasons.push(hours < 0 ? "Just released" : hours < 1 ? "Releases within the hour" : "Releases within 24 hours"); }
    else if (hours < -1) score *= 0.2;
    return { score, reasons, mine, hours };
  }

  const NEWS_KEYWORDS = [
    [/fed\b|fomc|powell|federal reserve/i, 3, ["USD"]], [/\becb\b|lagarde/i, 3, ["EUR"]], [/\bboe\b|bank of england|bailey/i, 3, ["GBP"]],
    [/\bboj\b|bank of japan|ueda|intervention/i, 3, ["JPY"]], [/\bsnb\b|swiss national/i, 2.5, ["CHF"]], [/\brba\b/i, 2.5, ["AUD"]], [/\brbnz\b/i, 2.5, ["NZD"]], [/bank of canada|\bboc\b/i, 2.5, ["CAD"]],
    [/non[- ]?farm|payrolls|nfp|jobs report/i, 3, ["USD"]], [/\bcpi\b|inflation|\bpce\b|\bppi\b/i, 2.5, []], [/rate (cut|hike|decision)|raises rates|cuts rates|interest rate/i, 2.5, []],
    [/tariff|sanction|war|ceasefire|missile|strike|attack|invasion|shutdown|default|downgrade/i, 2, []], [/recession|crisis|crash|plunge|surge|soar|tumble|record high|record low/i, 1.5, []],
    [/gold|xau/i, 1, ["USD"]], [/oil|opec|crude/i, 1, []], [/bitcoin|btc|crypto|etf/i, 1, []],
    [/dollar|\busd\b/i, 0.8, ["USD"]], [/euro\b|\beur\b/i, 0.8, ["EUR"]], [/sterling|pound|\bgbp\b/i, 0.8, ["GBP"]], [/\byen\b|\bjpy\b/i, 0.8, ["JPY"]]
  ];

  function scoreHeadline(item, myCurrencies = [], now = Date.now()) {
    let score = 0; const currencies = new Set(); const text = `${item.title} ${item.summary || ""}`;
    NEWS_KEYWORDS.forEach(([regex, weight, tags]) => { if (regex.test(text)) { score += weight; tags.forEach(t => currencies.add(t)); } });
    const mine = [...currencies].some(c => myCurrencies.includes(c));
    if (mine) score *= 1.4;
    const ageHours = item.time ? (now - item.time) / 36e5 : 24;
    score *= ageHours < 2 ? 1.3 : ageHours < 12 ? 1 : 0.6;
    return { score, currencies: [...currencies], mine, mover: score >= 4 };
  }

  return { sma, atr, percentRank, symbolToProvider, currenciesFromSymbol, parseYahoo, parseBinance, parseCandlesCsv, barIndexOnOrBefore, tradeContext, reviewTrade, parseCalendar, parseRss, stripHtml, scoreEvent, scoreHeadline, EVENT_WEIGHTS };
});
