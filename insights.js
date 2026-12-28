/* Mosaic insights — market data, trade review, Market tab and quant context. Browser-only UI over market.js. */
(function () {
  "use strict";
  const app = window.MosaicApp;
  const M = window.MosaicMarket;
  const PB = window.MosaicPlaybook;
  if (!app || !M || !PB) return;
  const { $, $$, escapeHtml, money, pnl } = app;

  /* ---------- helpers ---------- */
  const DAY = 864e5;
  const todayKey = () => new Date().toISOString().slice(0, 10);
  const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
  const signed = v => `${v > 0 ? "+" : ""}${money(v)}`;
  const tone = v => (v > 0 ? "positive" : v < 0 ? "negative" : "");
  const pct = (v, d = 1) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(d)}%`);
  const ago = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const fmtPrice = v => { const a = Math.abs(v); return v.toFixed(a >= 100 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : 5); };
  const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; } catch { return fallback; } };
  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (error) { console.error("Could not cache market data.", error); return false; }
  }
  const settings = () => PB.settings();

  async function getText(url) {
    if (window.mosaicNet) {
      const result = await window.mosaicNet.fetchText(url);
      if (!result.ok) throw new Error(result.error || `HTTP ${result.status}`);
      return result.text;
    }
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      throw new Error("Live data needs the desktop app, because browsers block these requests.");
    }
  }

  function chartColors() {
    const style = getComputedStyle(document.documentElement);
    const read = name => style.getPropertyValue(name).trim();
    return { accent: read("--chart-accent"), red: read("--chart-red"), green: read("--chart-green"), grid: read("--chart-grid"), text: read("--chart-text"), ink: read("--chart-ink"), blue: read("--chart-blue"), violet: read("--chart-violet") };
  }

  function node(parent, name, attrs = {}, text) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attrs).forEach(([k, v]) => element.setAttribute(k, v));
    if (text !== undefined) element.textContent = text;
    parent.appendChild(element);
    return element;
  }

  /* ---------- candle cache + providers ---------- */
  const CANDLE_KEY = "mosaic.candles.v1";
  const candleCache = readJson(CANDLE_KEY, {});
  const persistCandles = () => {
    if (writeJson(CANDLE_KEY, candleCache)) return;
    Object.keys(candleCache).filter(k => !k.startsWith("csv:")).sort((a, b) => candleCache[a].fetchedAt - candleCache[b].fetchedAt).slice(0, 3).forEach(k => delete candleCache[k]);
    writeJson(CANDLE_KEY, candleCache);
  };

  async function fetchYahoo(symbol, from, to) {
    const p1 = Math.floor(Date.parse(`${from}T00:00:00Z`) / 1000), p2 = Math.floor(Date.parse(`${to}T00:00:00Z`) / 1000) + 86400;
    let lastError;
    for (const host of ["query1", "query2"]) {
      try {
        const text = await getText(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d`);
        return M.parseYahoo(JSON.parse(text));
      } catch (error) { lastError = error; }
    }
    throw lastError;
  }

  async function fetchBinance(symbol, from, to) {
    let start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`) + DAY;
    const out = [];
    for (let page = 0; page < 4 && start < end; page++) {
      let rows, lastError;
      for (const host of ["api.binance.com", "data-api.binance.vision"]) {
        try { rows = JSON.parse(await getText(`https://${host}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=1d&startTime=${start}&endTime=${end}&limit=1000`)); break; }
        catch (error) { lastError = error; }
      }
      if (!rows) throw lastError;
      if (!rows.length) break;
      out.push(...M.parseBinance(rows));
      start = rows[rows.length - 1][0] + DAY;
      if (rows.length < 1000) break;
    }
    return out;
  }

  /* Candles for a journal symbol covering [needFrom, needTo]. Imported CSV data always wins. */
  async function loadCandles(symbol, needFrom, needTo, force = false) {
    const key = String(symbol).toUpperCase();
    const csv = candleCache[`csv:${key}`];
    if (csv) return { candles: csv.candles, source: "Imported CSV", note: "" };
    const map = M.symbolToProvider(key);
    if (!map) throw new Error("No symbol.");
    const today = todayKey();
    const to = needTo > today ? today : needTo;
    const entry = candleCache[key];
    const fresh = entry && Date.now() - entry.fetchedAt < 12 * 36e5;
    const covers = entry && entry.from <= needFrom && entry.to >= to;
    if (!force && covers && (fresh || to < addDays(today, -7))) return { candles: entry.candles, source: entry.source, note: map.note };
    const from = [needFrom, addDays(today, -1000), entry ? entry.from : needFrom].sort()[0];
    const fetchTo = [to, today].sort().pop();
    let candles;
    try { candles = map.provider === "binance" ? await fetchBinance(map.symbol, from, fetchTo) : await fetchYahoo(map.symbol, from, fetchTo); }
    catch (error) { if (entry) return { candles: entry.candles, source: `${entry.source} (cached)`, note: `${map.note} Live refresh failed: ${error.message}` }; throw error; }
    if (!candles.length) throw new Error(`No price data came back for ${map.symbol}.`);
    const source = map.provider === "binance" ? "Binance" : "Yahoo Finance";
    candleCache[key] = { from, to: fetchTo, fetchedAt: Date.now(), source, candles };
    persistCandles();
    return { candles, source, note: map.note };
  }

  async function importCandlesCsv(file, symbol) {
    if (!file) return null;
    if (file.size > 8 * 1024 * 1024) throw new Error("That file is over 8 MB.");
    const candles = M.parseCandlesCsv(await file.text());
    candleCache[`csv:${String(symbol).toUpperCase()}`] = { fetchedAt: Date.now(), source: "Imported CSV", candles: candles.slice(-2500) };
    persistCandles();
    return candles.length;
  }

  /* ---------- chart ---------- */
  function drawMarketChart(svg, candles, o) {
    const W = 700, H = 440, left = 58, right = 692;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = "";
    const c = chartColors();
    const closes = candles.map(x => x[4]);
    const fastS = M.sma(closes, o.fast), slowS = M.sma(closes, o.slow), atrS = M.atr(candles, o.atrPeriod);
    let end = candles.length;
    if (o.focusDate) end = Math.min(candles.length, M.barIndexOnOrBefore(candles, o.focusDate) + 1 + Math.round(o.bars * 0.2));
    const start = Math.max(0, end - o.bars);
    const view = candles.slice(start, end);
    if (view.length < 2) { node(svg, "text", { x: W / 2, y: H / 2, "text-anchor": "middle", fill: c.text, "font-size": 12 }, "Not enough candles to draw."); return; }
    const step = (right - left) / view.length;
    const x = i => left + (i + 0.5) * step;
    const T = { top: 10, bottom: 262 }, VOL = { top: 276, bottom: 328 }, ATR = { top: 344, bottom: 398 };
    const focusIndex = o.focusDate ? M.barIndexOnOrBefore(view, o.focusDate) : -1;

    // price scale
    let lo = Math.min(...view.map(v => v[3])), hi = Math.max(...view.map(v => v[2]));
    (o.levels || []).forEach(l => { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); });
    const pad = (hi - lo) * 0.06 || hi * 0.01; lo -= pad; hi += pad;
    const y = v => T.bottom - (v - lo) / (hi - lo) * (T.bottom - T.top);
    for (let i = 0; i < 5; i++) {
      const gy = T.top + i * (T.bottom - T.top) / 4;
      node(svg, "line", { x1: left, y1: gy, x2: right, y2: gy, stroke: c.grid, "stroke-width": 1 });
      node(svg, "text", { x: left - 6, y: gy + 3, "text-anchor": "end", fill: c.text, "font-size": 9 }, fmtPrice(hi - i * (hi - lo) / 4));
    }
    if (focusIndex >= 0) node(svg, "rect", { x: x(focusIndex) - step / 2, y: T.top, width: step, height: ATR.bottom - T.top, fill: c.accent, opacity: .14 });

    // candles
    view.forEach((v, i) => {
      const up = v[4] >= v[1], color = up ? c.green : c.red;
      node(svg, "line", { x1: x(i), y1: y(v[2]), x2: x(i), y2: y(v[3]), stroke: color, "stroke-width": 1 });
      const top = y(Math.max(v[1], v[4])), height = Math.max(1, Math.abs(y(v[1]) - y(v[4])));
      node(svg, "rect", { x: x(i) - Math.max(1, step * 0.33), y: top, width: Math.max(1.5, step * 0.66), height, fill: color });
    });
    const line = (series, color, width) => {
      const pts = series.slice(start, end).map((s, i) => (s === null ? null : `${x(i)},${y(s)}`)).filter(Boolean);
      if (pts.length > 1) node(svg, "path", { d: `M ${pts.join(" L ")}`, fill: "none", stroke: color, "stroke-width": width, "stroke-linejoin": "round" });
    };
    line(slowS, c.blue, 1.4); line(fastS, c.accent, 1.6);

    // trade markers and levels
    (o.markers || []).forEach(mk => {
      const i = M.barIndexOnOrBefore(view, mk.date);
      if (i < 0 || view[i][0] < view[0][0]) return;
      const color = mk.pnl >= 0 ? c.green : c.red;
      node(svg, "line", { x1: x(i), y1: y(mk.entry), x2: x(i), y2: y(mk.exit), stroke: c.ink, "stroke-width": 1.2, "stroke-dasharray": "2 2" });
      node(svg, "circle", { cx: x(i), cy: y(mk.entry), r: 3, fill: c.ink });
      node(svg, "circle", { cx: x(i), cy: y(mk.exit), r: 3.4, fill: color, stroke: c.ink, "stroke-width": 1 });
    });
    (o.levels || []).forEach(l => {
      node(svg, "line", { x1: left, y1: y(l.price), x2: right, y2: y(l.price), stroke: l.color || c.ink, "stroke-width": 1, "stroke-dasharray": "5 4" });
      node(svg, "text", { x: right - 2, y: y(l.price) - 3, "text-anchor": "end", fill: l.color || c.ink, "font-size": 9 }, `${l.label} ${fmtPrice(l.price)}`);
    });
    node(svg, "text", { x: left + 4, y: T.top + 9, fill: c.text, "font-size": 9 }, `${o.title || ""}`);
    node(svg, "text", { x: right, y: T.top + 9, "text-anchor": "end", fill: c.accent, "font-size": 9 }, `SMA ${o.fast}`);
    node(svg, "text", { x: right - 48, y: T.top + 9, "text-anchor": "end", fill: c.blue, "font-size": 9 }, `SMA ${o.slow}`);

    // volume panel
    const maxVol = Math.max(...view.map(v => v[5]));
    node(svg, "text", { x: left - 6, y: VOL.top + 8, "text-anchor": "end", fill: c.text, "font-size": 9 }, "Vol");
    node(svg, "line", { x1: left, y1: VOL.bottom, x2: right, y2: VOL.bottom, stroke: c.grid });
    if (maxVol > 0) {
      const avg = M.sma(candles.map(v => v[5]), 20);
      view.forEach((v, i) => {
        const h = v[5] / maxVol * (VOL.bottom - VOL.top);
        node(svg, "rect", { x: x(i) - Math.max(1, step * 0.33), y: VOL.bottom - h, width: Math.max(1.5, step * 0.66), height: h, fill: v[4] >= v[1] ? c.green : c.red, opacity: .55 });
      });
      const pts = avg.slice(start, end).map((s, i) => (s === null ? null : `${x(i)},${VOL.bottom - s / maxVol * (VOL.bottom - VOL.top)}`)).filter(Boolean);
      if (pts.length > 1) node(svg, "path", { d: `M ${pts.join(" L ")}`, fill: "none", stroke: c.ink, "stroke-width": 1, opacity: .8 });
    } else node(svg, "text", { x: (left + right) / 2, y: (VOL.top + VOL.bottom) / 2 + 3, "text-anchor": "middle", fill: c.text, "font-size": 10 }, "No volume reported for this instrument. Import MT5 tick-volume CSV to see it.");

    // volatility panel: ATR as % of price
    const atrPct = atrS.map((a, i) => (a === null ? null : a / candles[i][4] * 100));
    const shown = atrPct.slice(start, end).filter(v => v !== null);
    node(svg, "text", { x: left - 6, y: ATR.top + 8, "text-anchor": "end", fill: c.text, "font-size": 9 }, "ATR%");
    node(svg, "line", { x1: left, y1: ATR.bottom, x2: right, y2: ATR.bottom, stroke: c.grid });
    if (shown.length > 1) {
      const aLo = Math.min(...shown) * 0.9, aHi = Math.max(...shown) * 1.05;
      const ay = v => ATR.bottom - (v - aLo) / (aHi - aLo || 1) * (ATR.bottom - ATR.top);
      const pts = atrPct.slice(start, end).map((s, i) => (s === null ? null : `${x(i)},${ay(s)}`)).filter(Boolean);
      node(svg, "path", { d: `M ${pts.join(" L ")} L ${x(view.length - 1)},${ATR.bottom} L ${x(view.length - shown.length)},${ATR.bottom} Z`, fill: c.violet, opacity: .18 });
      node(svg, "path", { d: `M ${pts.join(" L ")}`, fill: "none", stroke: c.violet, "stroke-width": 1.4 });
      node(svg, "text", { x: right, y: ATR.top + 8, "text-anchor": "end", fill: c.violet, "font-size": 9 }, `ATR(${o.atrPeriod}) now ${shown[shown.length - 1].toFixed(2)}% of price`);
    }

    // x axis + tooltips
    const ticks = 6;
    for (let i = 0; i < ticks; i++) {
      const idx = Math.round(i * (view.length - 1) / (ticks - 1));
      node(svg, "text", { x: x(idx), y: 416, "text-anchor": i === 0 ? "start" : i === ticks - 1 ? "end" : "middle", fill: c.text, "font-size": 9 }, view[idx][0]);
    }
    view.forEach((v, i) => {
      const hit = node(svg, "rect", { x: x(i) - step / 2, y: T.top, width: step, height: ATR.bottom - T.top, fill: "transparent" });
      node(hit, "title", {}, `${v[0]}  O ${fmtPrice(v[1])}  H ${fmtPrice(v[2])}  L ${fmtPrice(v[3])}  C ${fmtPrice(v[4])}${v[5] ? `  Vol ${Math.round(v[5]).toLocaleString()}` : ""}`);
    });
  }

  /* ---------- trade review dialog ---------- */
  let reviewTrade = null;
  async function openReview(trade) {
    reviewTrade = trade;
    const dialog = $("#review-dialog");
    const result = pnl(trade);
    $("#review-title").textContent = `${trade.symbol.toUpperCase()} · ${trade.side} · ${trade.date}`;
    $("#review-result").textContent = signed(result);
    $("#review-result").className = `cal-detail-total ${tone(result)}`;
    $("#review-body").innerHTML = '<p class="pb-empty">Loading price data…</p>';
    if (!dialog.open) dialog.showModal();
    const s = settings();
    let ctx = null, info = "", error = "", candles = null;
    try {
      const needFrom = addDays(trade.date, -Math.round(Math.max(s.smaSlow, s.atrPeriod) * 1.6 + 45));
      const loaded = await loadCandles(trade.symbol, needFrom, addDays(trade.date, 25));
      candles = loaded.candles;
      info = `${loaded.source}${loaded.note ? ` · ${loaded.note}` : ""}`;
      ctx = M.tradeContext(trade, candles, { smaFast: s.smaFast, smaSlow: s.smaSlow, atrPeriod: s.atrPeriod });
      if (!ctx) error = `The price history has no candles near ${trade.date}.`;
    } catch (e) { error = e.message; }
    if (reviewTrade !== trade) return;
    const tips = M.reviewTrade(trade, result, ctx, s, PB.rules());
    const metric = (label, value, hint = "") => `<div class="rv-metric"><span>${label}</span><strong>${value}</strong>${hint ? `<small>${hint}</small>` : ""}</div>`;
    const risk = Number(trade.risk);
    const parts = [];
    if (error) parts.push(`<div class="rv-error">${escapeHtml(error)} <button type="button" class="button button-quiet" data-review-csv>Import price CSV</button></div>`);
    if (candles && ctx) parts.push(`<div class="chart-wrap rv-chart"><svg id="review-chart" viewBox="0 0 700 440" role="img" aria-label="Price, volume and volatility around the trade"></svg></div>
      <div class="chart-legend"><span class="legend-line"></span> SMA ${s.smaFast} <span class="legend-line blue"></span> SMA ${s.smaSlow} <span class="legend-line actual"></span> Entry / exit <span class="legend-band"></span> Trade day</div>`);
    if (ctx) {
      const lines = [
        metric(`Entry vs SMA ${s.smaFast}`, ctx.priceVsSma === undefined ? "—" : `${ctx.priceVsSma >= 0 ? "+" : ""}${(ctx.priceVsSma * 100).toFixed(2)}%`, ctx.alignment ? `${ctx.alignment === "with" ? "With" : ctx.alignment === "against" ? "Against" : "Flat"} trend` : ""),
        metric("ATR", ctx.atrPct === null ? "—" : `${(ctx.atrPct * 100).toFixed(2)}%`, ctx.volRegime ? `${ctx.volRegime} volatility (${Math.round(ctx.atrRank * 100)}th pct)` : ""),
        metric("Day range ÷ ATR", ctx.rangeVsAtr === null ? "—" : `${ctx.rangeVsAtr.toFixed(2)}×`),
        metric("Volume vs 20d avg", ctx.volumeRatio === null ? "n/a" : `${ctx.volumeRatio.toFixed(2)}×`),
        metric("Most it ran for you", ctx.maxFavourable ? `${fmtPrice(ctx.maxFavourable)}` : "—", ctx.potentialProfit ? `≈ ${money(ctx.potentialProfit)} on this size` : ""),
        metric("Most it ran against", ctx.maxAdverse ? `${fmtPrice(ctx.maxAdverse)}` : "—", ctx.maxAdverseVsStop !== undefined ? `${ctx.maxAdverseVsStop.toFixed(1)}× your stop distance` : "")
      ];
      parts.push(`<div class="rv-metrics">${lines.join("")}</div>`);
    }
    const riskLines = [];
    if (risk > 0) {
      riskLines.push(metric("Planned risk", money(risk), s.accountSize ? `${(risk / s.accountSize * 100).toFixed(2)}% of account` : "Set account size in Playbook"));
      riskLines.push(metric("Result in R", `${(result / risk >= 0 ? "+" : "")}${(result / risk).toFixed(2)}R`));
      if (ctx && ctx.potentialR !== undefined) riskLines.push(metric("Best case that day", `${ctx.potentialR.toFixed(1)}R`, "Upper bound from the day's range"));
    }
    if (riskLines.length) parts.push(`<h3 class="rv-h">Risk</h3><div class="rv-metrics">${riskLines.join("")}</div>`);
    parts.push(`<h3 class="rv-h">How this trade could improve</h3><ul class="rv-tips">${tips.map(t => `<li class="${t.level}"><strong>${escapeHtml(t.title)}</strong><span>${escapeHtml(t.detail)}</span></li>`).join("")}</ul>
      <p class="rv-foot">${info ? `Data: ${escapeHtml(info)}. ` : ""}Built from daily candles. SMA and ATR use the bar before ${escapeHtml(trade.date)}; intraday order of events is unknown. These are rule-based prompts, not advice.</p>`);
    $("#review-body").innerHTML = parts.join("");
    if (candles && ctx) {
      const side = trade.side === "Short" ? -1 : 1;
      drawMarketChart($("#review-chart"), candles, {
        fast: s.smaFast, slow: s.smaSlow, atrPeriod: s.atrPeriod, bars: 70, focusDate: trade.date, title: `${trade.symbol.toUpperCase()} daily`,
        levels: [{ price: Number(trade.entry), label: "Entry", color: chartColors().ink }, { price: Number(trade.exit), label: "Exit", color: side * (trade.exit - trade.entry) >= 0 ? chartColors().green : chartColors().red }],
        markers: []
      });
    }
  }
  app.hooks.review = openReview;

  $("#review-dialog").addEventListener("click", event => {
    if (event.target.closest("[data-review-csv]")) $("#review-csv").click();
  });
  $("#review-csv").addEventListener("change", async event => {
    const file = event.target.files[0]; event.target.value = "";
    if (!file || !reviewTrade) return;
    try { const n = await importCandlesCsv(file, reviewTrade.symbol); app.showToast(`Imported ${n} daily candles for ${reviewTrade.symbol.toUpperCase()}.`); openReview(reviewTrade); }
    catch (error) { app.showToast(error.message); }
  });
  document.addEventListener("mosaic-theme", () => { if ($("#review-dialog").open && reviewTrade) openReview(reviewTrade); });

  /* ---------- Market tab ---------- */
  const NEWS_KEY = "mosaic.news.v1";
  const DEFAULT_FEEDS = ["https://www.fxstreet.com/rss", "https://www.investing.com/rss/news_1.rss", "https://www.financialjuice.com/feed.ashx?xy=rss"];
  const CAL_URLS = ["https://nfs.faireconomy.media/ff_calendar_thisweek.json", "https://nfs.faireconomy.media/ff_calendar_nextweek.json"];
  const news = Object.assign({ calendar: [], calendarAt: 0, headlines: [], headlinesAt: 0, feeds: DEFAULT_FEEDS.slice(), errors: [] }, readJson(NEWS_KEY, {}));
  let busy = false;
  const myCurrencies = () => [...new Set(app.state.trades.flatMap(t => M.currenciesFromSymbol(t.symbol)))];
  const feedName = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

  async function refreshNews(force) {
    if (busy) return;
    const stale = Date.now() - news.calendarAt > 15 * 60000 || Date.now() - news.headlinesAt > 15 * 60000;
    if (!force && !stale) return;
    busy = true; $("#mk-status").textContent = "Refreshing…"; $("#mk-refresh").disabled = true;
    const errors = [];
    try {
      const events = [];
      for (const [i, url] of CAL_URLS.entries()) {
        try { events.push(...M.parseCalendar(JSON.parse(await getText(url)))); }
        catch (error) { if (i === 0) errors.push(`Calendar: ${error.message}`); }
      }
      if (events.length) { news.calendar = events; news.calendarAt = Date.now(); }
      const items = [];
      await Promise.all(news.feeds.map(async url => {
        try { items.push(...M.parseRss(await getText(url), feedName(url))); }
        catch (error) { errors.push(`${feedName(url)}: ${error.message}`); }
      }));
      if (items.length) {
        const seen = new Set();
        news.headlines = items.filter(i => { const k = i.title.toLowerCase().slice(0, 80); if (seen.has(k)) return false; seen.add(k); return true; })
          .sort((a, b) => (b.time || 0) - (a.time || 0)).slice(0, 120);
        news.headlinesAt = Date.now();
      }
      news.errors = errors;
      writeJson(NEWS_KEY, news);
    } finally { busy = false; $("#mk-refresh").disabled = false; renderNews(); }
  }

  function eventCard(item) {
    const when = new Date(item.event.time);
    const rel = item.score.hours < -1 ? "released" : item.score.hours < 1 ? "within the hour" : item.score.hours < 48 ? `in ${Math.round(item.score.hours)} h` : when.toLocaleDateString(undefined, { weekday: "short" });
    return `<article class="mk-watch ${item.event.impact.toLowerCase()}"><div class="mk-watch-top"><span class="mk-cur">${escapeHtml(item.event.currency)}</span><span class="mk-when">${escapeHtml(when.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" }))} · ${rel}</span></div>
      <strong>${escapeHtml(item.event.title)}</strong>
      <p>${escapeHtml(item.score.reasons.slice(0, 3).join(". "))}.</p>
      ${item.event.forecast || item.event.previous ? `<small>Forecast ${escapeHtml(item.event.forecast || "—")} · Previous ${escapeHtml(item.event.previous || "—")}</small>` : ""}</article>`;
  }

  function renderNews() {
    const mine = myCurrencies();
    $("#mk-mycur").textContent = mine.length ? `Currencies from your trades: ${mine.join(", ")}` : "Log trades to see which news touches your pairs.";
    const errors = news.errors.length ? ` · ${news.errors.length} source${news.errors.length > 1 ? "s" : ""} failed` : "";
    $("#mk-status").textContent = news.calendarAt || news.headlinesAt ? `Updated ${ago(Math.max(news.calendarAt, news.headlinesAt))}${errors}` : "Not loaded yet";
    $("#mk-errors").innerHTML = news.errors.length ? news.errors.map(e => `<li>${escapeHtml(e)}</li>`).join("") : "";
    $("#mk-errors-wrap").classList.toggle("hidden", !news.errors.length);

    const now = Date.now();
    const scored = news.calendar.map(event => ({ event, score: M.scoreEvent(event, mine, now) }));
    const upcoming = scored.filter(s => s.event.time > now - 36e5 && s.event.time < now + 72 * 36e5 && s.event.impact !== "Holiday").sort((a, b) => b.score.score - a.score.score).slice(0, 5);
    $("#mk-watch").innerHTML = upcoming.length ? upcoming.map(eventCard).join("") : '<p class="pb-empty">No scheduled events loaded for the next 72 hours.</p>';

    const impact = $("#mk-impact").value, scope = $("#mk-scope").value;
    const rows = scored.filter(s => (impact === "all" || (impact === "high" ? s.event.impact === "High" : s.event.impact === "High" || s.event.impact === "Medium")) && (scope === "all" || s.score.mine))
      .sort((a, b) => a.event.time - b.event.time);
    let lastDay = "";
    $("#mk-calendar").innerHTML = rows.length ? `<table class="trade-table mk-table"><thead><tr><th>TIME</th><th>CCY</th><th>IMPACT</th><th>EVENT</th><th>FORECAST</th><th>PREVIOUS</th></tr></thead><tbody>${rows.map(({ event, score }) => {
      const d = new Date(event.time), day = d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
      const header = day !== lastDay ? `<tr class="seg-head"><td colspan="6">${escapeHtml(day.toUpperCase())}</td></tr>` : ""; lastDay = day;
      return `${header}<tr class="${event.time < now ? "thin" : ""}"><td>${escapeHtml(d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }))}</td><td><span class="mk-cur">${escapeHtml(event.currency)}</span>${score.mine ? ' <span class="mk-mine" title="In pairs you trade">★</span>' : ""}</td>
        <td><span class="impact ${event.impact.toLowerCase()}">${escapeHtml(event.impact)}</span></td><td>${escapeHtml(event.title)}</td><td>${escapeHtml(event.forecast || "—")}</td><td>${escapeHtml(event.previous || "—")}</td></tr>`;
    }).join("")}</tbody></table>` : `<p class="pb-empty">${news.calendar.length ? "No events match these filters." : "Press Refresh to load this week's calendar."}</p>`;

    const filter = $("#mk-news-filter").value;
    const items = news.headlines.map(item => ({ item, score: M.scoreHeadline(item, mine, now) })).filter(({ score }) => filter === "all" || (filter === "movers" ? score.mover : score.mine));
    $("#mk-news").innerHTML = items.length ? items.slice(0, 40).map(({ item, score }) => `<article class="mk-news-item ${score.mover ? "mover" : ""}">
      <div><a href="${escapeHtml(item.link)}" data-ext>${escapeHtml(item.title)}</a>${item.summary ? `<p>${escapeHtml(item.summary)}</p>` : ""}</div>
      <div class="mk-news-meta"><span>${escapeHtml(item.source)}${item.time ? ` · ${ago(item.time)}` : ""}</span>${score.mover ? '<span class="mk-tag">Likely mover</span>' : ""}${score.currencies.map(c => `<span class="mk-cur${mine.includes(c) ? " mine" : ""}">${c}</span>`).join("")}</div></article>`).join("")
      : `<p class="pb-empty">${news.headlines.length ? "No headlines match this filter." : "Press Refresh to load headlines."}</p>`;
  }

  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-ext]");
    if (!link) return;
    event.preventDefault();
    if (window.mosaicNet) window.mosaicNet.openExternal(link.getAttribute("href"));
    else window.open(link.getAttribute("href"), "_blank", "noopener");
  });
  $("#mk-refresh").addEventListener("click", () => refreshNews(true));
  ["#mk-impact", "#mk-scope", "#mk-news-filter"].forEach(id => $(id).addEventListener("change", renderNews));
  $("#mk-feeds-save").addEventListener("click", () => {
    const urls = $("#mk-feeds-text").value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const valid = urls.filter(u => { try { return new URL(u).protocol === "https:"; } catch { return false; } });
    if (valid.length !== urls.length) { app.showToast("Feed addresses must start with https://"); return; }
    news.feeds = valid.slice(0, 12); news.headlinesAt = 0; writeJson(NEWS_KEY, news);
    refreshNews(true);
  });

  /* ---------- chart lab ---------- */
  let lab = { symbol: "", candles: null };
  async function loadLab(force) {
    const symbol = $("#mk-lab-symbol").value.trim();
    if (!symbol) { app.showToast("Enter a symbol first."); return; }
    const bars = Number($("#mk-lab-range").value), s = settings();
    $("#mk-lab-info").textContent = "Loading…";
    try {
      const loaded = await loadCandles(symbol, addDays(todayKey(), -Math.round((bars + Math.max(s.smaSlow, s.atrPeriod)) * 1.5 + 20)), todayKey(), force);
      lab = { symbol, candles: loaded.candles, loaded };
      drawLab();
      $("#mk-lab-info").textContent = `${loaded.source} · ${loaded.candles.length} daily candles${loaded.note ? ` · ${loaded.note}` : ""}`;
    } catch (error) { $("#mk-lab-info").textContent = error.message; $("#mk-lab-chart").innerHTML = ""; }
  }
  function drawLab() {
    if (!lab.candles) return;
    const bars = Number($("#mk-lab-range").value), s = settings();
    const markers = app.state.trades.filter(t => t.symbol.toUpperCase() === lab.symbol.toUpperCase()).map(t => ({ date: t.date, entry: Number(t.entry), exit: Number(t.exit), pnl: pnl(t) }));
    drawMarketChart($("#mk-lab-chart"), lab.candles, { fast: s.smaFast, slow: s.smaSlow, atrPeriod: s.atrPeriod, bars, markers, title: `${lab.symbol.toUpperCase()} daily` });
  }
  $("#mk-lab-load").addEventListener("click", () => loadLab(true));
  $("#mk-lab-range").addEventListener("change", () => (lab.candles ? loadLab(false) : null));
  $("#mk-lab-csv").addEventListener("change", async event => {
    const file = event.target.files[0]; event.target.value = "";
    const symbol = $("#mk-lab-symbol").value.trim();
    if (!file) return;
    if (!symbol) { app.showToast("Type the journal symbol this file belongs to first."); return; }
    try { const n = await importCandlesCsv(file, symbol); app.showToast(`Imported ${n} daily candles for ${symbol.toUpperCase()}.`); loadLab(false); }
    catch (error) { app.showToast(error.message); }
  });
  document.addEventListener("mosaic-theme", () => { drawLab(); if (app.state.view === "quant") app.viewHooks.quant(); });
  document.addEventListener("mosaic-settings", () => { drawLab(); });

  app.viewHooks.market = () => {
    const symbols = [...new Set(app.state.trades.map(t => t.symbol.toUpperCase()))];
    $("#mk-symbols").innerHTML = symbols.map(s => `<option value="${escapeHtml(s)}"></option>`).join("");
    if (!$("#mk-lab-symbol").value && symbols.length) $("#mk-lab-symbol").value = symbols[0];
    $("#mk-feeds-text").value = news.feeds.join("\n");
    renderNews();
    refreshNews(false);
  };

  /* ---------- quant: market context ---------- */
  async function analyseContext() {
    const period = $("#quant-period-select").value;
    const cutoff = period === "all" ? null : addDays(todayKey(), -Number(period));
    const trades = app.state.trades.filter(t => !cutoff || t.date >= cutoff);
    const out = $("#quant-context-out"), status = $("#quant-context-status"), s = settings();
    if (!trades.length) { out.innerHTML = ""; status.textContent = "No trades in this period."; return; }
    const symbols = [...new Set(trades.map(t => t.symbol.toUpperCase()))];
    const records = []; const skipped = [];
    $("#quant-context-run").disabled = true;
    for (const [i, symbol] of symbols.entries()) {
      status.textContent = `Loading ${symbol} (${i + 1}/${symbols.length})…`;
      const own = trades.filter(t => t.symbol.toUpperCase() === symbol);
      const dates = own.map(t => t.date).sort();
      try {
        const loaded = await loadCandles(symbol, addDays(dates[0], -Math.round(Math.max(s.smaSlow, s.atrPeriod) * 1.6 + 45)), addDays(dates[dates.length - 1], 5));
        own.forEach(t => {
          const ctx = M.tradeContext(t, loaded.candles, { smaFast: s.smaFast, smaSlow: s.smaSlow, atrPeriod: s.atrPeriod });
          if (ctx) records.push({ pnl: pnl(t), ctx }); else skipped.push(t);
        });
      } catch (error) { skipped.push(...own); }
    }
    $("#quant-context-run").disabled = false;
    if (!records.length) { status.textContent = "No price data could be loaded. Check your connection or import price CSVs."; out.innerHTML = ""; return; }
    status.textContent = `${records.length} of ${trades.length} trades matched to price data${skipped.length ? ` · ${skipped.length} skipped (no data)` : ""}`;
    const Q = window.MosaicQuant;
    const table = (title, groups) => groups.length ? `<tr class="seg-head"><td colspan="5">${title}</td></tr>${groups.map(g => `<tr class="${g.count < 5 ? "thin" : ""}"><td>${escapeHtml(g.label)}</td><td>${g.count}</td><td>${pct(g.winRate, 0)}</td><td class="pnl-cell ${tone(g.expectancy)}">${signed(g.expectancy)}</td><td class="pnl-cell ${tone(g.net)}">${signed(g.net)}</td></tr>`).join("")}` : "";
    const labels = { with: `With SMA ${s.smaFast} trend`, against: `Against SMA ${s.smaFast} trend`, flat: `SMA ${s.smaFast} flat` };
    const byAlign = Q.groupStats(records.filter(r => r.ctx.alignment), r => r.ctx.alignment, k => labels[k]);
    const byVol = Q.groupStats(records.filter(r => r.ctx.volRegime), r => r.ctx.volRegime, k => ({ low: "Low volatility", normal: "Normal volatility", high: "High volatility" })[k]);
    const bucket = r => (r.ctx.volumeRatio > 1.2 ? "hi" : r.ctx.volumeRatio < 0.8 ? "lo" : "mid");
    const byVolume = Q.groupStats(records.filter(r => r.ctx.volumeRatio !== null), bucket, k => ({ hi: "Above-average volume", mid: "Normal volume", lo: "Below-average volume" })[k]);
    const w = byAlign.find(g => g.key === "with"), a = byAlign.find(g => g.key === "against");
    let verdict = "";
    if (w && a && w.count >= 5 && a.count >= 5) {
      verdict = w.expectancy > a.expectancy ? `Trading with the SMA ${s.smaFast} trend has paid ${money(w.expectancy - a.expectancy)} more per trade than trading against it. Your trend filter is earning its keep.`
        : `Counter-trend trades have paid ${money(a.expectancy - w.expectancy)} more per trade than with-trend ones. Your edge may be in fading moves rather than following them.`;
    } else verdict = "Not enough trades on both sides of the average (5+ each) to compare with-trend and counter-trend results yet.";
    out.innerHTML = `<p class="quant-verdict">${escapeHtml(verdict)}</p><div class="table-wrap quant-table-wrap"><table class="trade-table quant-table"><thead><tr><th>CONTEXT</th><th>TRADES</th><th>WIN RATE</th><th>EXPECTANCY</th><th>NET P&amp;L</th></tr></thead><tbody>${table("SMA TREND", byAlign)}${table("VOLATILITY (ATR PERCENTILE)", byVol)}${table("VOLUME VS 20-DAY AVERAGE", byVolume)}</tbody></table></div>
      <div class="setup-performance-foot">Context uses the bar before each trade date. Faded rows have fewer than 5 trades. Forex usually reports no volume, so that section may be empty.</div>`;
  }
  $("#quant-context-run").addEventListener("click", analyseContext);
  document.addEventListener("mosaic-account", () => {
    reviewTrade = null; if ($("#review-dialog").open) $("#review-dialog").close();
    $("#quant-context-out").innerHTML = ""; $("#quant-context-status").textContent = "Press the button to match your trades with price data.";
    const symbols = [...new Set(app.state.trades.map(t => t.symbol.toUpperCase()))];
    $("#mk-lab-symbol").value = symbols[0] || ""; lab = { symbol: "", candles: null };
    $("#mk-lab-chart").innerHTML = ""; $("#mk-lab-info").textContent = "Pick a symbol and press Load to chart it.";
  });
  $("#quant-period-select").addEventListener("change", () => { $("#quant-context-out").innerHTML = ""; $("#quant-context-status").textContent = "Press the button to match your trades with price data."; });

  function resetCaches() {
    Object.keys(candleCache).forEach(key => delete candleCache[key]);
    Object.assign(news, { calendar: [], calendarAt: 0, headlines: [], headlinesAt: 0, errors: [] });
    persistCandles(); writeJson(NEWS_KEY, news);
    lab = { symbol: "", candles: null };
    $("#mk-lab-chart").innerHTML = ""; $("#mk-lab-info").textContent = "Pick a symbol and press Load to chart it.";
    $("#quant-context-out").innerHTML = ""; $("#quant-context-status").textContent = "Press the button to match your trades with price data.";
  }

  window.MosaicInsights = { resetCaches, loadCandles, drawMarketChart, openReview, importCandlesCsv, candleCache, news, persistCandles, persistNews: () => writeJson(NEWS_KEY, news), CANDLE_KEY, NEWS_KEY };
})();
