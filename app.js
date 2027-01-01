(() => {
  "use strict";

  const LEGACY_KEY = "mosaic.trade-journal.v1";
  const storageKey = () => (window.MosaicAccounts ? window.MosaicAccounts.tradesKey() : LEGACY_KEY);
  const MAX_CSV_BYTES = 5 * 1024 * 1024;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const hooks = {};
  const viewHooks = {};
  const VIEW_TITLES = { overview: "Overview", trades: "Trades", quant: "Quant", backtest: "Backtest", calendar: "Calendar", playbook: "Playbook", market: "Market", connections: "Connections" };
  const state = {
    trades: loadTrades(),
    importRows: [],
    csvRows: [],
    csvHeaders: [],
    csvMapping: {},
    view: "overview"
  };

  function loadTrades() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()) || "[]");
      return Array.isArray(saved) ? saved.filter(isValidTrade) : [];
    } catch (error) {
      console.error("Could not read the saved journal.", error);
      return [];
    }
  }

  function isValidTrade(trade) {
    return trade && typeof trade.id === "string" && typeof trade.symbol === "string" &&
      Number.isFinite(Number(trade.entry)) && Number.isFinite(Number(trade.exit)) &&
      Number.isFinite(Number(trade.quantity)) && Number.isFinite(Number(trade.fees)) &&
      (trade.side === "Long" || trade.side === "Short") && !Number.isNaN(Date.parse(trade.date));
  }

  function persist() {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(state.trades));
    } catch (error) {
      console.error("Could not save the journal to this browser.", error);
      showToast("Could not save. Check available browser storage.");
      return false;
    }
    return true;
  }

  function pnl(trade) {
    if (trade.pnlOverride !== undefined && trade.pnlOverride !== null && Number.isFinite(Number(trade.pnlOverride))) {
      return Number(trade.pnlOverride);
    }
    const direction = trade.side === "Short" ? -1 : 1;
    return (Number(trade.exit) - Number(trade.entry)) * Number(trade.quantity) * direction - Number(trade.fees || 0);
  }

  function money(value) {
    const amount = Number(value) || 0;
    const formatted = Math.abs(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${amount < 0 ? "-$" : "$"}${formatted}`;
  }

  function setupKey(value) {
    const setup = typeof value === "string" ? value.trim() : "";
    return setup ? `setup:${setup.toLowerCase()}` : "unset";
  }

  function setupLabel(value) {
    return typeof value === "string" && value.trim() ? value.trim() : "Unspecified";
  }

  function shortDate(value) {
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function escapeHtml(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function tradeRow(trade, actions = false) {
    const result = pnl(trade);
    return `<tr>
      <td><span class="symbol-cell"><span class="symbol-avatar">${escapeHtml(trade.symbol.slice(0, 2).toUpperCase())}</span>${escapeHtml(trade.symbol.toUpperCase())}</span></td>
      <td>${escapeHtml(shortDate(trade.date))}</td>
      <td><span class="side-pill ${trade.side === "Short" ? "short" : ""}">${escapeHtml(trade.side)}</span></td>
      <td>${money(trade.entry)} <span class="notes-indicator">→</span> ${money(trade.exit)}</td>
      <td>${Number(trade.quantity).toLocaleString()}</td>
      <td class="setup-cell">${escapeHtml(trade.setup || "—")}</td>
      <td class="pnl-cell ${result > 0 ? "positive" : result < 0 ? "negative" : ""}">${result > 0 ? "+" : ""}${money(result)}</td>
      ${actions ? `<td><div class="row-actions"><button class="row-action" data-action="review" data-id="${escapeHtml(trade.id)}" aria-label="Review ${escapeHtml(trade.symbol)} trade">Review</button><button class="row-action" data-action="edit" data-id="${escapeHtml(trade.id)}" aria-label="Edit ${escapeHtml(trade.symbol)} trade">Edit</button><button class="row-action" data-action="delete" data-id="${escapeHtml(trade.id)}" aria-label="Delete ${escapeHtml(trade.symbol)} trade">Delete</button></div></td>` : ""}
    </tr>`;
  }

  function tableMarkup(trades, actions = false) {
    const actionHeader = actions ? "<th>Actions</th>" : "";
    if (!trades.length) {
      return `<div class="empty-table ${actions ? "empty-trades" : ""}">
        <div class="empty-table-mark">▤</div><strong>${actions ? "No trades match this view" : "Your trade history starts here"}</strong>
        <span>${actions ? "Try another search or result filter." : "Keep every position, result, and lesson in one place."}</span>
        ${actions ? "" : '<button class="text-button" data-open-trade>Log your first trade <span>→</span></button>'}
      </div>`;
    }
    return `<div class="table-wrap"><table class="trade-table">
      <thead><tr><th>SYMBOL</th><th>DATE</th><th>SIDE</th><th>ENTRY → EXIT</th><th>SIZE</th><th>SETUP</th><th>NET P&amp;L</th>${actionHeader}</tr></thead>
      <tbody>${trades.map(trade => tradeRow(trade, actions)).join("")}</tbody>
    </table></div>`;
  }

  function getPeriodTrades(select = $("#period-select")) {
    const period = select.value;
    if (period === "all") return [...state.trades];
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - Number(period));
    cutoff.setHours(0, 0, 0, 0);
    return state.trades.filter(trade => new Date(`${trade.date}T12:00:00`) >= cutoff);
  }

  function updateDashboard() {
    const trades = getPeriodTrades().sort((a, b) => a.date.localeCompare(b.date));
    const results = trades.map(pnl);
    const wins = results.filter(value => value > 0);
    const losses = results.filter(value => value < 0);
    const net = results.reduce((sum, value) => sum + value, 0);
    const grossWins = wins.reduce((sum, value) => sum + value, 0);
    const grossLosses = Math.abs(losses.reduce((sum, value) => sum + value, 0));
    $("#stat-pnl").textContent = money(net);
    $("#stat-pnl").className = `stat-value ${net > 0 ? "positive" : net < 0 ? "negative" : ""}`;
    $("#stat-win-rate").textContent = `${trades.length ? Math.round(wins.length / trades.length * 100) : 0}%`;
    $("#stat-win-foot").textContent = `${wins.length} wins · ${losses.length} losses`;
    $("#stat-trades").textContent = trades.length.toLocaleString();
    $("#stat-factor").textContent = grossLosses ? (grossWins / grossLosses).toFixed(2) : grossWins ? "∞" : "—";
    $("#avg-win").textContent = money(wins.length ? grossWins / wins.length : 0);
    $("#avg-loss").textContent = money(losses.length ? losses.reduce((sum, value) => sum + value, 0) / losses.length : 0);
    $("#best-trade").textContent = money(wins.length ? Math.max(...wins) : 0);
    $("#worst-trade").textContent = money(losses.length ? Math.min(...losses) : 0);
    $("#insight-copy").textContent = insightText(trades, wins, losses);
    $("#chart-period-label").textContent = $("#period-select").selectedOptions[0].text.toUpperCase();
    $("#setup-period-label").textContent = $("#period-select").selectedOptions[0].text.toUpperCase();
    drawChart(trades);
    updateSetupPerformance(trades);
    const recent = [...state.trades].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    $("#recent-trades-content").innerHTML = tableMarkup(recent);
  }

  function updateSetupPerformance(trades) {
    const groups = new Map();
    trades.forEach(trade => {
      const key = setupKey(trade.setup);
      let group = groups.get(key);
      if (!group) {
        group = { key, label: setupLabel(trade.setup), count: 0, wins: 0, net: 0 };
        groups.set(key, group);
      }
      const result = pnl(trade);
      group.count++;
      if (result > 0) group.wins++;
      group.net += result;
    });

    const sorted = [...groups.values()].sort((a, b) => b.net - a.net || b.count - a.count || a.label.localeCompare(b.label));
    if (!sorted.length) {
      $("#setup-performance-content").innerHTML = `<div class="setup-empty">Log trades with a setup to compare their performance here.</div>`;
      return;
    }

    $("#setup-performance-content").innerHTML = `<div class="table-wrap setup-table-wrap">
      <table class="trade-table setup-table" aria-label="Performance grouped by setup">
        <thead><tr><th>SETUP</th><th>TRADES</th><th>WIN RATE</th><th>NET P&amp;L</th></tr></thead>
        <tbody>${sorted.map(group => `<tr>
          <td><button class="setup-filter-button" data-setup-filter="${escapeHtml(group.key)}">${escapeHtml(group.label)}</button></td>
          <td>${group.count}</td>
          <td>${Math.round(group.wins / group.count * 100)}%</td>
          <td class="pnl-cell ${group.net > 0 ? "positive" : group.net < 0 ? "negative" : ""}">${group.net > 0 ? "+" : ""}${money(group.net)}</td>
        </tr>`).join("")}</tbody>
      </table>
    </div>`;
  }

  function updateSetupFilter() {
    const select = $("#setup-filter");
    const selected = select.value;
    const setups = new Map();
    state.trades.forEach(trade => {
      const key = setupKey(trade.setup);
      if (!setups.has(key)) setups.set(key, setupLabel(trade.setup));
    });
    const options = [...setups.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([key, label]) => `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`)
      .join("");
    select.innerHTML = `<option value="">All setups</option>${options}`;
    if (setups.has(selected)) select.value = selected;
  }

  function insightText(trades, wins, losses) {
    if (!trades.length) return "Add a few trades to see your results here.";
    if (!losses.length) return "No losing trades in this period.";
    if (!wins.length) return "Review your notes for patterns in these trades.";
    const winRate = wins.length / trades.length;
    if (winRate >= .6) return "More winners than losers in this period.";
    return "More losers than winners in this period. Check your entries and exits.";
  }

  function drawChart(trades) {
    const svg = $("#equity-chart");
    const empty = $("#chart-empty");
    svg.innerHTML = "";
    empty.classList.toggle("hidden", trades.length > 0);
    if (!trades.length) return;
    const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date));
    const points = [0];
    sorted.forEach(trade => points.push(points[points.length - 1] + pnl(trade)));
    const min = Math.min(0, ...points);
    const max = Math.max(0, ...points);
    const range = max - min || 1;
    const left = 44, right = 744, top = 14, bottom = 216;
    const x = index => left + index / Math.max(points.length - 1, 1) * (right - left);
    const y = value => bottom - (value - min) / range * (bottom - top);
    const ns = "http://www.w3.org/2000/svg";
    const add = (name, attrs, parent = svg) => {
      const element = document.createElementNS(ns, name);
      Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
      parent.appendChild(element);
      return element;
    };
    for (let i = 0; i < 4; i++) {
      const gy = top + i * (bottom - top) / 3;
      add("line", { x1: left, y1: gy, x2: right, y2: gy, stroke: "#383838", "stroke-width": 1 });
      const amount = max - i * range / 3;
      const label = add("text", { x: 0, y: gy + 3, fill: "#8a8a8a", "font-size": 9, "font-family": "Segoe UI, Arial, sans-serif" });
      label.textContent = money(amount);
    }
    const coords = points.map((value, index) => `${x(index)},${y(value)}`);
    const path = `M ${coords.join(" L ")}`;
    add("path", { d: `${path} L ${x(points.length - 1)},${bottom} L ${x(0)},${bottom} Z`, fill: "url(#chart-fill)", opacity: ".22" });
    const defs = document.createElementNS(ns, "defs");
    defs.innerHTML = '<linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#c4a47b"/><stop offset="100%" stop-color="#c4a47b" stop-opacity="0"/></linearGradient>';
    svg.prepend(defs);
    add("path", { d: path, fill: "none", stroke: "#c4a47b", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" });
    add("circle", { cx: x(points.length - 1), cy: y(points[points.length - 1]), r: 3, fill: "#c4a47b", stroke: "#191919", "stroke-width": 2 });
  }

  /* ---------- Quant view ---------- */
  let QUANT_COLORS = {};
  function readChartColors() {
    const style = getComputedStyle(document.documentElement);
    const read = name => style.getPropertyValue(name).trim();
    return { accent: read("--chart-accent"), red: read("--chart-red"), green: read("--chart-green"), grid: read("--chart-grid"), text: read("--chart-text"), ink: read("--chart-ink"), axis: read("--chart-axis") };
  }

  function svgNode(parent, name, attrs) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attrs).forEach(([key, value]) => element.setAttribute(key, value));
    parent.appendChild(element);
    return element;
  }

  function svgMessage(svg, text) {
    svg.innerHTML = "";
    const [, , width, height] = svg.getAttribute("viewBox").split(" ").map(Number);
    const label = svgNode(svg, "text", { x: width / 2, y: height / 2, "text-anchor": "middle", fill: QUANT_COLORS.text, "font-size": 11, "font-family": "Segoe UI, Arial, sans-serif" });
    label.textContent = text;
  }

  function fmt(value, digits = 2) {
    if (value === null || value === undefined || Number.isNaN(value)) return "—";
    if (value === Infinity) return "∞";
    return value.toFixed(digits);
  }
  const pct = (value, digits = 0) => value === null || value === undefined ? "—" : `${(value * 100).toFixed(digits)}%`;
  const signedMoney = value => `${value > 0 ? "+" : ""}${money(value)}`;
  const tone = value => value > 0 ? "positive" : value < 0 ? "negative" : "";

  function quantStatCard(label, icon, value, foot, valueClass = "") {
    return `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon amber">${icon}</span></div>
      <div class="stat-value ${valueClass}">${value}</div><div class="stat-foot">${foot}</div></article>`;
  }

  function miniStats(items) {
    return items.map(([label, value, cls = ""]) => `<div><span>${label}</span><strong class="${cls}">${value}</strong></div>`).join("");
  }

  function chartFrame(svg, min, max, { left = 50, right = 512, top = 10, bottom = 206, ticks = 4 } = {}) {
    svg.innerHTML = "";
    const range = max - min || 1;
    const y = value => bottom - (value - min) / range * (bottom - top);
    for (let i = 0; i < ticks; i++) {
      const gy = top + i * (bottom - top) / (ticks - 1);
      svgNode(svg, "line", { x1: left, y1: gy, x2: right, y2: gy, stroke: QUANT_COLORS.grid, "stroke-width": 1 });
      const label = svgNode(svg, "text", { x: left - 6, y: gy + 3, "text-anchor": "end", fill: QUANT_COLORS.text, "font-size": 9, "font-family": "Segoe UI, Arial, sans-serif" });
      label.textContent = money(max - i * range / (ticks - 1));
    }
    if (min < 0 && max > 0) svgNode(svg, "line", { x1: left, y1: y(0), x2: right, y2: y(0), stroke: QUANT_COLORS.axis, "stroke-width": 1, "stroke-dasharray": "3 3" });
    return { y, left, right, top, bottom };
  }

  function xLabels(svg, frame, n) {
    [[frame.left, "start", "0"], [frame.right, "end", `${n} trades`]].forEach(([x, anchor, text]) => {
      const label = svgNode(svg, "text", { x, y: frame.bottom + 15, "text-anchor": anchor, fill: QUANT_COLORS.text, "font-size": 9, "font-family": "Segoe UI, Arial, sans-serif" });
      label.textContent = text;
    });
  }

  function drawMonteCarlo(svg, quant) {
    const mc = quant.monteCarlo;
    if (!mc) { svgMessage(svg, "Monte Carlo needs at least 10 trades."); return; }
    const n = quant.count;
    const stride = Math.max(1, Math.ceil(quant.equity.length / 200));
    const actual = quant.equity.map((value, index) => [index, value]).filter(([index]) => index % stride === 0 || index === n);
    const all = [0, ...mc.bands.flatMap(b => [b.p5, b.p95]), ...actual.map(point => point[1])];
    const frame = chartFrame(svg, Math.min(...all), Math.max(...all));
    const x = step => frame.left + step / n * (frame.right - frame.left);
    const bandPath = (lowKey, highKey) => {
      const low = mc.bands.map(b => `${x(b.step)},${frame.y(b[lowKey])}`);
      const high = [...mc.bands].reverse().map(b => `${x(b.step)},${frame.y(b[highKey])}`);
      return `M ${x(0)},${frame.y(0)} L ${low.join(" L ")} L ${high.join(" L ")} L ${x(0)},${frame.y(0)} Z`;
    };
    svgNode(svg, "path", { d: bandPath("p5", "p95"), fill: QUANT_COLORS.accent, opacity: .12 });
    svgNode(svg, "path", { d: bandPath("p25", "p75"), fill: QUANT_COLORS.accent, opacity: .24 });
    svgNode(svg, "path", { d: `M ${x(0)},${frame.y(0)} L ${mc.bands.map(b => `${x(b.step)},${frame.y(b.p50)}`).join(" L ")}`, fill: "none", stroke: QUANT_COLORS.accent, "stroke-width": 1.5, "stroke-dasharray": "5 3" });
    svgNode(svg, "path", { d: `M ${actual.map(([i, v]) => `${x(i)},${frame.y(v)}`).join(" L ")}`, fill: "none", stroke: QUANT_COLORS.ink, "stroke-width": 1.75, "stroke-linejoin": "round" });
    xLabels(svg, frame, n);
  }

  function drawDrawdown(svg, quant) {
    if (!quant.maxDrawdown) { svgMessage(svg, "No drawdown in this period."); return; }
    const n = quant.count;
    const stride = Math.max(1, Math.ceil(quant.drawdown.length / 300));
    const points = quant.drawdown.map((value, index) => [index, value]).filter(([index]) => index % stride === 0 || index === n);
    const frame = chartFrame(svg, -quant.maxDrawdown, 0);
    const x = index => frame.left + index / Math.max(n, 1) * (frame.right - frame.left);
    const line = points.map(([i, v]) => `${x(i)},${frame.y(v)}`).join(" L ");
    svgNode(svg, "path", { d: `M ${x(0)},${frame.y(0)} L ${line} L ${x(n)},${frame.y(0)} Z`, fill: QUANT_COLORS.red, opacity: .22 });
    svgNode(svg, "path", { d: `M ${line}`, fill: "none", stroke: QUANT_COLORS.red, "stroke-width": 1.5, "stroke-linejoin": "round" });
    xLabels(svg, frame, n);
  }

  function drawHistogram(svg, quant) {
    const bins = quant.histogram;
    if (!bins.length) { svgMessage(svg, "No trades."); return; }
    svg.innerHTML = "";
    const left = 30, right = 512, top = 10, bottom = 160;
    const min = bins[0].lo, max = bins[bins.length - 1].hi, span = max - min || 1;
    const peak = Math.max(...bins.map(bin => bin.count));
    const x = value => left + (value - min) / span * (right - left);
    svgNode(svg, "line", { x1: left, y1: bottom, x2: right, y2: bottom, stroke: QUANT_COLORS.grid });
    bins.forEach(bin => {
      const height = bin.count / peak * (bottom - top);
      const color = bin.hi <= 0 ? QUANT_COLORS.red : bin.lo >= 0 ? QUANT_COLORS.green : QUANT_COLORS.accent;
      const rect = svgNode(svg, "rect", { x: x(bin.lo) + 1, y: bottom - height, width: Math.max(1, x(bin.hi) - x(bin.lo) - 2), height, fill: color, opacity: .8, rx: 2 });
      const title = svgNode(rect, "title", {});
      title.textContent = `${money(bin.lo)} to ${money(bin.hi)}: ${bin.count} ${bin.count === 1 ? "trade" : "trades"}`;
    });
    if (min < 0 && max > 0) svgNode(svg, "line", { x1: x(0), y1: top, x2: x(0), y2: bottom, stroke: QUANT_COLORS.text, "stroke-dasharray": "3 3" });
    [[left, "start", money(min)], [right, "end", money(max)]].forEach(([px, anchor, text]) => {
      const label = svgNode(svg, "text", { x: px, y: bottom + 15, "text-anchor": anchor, fill: QUANT_COLORS.text, "font-size": 9, "font-family": "Segoe UI, Arial, sans-serif" });
      label.textContent = text;
    });
    if (min < 0 && max > 0) {
      const label = svgNode(svg, "text", { x: x(0), y: bottom + 15, "text-anchor": "middle", fill: QUANT_COLORS.text, "font-size": 9, "font-family": "Segoe UI, Arial, sans-serif" });
      label.textContent = "$0";
    }
  }

  function edgeMarkup(quant) {
    const rows = [];
    rows.push(["Average per trade", `<span class="${tone(quant.expectancy)}">${signedMoney(quant.expectancy)}</span>${quant.expectancyR !== null ? ` <small>· ${fmt(quant.expectancyR)}R</small>` : ""}`]);
    rows.push(["95% confidence interval", quant.ci ? `${signedMoney(quant.ci[0])} to ${signedMoney(quant.ci[1])}` : "—"]);
    rows.push(["t-statistic", quant.tStat === null ? "—" : fmt(quant.tStat)]);
    rows.push(["p-value (approx.)", quant.pValue === null ? `needs ${window.MosaicQuant.MIN_SAMPLE}+ trades` : quant.pValue < 0.001 ? "< 0.001" : fmt(quant.pValue, 3)]);
    rows.push(["Trades for 95% confidence", quant.requiredTrades === null ? "—" : `~${quant.requiredTrades.toLocaleString()} <small>(you have ${quant.count.toLocaleString()})</small>`]);
    let verdict;
    if (quant.smallSample) {
      verdict = `Only ${quant.count} ${quant.count === 1 ? "trade" : "trades"} so far. That is too few to separate skill from luck, so treat every number here as provisional. Aim for 30 at the very least, and ideally 100+.`;
    } else if (quant.ci && quant.ci[0] > 0) {
      verdict = "The whole 95% interval sits above zero, so the data supports a genuinely positive edge, assuming your trades are roughly independent and the future resembles this sample.";
    } else if (quant.ci && quant.ci[1] < 0) {
      verdict = "The whole 95% interval sits below zero, which points to a negative expectancy. Review the segments below before trading this approach further.";
    } else {
      verdict = `The interval includes zero, so these results cannot yet be told apart from luck.${quant.requiredTrades ? ` At the current average and volatility you would need roughly ${quant.requiredTrades.toLocaleString()} trades to be 95% confident.` : ""}`;
    }
    return `<div class="quant-edge-rows">${rows.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join("")}</div>
      <p class="quant-verdict">${escapeHtml(verdict)}</p>`;
  }

  function drawVolumeSurface(surfaceRecords) {
    const surface = window.MosaicQuant.volumeSurface(surfaceRecords);
    const host = $("#volume-surface");
    if (!surface) {
      host.innerHTML = `<div class="volume-empty">Add entry/exit prices and quantity to build the volume surface.</div>`;
      return;
    }
    const width = 720, height = 280, left = 52, right = 710, top = 12, bottom = 232;
    const svg = $("#volume-surface-chart");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.innerHTML = "";
    const ns = "http://www.w3.org/2000/svg";
    const color = ratio => {
      if (ratio <= 0.15) return "#2c3834";
      if (ratio <= 0.35) return "#46584d";
      if (ratio <= 0.55) return "#72846f";
      if (ratio <= 0.75) return "#b09a70";
      return "#c4a47b";
    };
    const colWidth = (right - left) / surface.buckets;
    const rowHeight = (bottom - top) / surface.priceBins;
    for (let column = 0; column < surface.buckets; column++) {
      for (let row = 0; row < surface.priceBins; row++) {
        const rect = document.createElementNS(ns, "rect");
        const volume = surface.cells[column][row];
        rect.setAttribute("x", left + column * colWidth + 1);
        rect.setAttribute("y", bottom - (row + 1) * rowHeight + 1);
        rect.setAttribute("width", Math.max(1, colWidth - 2));
        rect.setAttribute("height", Math.max(1, rowHeight - 2));
        rect.setAttribute("rx", 2);
        rect.setAttribute("fill", volume ? color(volume / surface.peak) : "#171717");
        rect.setAttribute("opacity", volume ? ".92" : ".45");
        svg.appendChild(rect);
      }
    }
    const addText = (x, y, text, anchor = "middle") => {
      const label = document.createElementNS(ns, "text");
      label.setAttribute("x", x); label.setAttribute("y", y); label.setAttribute("fill", "#8a8a8a");
      label.setAttribute("font-size", 9); label.setAttribute("font-family", "Segoe UI, Arial, sans-serif");
      label.setAttribute("text-anchor", anchor); label.textContent = text; svg.appendChild(label);
    };
    addText(left, height - 13, surface.minDate, "start");
    addText(right, height - 13, surface.maxDate, "end");
    addText(left - 8, top + 3, money(surface.maxPrice), "end");
    addText(left - 8, bottom + 3, money(surface.minPrice), "end");
    $("#volume-surface-summary").textContent = `${surface.buckets} time buckets · ${surface.priceBins} price bins · Peak ${surface.peak.toLocaleString()} units`;
  }

  function segmentsMarkup(quant) {
    const section = (title, groups, limit) => groups.length ? `<tr class="seg-head"><td colspan="5">${title}</td></tr>${groups.slice(0, limit).map(group => `<tr class="${group.count < 5 ? "thin" : ""}"${group.count < 5 ? ' title="Fewer than 5 trades"' : ""}>
        <td>${escapeHtml(group.label)}</td><td>${group.count}</td><td>${pct(group.winRate)}</td>
        <td class="pnl-cell ${tone(group.expectancy)}">${signedMoney(group.expectancy)}</td>
        <td class="pnl-cell ${tone(group.net)}">${signedMoney(group.net)}</td></tr>`).join("")}` : "";
    return `<div class="table-wrap quant-table-wrap"><table class="trade-table quant-table" aria-label="Performance by segment">
      <thead><tr><th>SEGMENT</th><th>TRADES</th><th>WIN RATE</th><th>EXPECTANCY</th><th>NET P&amp;L</th></tr></thead>
      <tbody>${section("BY WEEKDAY", quant.byWeekday, 7)}${section("BY DIRECTION", quant.bySide, 2)}${section("BY SYMBOL", quant.bySymbol, 8)}</tbody></table></div>
      <div class="setup-performance-foot">Faded rows have fewer than 5 trades; small samples mislead easily. Trades only carry a date, so weekday is shown rather than hour.</div>`;
  }

  function updateQuant() {
    QUANT_COLORS = readChartColors();
    const trades = getPeriodTrades($("#quant-period-select")).sort((a, b) => a.date.localeCompare(b.date));
    const records = trades.map(trade => ({
      date: trade.date, pnl: pnl(trade), risk: Number(trade.risk),
      symbol: trade.symbol.toUpperCase(), side: trade.side, setup: trade.setup || "",
      entry: Number(trade.entry), exit: Number(trade.exit), quantity: Number(trade.quantity)
    }));
    const quant = window.MosaicQuant.analyze(records);
    $("#quant-empty").classList.toggle("hidden", Boolean(quant));
    $("#quant-body").classList.toggle("hidden", !quant);
    if (!quant) return;

    const noRisk = quant.rCount === 0;
    const kellyText = quant.kelly === null ? "—" : quant.kelly <= 0 ? "No edge" : pct(quant.kelly, 1);
    $("#quant-stats").innerHTML = [
      quantStatCard("Expectancy / trade", "◎", signedMoney(quant.expectancy), quant.expectancyR !== null ? `${fmt(quant.expectancyR)}R per trade (${quant.rCount} with risk)` : "Average result per trade", tone(quant.expectancy)),
      quantStatCard("Payoff ratio", "⇄", fmt(quant.payoff), "Average win ÷ average loss"),
      quantStatCard("Sharpe (per trade)", "σ", fmt(quant.sharpePerTrade), "Mean ÷ standard deviation"),
      quantStatCard("Sortino (per trade)", "↓", fmt(quant.sortinoPerTrade), "Penalises losing trades only"),
      quantStatCard("Max drawdown", "▼", quant.maxDrawdown ? `-${money(quant.maxDrawdown)}` : "$0.00", `Longest wait for a new high: ${quant.longestDrawdownTrades} trades`, quant.maxDrawdown ? "negative" : ""),
      quantStatCard("Recovery factor", "↺", fmt(quant.recoveryFactor), "Net P&amp;L ÷ max drawdown"),
      quantStatCard("SQN", "Q", fmt(quant.sqn), noRisk ? "Add planned risk to trades to enable" : "System quality (R-multiples)"),
      quantStatCard("Kelly fraction", "∿", kellyText, quant.kelly > 0 ? `Half-Kelly ${pct(quant.kelly / 2, 1)} · full Kelly is aggressive` : "Optimal bet size from win rate and payoff")
    ].join("");

    $("#quant-sample-badge").textContent = `${quant.count} ${quant.count === 1 ? "TRADE" : "TRADES"}${quant.smallSample ? " · SMALL SAMPLE" : ""}`;
    $("#quant-edge").innerHTML = edgeMarkup(quant);

    drawMonteCarlo($("#mc-chart"), quant);
    const mc = quant.monteCarlo;
    $("#mc-sub").textContent = mc ? `${mc.sims.toLocaleString()} reshuffles of your ${quant.count} trades` : "Resampled equity paths";
    $("#mc-stats").innerHTML = mc ? miniStats([
      ["Median outcome", signedMoney(mc.finalP50), tone(mc.finalP50)],
      ["5th – 95th percentile", `${signedMoney(mc.finalP5)} to ${signedMoney(mc.finalP95)}`],
      ["Chance of profit", pct(mc.probProfit)],
      ["Typical max drawdown", `-${money(mc.drawdownP50)}`],
      ["Bad-case drawdown (95th)", `-${money(mc.drawdownP95)}`, "negative"]
    ]) : "";

    drawDrawdown($("#dd-chart"), quant);
    $("#dd-stats").innerHTML = miniStats([
      ["Max drawdown", `-${money(quant.maxDrawdown)}`, quant.maxDrawdown ? "negative" : ""],
      ["Current drawdown", quant.currentDrawdown ? `-${money(quant.currentDrawdown)}` : "At equity high"],
      ["Trades since peak", String(quant.currentDrawdownTrades)],
      ["Longest underwater", `${quant.longestDrawdownTrades} trades`]
    ]);

    drawHistogram($("#hist-chart"), quant);
    const current = quant.streaks.currentSign === 0 ? "—" : `${quant.streaks.current} ${quant.streaks.currentSign > 0 ? "wins" : "losses"}`;
    $("#streak-stats").innerHTML = miniStats([
      ["Longest win streak", String(quant.streaks.maxWinStreak)],
      ["Longest loss streak", String(quant.streaks.maxLossStreak)],
      ["Current streak", current],
      ["Std dev per trade", money(quant.stdev)]
    ]);
    $("#quant-segments").innerHTML = segmentsMarkup(quant);
    drawVolumeSurface(records);
  }

  function updateTrades() {
    const query = $("#trade-search").value.trim().toLowerCase();
    const filter = $("#result-filter").value;
    const setup = $("#setup-filter").value;
    const filtered = [...state.trades].sort((a, b) => b.date.localeCompare(a.date)).filter(trade => {
      const matchesSearch = !query || trade.symbol.toLowerCase().includes(query) || (trade.setup || "").toLowerCase().includes(query);
      const result = pnl(trade);
      const matchesResult = filter === "all" || (filter === "win" && result > 0) || (filter === "loss" && result < 0) || (filter === "breakeven" && result === 0);
      return matchesSearch && matchesResult && (!setup || setupKey(trade.setup) === setup);
    });
    $("#trade-total-count").textContent = `${filtered.length} ${filtered.length === 1 ? "trade" : "trades"}`;
    $("#all-trades-content").innerHTML = tableMarkup(filtered, true);
    $("#nav-trade-count").textContent = String(state.trades.length);
  }

  function render() {
    updateDashboard();
    updateSetupFilter();
    updateTrades();
    if (viewHooks[state.view]) viewHooks[state.view]();
  }

  function setView(view) {
    state.view = view;
    $$(".page-view").forEach(section => section.classList.toggle("hidden", section.id !== `${view}-view`));
    $("#breadcrumb-current").textContent = VIEW_TITLES[view] || view;
    $$(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.view === view));
    if (viewHooks[view]) viewHooks[view]();
  }

  function openTradeDialog(trade) {
    const form = $("#trade-form");
    form.reset();
    $("#trade-id").value = trade ? trade.id : "";
    $("#trade-modal-title").textContent = trade ? "Edit trade" : "Log a trade";
    $("#trade-date").value = trade ? trade.date : new Date().toISOString().slice(0, 10);
    $("#symbol").value = trade ? trade.symbol : "";
    $("#side").value = trade ? trade.side : "Long";
    $("#quantity").value = trade ? trade.quantity : "";
    $("#entry").value = trade ? trade.entry : "";
    $("#exit").value = trade ? trade.exit : "";
    $("#fees").value = trade ? trade.fees : "0";
    $("#pnl-override").value = trade && Number.isFinite(Number(trade.pnlOverride)) ? trade.pnlOverride : "";
    $("#risk").value = trade && Number.isFinite(Number(trade.risk)) ? trade.risk : "";
    $("#setup").value = trade ? trade.setup || "" : "";
    $("#notes").value = trade ? trade.notes || "" : "";
    $("#form-error").textContent = "";
    if (hooks.tradeOpen) hooks.tradeOpen(trade);
    $("#trade-dialog").showModal();
  }

  function saveTrade(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const trade = {
      id: $("#trade-id").value || crypto.randomUUID(),
      symbol: $("#symbol").value.trim().toUpperCase(),
      date: $("#trade-date").value,
      side: $("#side").value,
      quantity: Number($("#quantity").value),
      entry: Number($("#entry").value),
      exit: Number($("#exit").value),
      fees: Number($("#fees").value || 0),
      pnlOverride: $("#pnl-override").value.trim() === "" ? undefined : Number($("#pnl-override").value),
      risk: $("#risk").value.trim() === "" ? undefined : Number($("#risk").value),
      setup: $("#setup").value.trim(),
      notes: $("#notes").value.trim()
    };
    if (!trade.symbol || trade.entry <= 0 || trade.exit <= 0 || trade.quantity <= 0 || trade.fees < 0 ||
        (trade.pnlOverride !== undefined && !Number.isFinite(trade.pnlOverride)) ||
        (trade.risk !== undefined && (!Number.isFinite(trade.risk) || trade.risk <= 0))) {
      $("#form-error").textContent = "Enter a symbol and positive prices and quantity; fees cannot be negative and planned risk must be above zero.";
      return;
    }
    const index = state.trades.findIndex(item => item.id === trade.id);
    Object.assign(trade, hooks.tradeCollect ? hooks.tradeCollect() : {});
    if (index >= 0) state.trades[index] = { ...state.trades[index], ...trade };
    else state.trades.push(trade);
    if (!persist()) return;
    $("#trade-dialog").close();
    render();
    showToast(index >= 0 ? "Trade updated." : "Trade saved.");
  }

  function deleteTrade(id) {
    const trade = state.trades.find(item => item.id === id);
    if (!trade || !window.confirm(`Delete the ${trade.symbol} trade from ${shortDate(trade.date)}?`)) return;
    state.trades = state.trades.filter(item => item.id !== id);
    if (persist()) {
      render();
      showToast("Trade deleted.");
    }
  }

  function parseCsv(text) {
    const candidates = [",", ";", "\t"];
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const delimiter = candidates.sort((a, b) => {
      const count = separator => {
        let total = 0, quoted = false;
        for (let i = 0; i < firstLine.length; i++) {
          if (firstLine[i] === '"' && firstLine[i + 1] === '"' && quoted) i++;
          else if (firstLine[i] === '"') quoted = !quoted;
          else if (firstLine[i] === separator && !quoted) total++;
        }
        return total;
      };
      return count(b) - count(a);
    })[0];
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = !quoted;
      else if (char === delimiter && !quoted) { row.push(cell); cell = ""; }
      else if ((char === "\n" || char === "\r") && !quoted) {
        if (char === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); cell = "";
        if (row.some(value => value.trim() !== "")) rows.push(row);
        row = [];
      } else cell += char;
    }
    row.push(cell);
    if (row.some(value => value.trim() !== "")) rows.push(row);
    return rows;
  }

  const COLUMN_ALIASES = {
    symbol: ["symbol", "ticker", "instrument", "asset", "market", "product", "security"],
    date: ["date", "trade date", "closed at", "close date", "exit date", "entry date", "timestamp", "date time", "datetime", "time", "executed at", "execution time", "trade timestamp"],
    side: ["side", "direction", "type", "position", "action", "buy sell", "trade action", "trade direction"],
    entry: ["entry", "entry price", "open price", "average entry", "avg entry", "avg entry price", "buy price", "entry avg price", "average open price", "average entry price"],
    exit: ["exit", "exit price", "close price", "average exit", "avg exit", "avg exit price", "sell price", "exit avg price", "average close price", "average exit price"],
    quantity: ["quantity", "qty", "size", "shares", "contracts", "volume", "units", "filled quantity", "filled qty"],
    fees: ["fees", "fee", "commission", "commissions", "costs", "commission fee", "comm fee", "commission usd"],
    pnlOverride: ["realized pnl", "realized pnl usd", "net pnl", "net pnl usd", "pnl", "pnl usd", "profit loss"],
    risk: ["risk", "planned risk", "initial risk", "risk amount", "risk usd", "r risk", "stop risk"],
    setup: ["setup", "strategy", "tag", "pattern"],
    notes: ["notes", "note", "comment", "comments", "memo"]
  };

  function normalizeHeader(value) {
    return value.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  }

  function numberFromCell(value) {
    let cleaned = value.trim().replace(/[$€£\s]/g, "").replace(/^\((.*)\)$/, "-$1");
    if (!cleaned) return NaN;
    const comma = cleaned.lastIndexOf(",");
    const dot = cleaned.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      const decimal = comma > dot ? "," : ".";
      const thousands = decimal === "," ? "." : ",";
      cleaned = cleaned.split(thousands).join("");
      if (decimal === ",") cleaned = cleaned.replace(",", ".");
    } else if (comma >= 0) {
      cleaned = /^-?\d{1,3}(,\d{3})+$/.test(cleaned) ? cleaned.replace(/,/g, "") : cleaned.replace(",", ".");
    }
    return Number(cleaned);
  }

  function dateFromCell(value) {
    const text = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
  }

  function getCsvMapping(headers) {
    const normalizedHeaders = headers.map(normalizeHeader);
    const mapping = {};
    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      mapping[field] = normalizedHeaders.findIndex(header => aliases.includes(header));
    }
    return mapping;
  }

  function normalizeCsv(rows, mapping) {
    const required = ["symbol", "date", "side", "entry", "exit", "quantity"];
    const missing = required.filter(field => mapping[field] < 0);
    const accepted = [], issues = [];
    rows.slice(1).forEach((cells, index) => {
      const get = field => mapping[field] < 0 ? "" : (cells[mapping[field]] || "").trim();
      const sideText = get("side").toLowerCase();
      const side = /^(short|sell|sold|sto|stc|sell to open|sell to close|s)$/.test(sideText) ? "Short" :
        /^(long|buy|bought|bto|btc|buy to open|buy to close|b)$/.test(sideText) ? "Long" : "";
      const trade = {
        id: crypto.randomUUID(),
        symbol: get("symbol").toUpperCase(),
        date: dateFromCell(get("date")),
        side,
        entry: numberFromCell(get("entry")),
        exit: numberFromCell(get("exit")),
        quantity: numberFromCell(get("quantity")),
        fees: mapping.fees < 0 || !get("fees") ? 0 : numberFromCell(get("fees")),
        setup: get("setup"),
        notes: get("notes")
      };
      if (mapping.pnlOverride >= 0 && get("pnlOverride") !== "") {
        trade.pnlOverride = numberFromCell(get("pnlOverride"));
      }
      if (mapping.risk >= 0 && get("risk") !== "") trade.risk = numberFromCell(get("risk"));
      if (!trade.symbol || !trade.date || !trade.side || !Number.isFinite(trade.entry) || trade.entry <= 0 ||
          !Number.isFinite(trade.exit) || trade.exit <= 0 || !Number.isFinite(trade.quantity) || trade.quantity <= 0 ||
          !Number.isFinite(trade.fees) || trade.fees < 0 ||
          (trade.pnlOverride !== undefined && !Number.isFinite(trade.pnlOverride)) ||
          (trade.risk !== undefined && (!Number.isFinite(trade.risk) || trade.risk <= 0))) {
        issues.push(index + 2);
      } else accepted.push(trade);
    });
    return { accepted, issues, total: rows.length - 1, missing };
  }

  function isPaperTradeHistory(rows) {
    if (!rows.length) return false;
    const headers = rows[0].map(normalizeHeader);
    return ["symbol", "trade number", "type", "date and time", "price", "size qty", "net pnl usd"]
      .every(header => headers.includes(header));
  }

  function parsePaperTradeHistory(rows) {
    const headers = rows[0].map(normalizeHeader);
    const column = name => headers.indexOf(name);
    const columns = {
      symbol: column("symbol"),
      number: column("trade number"),
      type: column("type"),
      date: column("date and time"),
      orderId: column("order id"),
      price: column("price"),
      quantity: column("size qty"),
      pnl: column("net pnl usd"),
      fees: column("commission usd")
    };
    const groups = new Map();
    for (const cells of rows.slice(1)) {
      const get = name => columns[name] < 0 ? "" : (cells[columns[name]] || "").trim();
      const type = get("type").toLowerCase().match(/^(entry|exit)\s+(long|short)$/);
      if (!type) continue;
      const symbol = get("symbol").trim().toUpperCase();
      const tradeNumber = get("number");
      if (!symbol || !tradeNumber) continue;
      const key = `${symbol}:${tradeNumber}`;
      const trade = groups.get(key) || {
        id: crypto.randomUUID(),
        importKey: `paper-trading:${key}`,
        symbol,
        side: type[2] === "short" ? "Short" : "Long",
        setup: "",
        notes: ""
      };
      const price = numberFromCell(get("price"));
      const quantity = numberFromCell(get("quantity"));
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) continue;
      if (type[1] === "entry") {
        trade.entry = price;
        trade.quantity = quantity;
        trade.entryOrderId = get("orderId");
      } else {
        trade.exit = price;
        trade.date = dateFromCell(get("date"));
        trade.pnlOverride = numberFromCell(get("pnl"));
        trade.fees = get("fees") ? numberFromCell(get("fees")) : 0;
        trade.exitOrderId = get("orderId");
      }
      groups.set(key, trade);
    }
    return [...groups.values()].filter(trade =>
      trade.entry > 0 && trade.exit > 0 && trade.quantity > 0 && trade.date &&
      Number.isFinite(trade.pnlOverride) && Number.isFinite(trade.fees) && trade.fees >= 0
    );
  }

  function deduplicateImportedTrades(trades) {
    const seenKeys = new Set(state.trades.map(trade => trade.importKey).filter(Boolean));
    const legacyFingerprints = new Set(state.trades.filter(trade => !trade.importKey).map(trade =>
      [trade.symbol, trade.date, trade.side, trade.entry, trade.exit, trade.quantity, pnl(trade)].join("|")
    ));
    const accepted = [];
    let duplicates = 0;
    for (const trade of trades) {
      const fingerprint = [trade.symbol, trade.date, trade.side, trade.entry, trade.exit, trade.quantity, pnl(trade)].join("|");
      if ((trade.importKey && seenKeys.has(trade.importKey)) || legacyFingerprints.has(fingerprint)) {
        duplicates++;
        continue;
      }
      if (trade.importKey) seenKeys.add(trade.importKey);
      accepted.push(trade);
    }
    return { accepted, duplicates };
  }

  function showImportPreview(trades, summary) {
    state.importRows = trades;
    $("#import-feedback").textContent = summary;
    $("#import-feedback").className = "import-feedback";
    $("#import-mapping").classList.add("hidden");
    $("#import-preview").innerHTML = trades.length
      ? `<div class="preview-summary">${trades.length} trades ready to import</div><div class="preview-wrap">${tableMarkup(trades.slice(0, 6))}</div>`
      : `<div class="preview-summary">No new trades to import.</div>`;
    $("#import-preview").classList.remove("hidden");
    $("#confirm-import").disabled = trades.length === 0;
  }

  async function handleCsvFiles(fileList) {
    $("#import-feedback").className = "import-feedback";
    $("#import-feedback").textContent = "";
    $("#import-preview").classList.add("hidden");
    $("#import-mapping").classList.add("hidden");
    $("#confirm-import").disabled = true;
    state.importRows = [];
    state.csvRows = [];
    state.csvHeaders = [];
    state.csvMapping = {};
    const selected = [...fileList];
    if (!selected.length) return;
    const sources = [];
    const errors = [];
    for (const file of selected) {
      if (file.size > MAX_CSV_BYTES) {
        errors.push(`${file.name}: over 5 MB`);
        continue;
      }
      if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
        errors.push(`${file.name}: not a CSV`);
        continue;
      }
      try {
        const rows = parseCsv(await file.text());
        sources.push({ file, rows });
      } catch (error) {
        errors.push(`${file.name}: ${error.message || "could not read file"}`);
      }
    }
    const tradeHistorySources = sources.filter(source => isPaperTradeHistory(source.rows));
    if (tradeHistorySources.length) {
      const historyTrades = tradeHistorySources.flatMap(source => parsePaperTradeHistory(source.rows));
      const supportingFiles = sources.length - tradeHistorySources.length;
      const { accepted, duplicates } = deduplicateImportedTrades(historyTrades);
      const details = [
        `${accepted.length} closed trades found in ${tradeHistorySources.length} Trade History export${tradeHistorySources.length === 1 ? "" : "s"}.`,
        duplicates ? `${duplicates} duplicate trade${duplicates === 1 ? "" : "s"} merged or already imported.` : "",
        supportingFiles ? `${supportingFiles} other export${supportingFiles === 1 ? "" : "s"} skipped (orders, positions, balances, or activity are not closed trades).` : "",
        errors.length ? `${errors.length} file${errors.length === 1 ? "" : "s"} could not be read.` : ""
      ].filter(Boolean).join(" ");
      showImportPreview(accepted, details);
      return;
    }
    if (sources.length === 1 && selected.length === 1) {
      const rows = sources[0].rows;
      if (rows.length < 2) {
        showImportError("This CSV has a header row but no trade rows.");
        return;
      }
      state.csvRows = rows;
      state.csvHeaders = rows[0].map(header => header.trim());
      state.csvMapping = getCsvMapping(state.csvHeaders);
      renderCsvMapping();
      prepareCsvImport();
      if (errors.length) $("#import-feedback").textContent = errors.join("; ");
      return;
    }
    const imported = [];
    let skippedFiles = 0;
    let invalidRows = 0;
    for (const source of sources) {
      if (source.rows.length < 2) {
        skippedFiles++;
        continue;
      }
      const mapping = getCsvMapping(source.rows[0]);
      const parsed = normalizeCsv(source.rows, mapping);
      if (parsed.missing.length) {
        skippedFiles++;
        continue;
      }
      imported.push(...parsed.accepted);
      invalidRows += parsed.issues.length;
    }
    const { accepted, duplicates } = deduplicateImportedTrades(imported);
    const details = [
      `${accepted.length} trades ready from ${sources.length} selected CSV file${sources.length === 1 ? "" : "s"}.`,
      skippedFiles ? `${skippedFiles} file${skippedFiles === 1 ? "" : "s"} had no recognized trade columns and were skipped.` : "",
      invalidRows ? `${invalidRows} invalid row${invalidRows === 1 ? "" : "s"} skipped.` : "",
      duplicates ? `${duplicates} duplicate${duplicates === 1 ? "" : "s"} skipped.` : "",
      errors.length ? `${errors.length} file${errors.length === 1 ? "" : "s"} could not be read.` : ""
    ].filter(Boolean).join(" ");
    if (accepted.length || imported.length || sources.length > 1) {
      showImportPreview(accepted, details);
      return;
    }
    if (sources.length === 1 && sources[0].rows.length > 1) {
      state.csvRows = sources[0].rows;
      state.csvHeaders = sources[0].rows[0].map(header => header.trim());
      state.csvMapping = getCsvMapping(state.csvHeaders);
      renderCsvMapping();
      prepareCsvImport();
      return;
    }
    showImportError(errors.length ? errors.join("; ") : "No usable CSV files or closed trade rows were found.");
  }

  function renderCsvMapping() {
    const fields = [
      ["symbol", "Symbol", true],
      ["date", "Trade date", true],
      ["side", "Direction", true],
      ["entry", "Entry price", true],
      ["exit", "Exit price", true],
      ["quantity", "Quantity", true],
      ["fees", "Fees", false],
      ["pnlOverride", "Realized P&L", false],
      ["risk", "Planned risk", false],
      ["setup", "Setup", false],
      ["notes", "Notes", false]
    ];
    const options = state.csvHeaders.map((header, index) => `<option value="${index}">${escapeHtml(header || `Column ${index + 1}`)}</option>`).join("");
    $("#import-mapping").innerHTML = `<div class="mapping-heading"><strong>Match your CSV columns</strong><span>Check these matches before importing.</span></div>
      <div class="mapping-grid">${fields.map(([field, label, required]) => {
        const selected = state.csvMapping[field];
        return `<label class="mapping-field"><span>${label}${required ? " *" : ""}</span><select data-csv-field="${field}" aria-label="CSV column for ${label}">
          <option value="-1"${selected < 0 ? " selected" : ""}>${required ? "Choose a column…" : "Skip"}</option>
          ${options.replace(`value="${selected}"`, `value="${selected}" selected`)}
        </select></label>`;
      }).join("")}</div>`;
    $("#import-mapping").classList.remove("hidden");
    $$("[data-csv-field]", $("#import-mapping")).forEach(select => {
      select.addEventListener("change", () => {
        state.csvMapping[select.dataset.csvField] = Number(select.value);
        prepareCsvImport();
      });
    });
  }

  function prepareCsvImport() {
    $("#import-preview").classList.add("hidden");
    $("#confirm-import").disabled = true;
    state.importRows = [];
    const parsed = normalizeCsv(state.csvRows, state.csvMapping);
    if (parsed.missing.length) {
      showImportError(`Choose CSV columns for: ${parsed.missing.join(", ")}.`);
      return;
    }
    if (!parsed.accepted.length) {
      showImportError(`No valid trades found. Check date, direction, prices, and quantity. ${parsed.issues.length} row(s) need correction.`);
      return;
    }
    state.importRows = parsed.accepted;
    $("#import-feedback").textContent = parsed.issues.length
      ? `${parsed.issues.length} invalid row(s) will be skipped.`
      : "";
    $("#import-feedback").className = parsed.issues.length ? "import-feedback" : "";
    const skipped = parsed.issues.length ? ` · ${parsed.issues.length} invalid row(s) will be skipped` : "";
    $("#import-preview").innerHTML = `<div class="preview-summary">${parsed.accepted.length} ready to import${skipped}</div><div class="preview-wrap">${tableMarkup(parsed.accepted.slice(0, 4))}</div>`;
    $("#import-preview").classList.remove("hidden");
    $("#confirm-import").disabled = false;
  }

  function showImportError(message) {
    const feedback = $("#import-feedback");
    feedback.textContent = message;
    feedback.className = "import-feedback error";
  }

  function confirmImport() {
    if (!state.importRows.length) return;
    state.trades.push(...state.importRows);
    if (!persist()) return;
    const count = state.importRows.length;
    state.importRows = [];
    $("#import-dialog").close();
    $("#csv-file").value = "";
    $("#import-preview").innerHTML = "";
    $("#import-preview").classList.add("hidden");
    $("#import-mapping").innerHTML = "";
    $("#import-mapping").classList.add("hidden");
    $("#confirm-import").disabled = true;
    state.csvRows = [];
    state.csvHeaders = [];
    state.csvMapping = {};
    render();
    showToast(`${count} ${count === 1 ? "trade" : "trades"} imported.`);
  }

  function downloadCsv() {
    const headers = ["symbol", "date", "side", "entry", "exit", "quantity", "fees", "realized_pnl", "setup", "notes", "risk"];
    const quote = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const content = [headers, ...state.trades.map(trade => headers.map(header =>
      header === "realized_pnl" ? trade.pnlOverride ?? "" : trade[header]
    ))]
      .map(row => row.map(quote).join(",")).join("\r\n");
    const account = window.MosaicAccounts ? window.MosaicAccounts.active().name : "";
    const slug = account.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    downloadFile(slug && slug !== "main-account" ? `mosaic-trades-${slug}.csv` : "mosaic-trades.csv", content, "text/csv;charset=utf-8");
  }

  function downloadTemplate() {
    const content = "symbol,date,side,entry,exit,quantity,fees,realized_pnl,setup,notes,risk\r\nAAPL,2026-03-10,Long,210.25,214.80,10,1.25,,Breakout,Waited for confirmation,22.50";
    downloadFile("mosaic-import-template.csv", content, "text/csv;charset=utf-8");
  }

  function downloadFile(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    $("#toast-region").appendChild(toast);
    window.setTimeout(() => toast.remove(), 3200);
  }

  function openImportDialog() {
    $("#import-feedback").textContent = "";
    $("#import-feedback").className = "import-feedback";
    $("#import-preview").innerHTML = "";
    $("#import-preview").classList.add("hidden");
    $("#import-mapping").innerHTML = "";
    $("#import-mapping").classList.add("hidden");
    $("#csv-file").value = "";
    $("#confirm-import").disabled = true;
    state.importRows = [];
    state.csvRows = [];
    state.csvHeaders = [];
    state.csvMapping = {};
    $("#import-dialog").showModal();
  }

  $("#today-label").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  $$(".nav-link").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
  $$("[data-view='trades']:not(.nav-link)").forEach(button => button.addEventListener("click", () => setView("trades")));
  $("#new-trade-button").addEventListener("click", () => openTradeDialog());
  $("#new-trade-button-secondary").addEventListener("click", () => openTradeDialog());
  $("#import-button").addEventListener("click", openImportDialog);
  $("#export-button").addEventListener("click", downloadCsv);
  $("#trade-form").addEventListener("submit", saveTrade);
  $("#period-select").addEventListener("change", updateDashboard);
  $("#quant-period-select").addEventListener("change", updateQuant);
  $("#trade-search").addEventListener("input", updateTrades);
  $("#result-filter").addEventListener("change", updateTrades);
  $("#setup-filter").addEventListener("change", updateTrades);
  $("#csv-file").addEventListener("change", event => handleCsvFiles(event.target.files));
  $("#confirm-import").addEventListener("click", confirmImport);
  $("#template-button").addEventListener("click", downloadTemplate);
  $$(".close-dialog").forEach(button => button.addEventListener("click", () => button.closest("dialog").close()));
  $("#csv-dropzone").addEventListener("dragover", event => { event.preventDefault(); event.currentTarget.classList.add("dragover"); });
  $("#csv-dropzone").addEventListener("dragleave", event => event.currentTarget.classList.remove("dragover"));
  $("#csv-dropzone").addEventListener("drop", event => {
    event.preventDefault();
    event.currentTarget.classList.remove("dragover");
    handleCsvFiles(event.dataTransfer.files);
  });
  document.addEventListener("click", event => {
    const trigger = event.target.closest("[data-open-trade]");
    if (trigger) openTradeDialog();
    const setupFilter = event.target.closest("[data-setup-filter]");
    if (setupFilter) {
      $("#trade-search").value = "";
      $("#result-filter").value = "all";
      $("#setup-filter").value = setupFilter.dataset.setupFilter;
      setView("trades");
      updateTrades();
      return;
    }
    const action = event.target.closest("[data-action]");
    if (!action) return;
    if (action.dataset.action === "delete") deleteTrade(action.dataset.id);
    if (action.dataset.action === "review") {
      const trade = state.trades.find(item => item.id === action.dataset.id);
      if (trade && hooks.review) hooks.review(trade);
    }
    if (action.dataset.action === "edit") {
      const trade = state.trades.find(item => item.id === action.dataset.id);
      if (trade) openTradeDialog(trade);
    }
  });
  // Called after the active account changes: load that account's trades and redraw everything.
  function reloadTrades() {
    state.trades = loadTrades();
    state.importRows = []; state.csvRows = []; state.csvHeaders = []; state.csvMapping = {};
    render();
    document.dispatchEvent(new CustomEvent("mosaic-account"));
  }

  function clearTrades() {
    state.trades = [];
    const saved = persist();
    render();
    return saved;
  }

  function mergeBridgeTrades(trades) {
    if (!Array.isArray(trades) || !trades.length) return { accepted: 0, duplicates: 0 };
    const { accepted, duplicates } = deduplicateImportedTrades(trades);
    if (accepted.length) {
      state.trades.push(...accepted);
      persist();
      render();
    }
    showToast(`${accepted.length} new ${accepted.length === 1 ? "trade" : "trades"} synced${duplicates ? ` · ${duplicates} duplicate${duplicates === 1 ? "" : "s"} skipped` : ""}.`);
    return { accepted: accepted.length, duplicates };
  }

  viewHooks.quant = updateQuant;
  window.MosaicApp = { state, hooks, viewHooks, pnl, money, escapeHtml, shortDate, $, $$, persist, render, setView, reloadTrades, showToast, tableMarkup, downloadCsv, clearTrades, mergeBridgeTrades, isValidTrade };
  render();
})();
