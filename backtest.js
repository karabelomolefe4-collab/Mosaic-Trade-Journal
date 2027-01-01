/* Mosaic backtester — pure functions for deterministic historical strategy tests.
 * Candles: [date, open, high, low, close, volume]. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.MosaicBacktest = api; if (typeof document !== "undefined") api.initUi(); }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const D = 0, O = 1, H = 2, L = 3, C = 4, V = 5;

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

  function parseCsv(text) {
    const lines = String(text).split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) throw new Error("The historical CSV has no price rows.");
    const delimiter = [",", ";", "\t"].map(d => [d, lines[0].split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const headers = lines[0].split(delimiter).map(h => h.trim().replace(/^"|"$/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ""));
    const col = (...names) => headers.findIndex(h => names.includes(h));
    const date = col("date", "time", "datetime", "timestamp");
    const open = col("open"), high = col("high"), low = col("low"), close = col("close");
    const volume = col("volume", "vol", "tickvolume", "tickvol");
    if (date < 0 || open < 0 || high < 0 || low < 0 || close < 0) throw new Error("CSV needs Date, Open, High, Low and Close columns.");
    const rows = [];
    lines.slice(1).forEach(line => {
      const cells = line.split(delimiter).map(v => v.trim().replace(/^"|"$/g, ""));
      const dateText = cells[date];
      let normalized = "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateText)) normalized = dateText;
      else {
        const match = dateText.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
        if (match) normalized = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
        else {
          const parsed = new Date(dateText);
          if (!Number.isNaN(parsed.getTime())) normalized = parsed.toISOString().slice(0, 10);
        }
      }
      const o = Number(cells[open]), h = Number(cells[high]), l = Number(cells[low]), c = Number(cells[close]);
      const v = volume >= 0 ? Number(cells[volume]) || 0 : 0;
      if (normalized && [o, h, l, c].every(Number.isFinite)) rows.push([normalized, o, h, l, c, v]);
    });
    return rows.sort((a, b) => a[D].localeCompare(b[D]));
  }

  function runBacktest(candles, options = {}) {
    if (!Array.isArray(candles) || candles.length < 3) throw new Error("Add at least 3 historical candles.");
    const strategy = options.strategy || "sma-cross";
    const fast = Math.max(2, Number(options.fast) || 20);
    const slow = Math.max(fast + 1, Number(options.slow) || 50);
    const initialCash = Math.max(1, Number(options.initialCash) || 10000);
    const commission = Math.max(0, Number(options.commission) || 0) / 100;
    const slippage = Math.max(0, Number(options.slippage) || 0) / 100;
    const riskPercent = Math.max(0.1, Math.min(100, Number(options.riskPercent) || 1)) / 100;
    const qtyMode = options.qtyMode || "fixed";
    const fixedQty = Math.max(0.000001, Number(options.fixedQty) || 1);
    const stopPct = Math.max(0, Number(options.stopPct) || 0) / 100;
    const targetPct = Math.max(0, Number(options.targetPct) || 0) / 100;

    const closes = candles.map(c => c[C]);
    const fastSeries = sma(closes, fast);
    const slowSeries = sma(closes, slow);
    let cash = initialCash, position = null, equity = [initialCash], peak = initialCash, maxDrawdown = 0;
    const trades = [];

    for (let i = slow; i < candles.length; i++) {
      const c = candles[i];
      const previousFast = fastSeries[i - 1], previousSlow = slowSeries[i - 1];
      const currentFast = fastSeries[i], currentSlow = slowSeries[i];
      if (!Number.isFinite(previousFast) || !Number.isFinite(previousSlow) || !Number.isFinite(currentFast) || !Number.isFinite(currentSlow)) continue;

      const crossUp = previousFast <= previousSlow && currentFast > currentSlow;
      const crossDown = previousFast >= previousSlow && currentFast < currentSlow;
      const breakoutUp = i > 0 && c[C] > Math.max(...candles.slice(Math.max(0, i - 20), i).map(row => row[H]));

      if (position) {
        const stopped = stopPct > 0 && c[L] <= position.stop;
        const targeted = targetPct > 0 && c[H] >= position.target;
        if (stopped || targeted || (strategy === "sma-cross" && crossDown)) {
          let exit = stopped ? position.stop : targeted ? position.target : c[C];
          if (position.side === "Short") exit = stopped ? position.stop : targeted ? position.target : c[C];
          const gross = position.side === "Long"
            ? (exit - position.entry) * position.qty
            : (position.entry - exit) * position.qty;
          const fees = (position.entry * position.qty * commission) + (exit * position.qty * commission);
          const pnl = gross - fees;
          cash += pnl;
          trades.push({ date: c[D], exitDate: c[D], symbol: options.symbol || "BACKTEST", side: position.side, entry: position.entry, exit, quantity: position.qty, fees, pnl, setup: strategy });
          position = null;
        }
      } else if (strategy === "sma-cross" ? crossUp : breakoutUp) {
        const entryRaw = strategy === "sma-cross" ? c[C] : c[C];
        const entry = entryRaw * (1 + slippage);
        let qty = qtyMode === "risk" ? Math.max(0.000001, (cash * riskPercent) / Math.max(entry * 0.01, 0.000001)) : fixedQty;
        const cost = entry * qty;
        if (cost > cash * 0.98) qty = Math.max(0.000001, (cash * 0.98) / entry);
        position = { side: "Long", entry, qty, entryDate: c[D], stop: stopPct ? entry * (1 - stopPct) : 0, target: targetPct ? entry * (1 + targetPct) : Infinity };
      }
      const mark = position ? (position.side === "Long" ? c[C] * position.qty - position.entry * position.qty : position.entry * position.qty - c[C] * position.qty) : 0;
      const currentEquity = cash + mark;
      equity.push(currentEquity);
      peak = Math.max(peak, currentEquity);
      maxDrawdown = Math.max(maxDrawdown, peak - currentEquity);
    }

    if (position) {
      const c = candles[candles.length - 1];
      const exit = c[C] * (1 - slippage);
      const gross = (exit - position.entry) * position.qty;
      const fees = (position.entry * position.qty * commission) + (exit * position.qty * commission);
      const pnl = gross - fees;
      cash += pnl;
      trades.push({ date: position.entryDate || candles[slow][D], exitDate: c[D], symbol: options.symbol || "BACKTEST", side: "Long", entry: position.entry, exit, quantity: position.qty, fees, pnl, setup: strategy });
    }

    const wins = trades.filter(t => t.pnl > 0);
    const losses = trades.filter(t => t.pnl < 0);
    const grossWins = wins.reduce((sum, t) => sum + t.pnl, 0);
    const grossLosses = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
    const net = cash - initialCash;
    return {
      initialCash, finalCash: cash, net, returnPct: net / initialCash,
      trades, wins: wins.length, losses: losses.length, winRate: trades.length ? wins.length / trades.length : 0,
      profitFactor: grossLosses ? grossWins / grossLosses : (grossWins ? Infinity : null),
      maxDrawdown, equity, expectancy: trades.length ? net / trades.length : 0,
      settings: { strategy, fast, slow, commission, slippage, riskPercent, stopPct, targetPct }
    };
  }

  function initUi() {
    const app = window.MosaicApp;
    if (!app) return;
    const $ = app.$;
    let candles = [];
    const money = value => app.money(value);
    const draw = result => {
      const svg = $("#bt-chart");
      svg.innerHTML = "";
      const ns = "http://www.w3.org/2000/svg";
      if (!result) return;
      const values = result.equity;
      const left = 46, right = 704, top = 14, bottom = 232;
      const min = Math.min(...values, 0), max = Math.max(...values, 0);
      const range = max - min || 1;
      const x = i => left + i / Math.max(values.length - 1, 1) * (right - left);
      const y = value => bottom - (value - min) / range * (bottom - top);
      for (let i = 0; i < 4; i++) {
        const gy = top + i * (bottom - top) / 3;
        const line = document.createElementNS(ns, "line");
        line.setAttribute("x1", left); line.setAttribute("x2", right); line.setAttribute("y1", gy); line.setAttribute("y2", gy);
        line.setAttribute("stroke", "#383838"); line.setAttribute("stroke-width", "1"); svg.appendChild(line);
        const amount = max - i * range / 3;
        const label = document.createElementNS(ns, "text");
        label.setAttribute("x", 0); label.setAttribute("y", gy + 3); label.setAttribute("fill", "#8a8a8a");
        label.setAttribute("font-size", 9); label.setAttribute("font-family", "Segoe UI, Arial, sans-serif");
        label.textContent = money(amount); svg.appendChild(label);
      }
      const path = values.map((value, i) => `${i ? "L" : "M"} ${x(i)} ${y(value)}`).join(" ");
      const line = document.createElementNS(ns, "path");
      line.setAttribute("d", path); line.setAttribute("fill", "none"); line.setAttribute("stroke", "#c4a47b");
      line.setAttribute("stroke-width", "3"); line.setAttribute("stroke-linecap", "round"); line.setAttribute("stroke-linejoin", "round");
      svg.appendChild(line);
    };

    $("#bt-file").addEventListener("change", event => {
      const file = event.target.files[0];
      if (!file) return;
      file.text().then(text => {
        candles = parseCsv(text);
        $("#bt-run").disabled = candles.length < 3;
        $("#bt-status").textContent = candles.length ? `${candles.length} CANDLES` : "NO DATA";
        $("#bt-note").textContent = candles.length ? `${file.name} loaded. ${candles.length} candles are ready.` : "No valid OHLC candles found.";
      }).catch(error => {
        $("#bt-run").disabled = true;
        $("#bt-status").textContent = "ERROR";
        $("#bt-note").textContent = error.message;
      });
    });

    $("#bt-run").addEventListener("click", () => {
      if (candles.length < 3) return;
      try {
        const result = runBacktest(candles, {
          symbol: $("#bt-symbol").value.trim().toUpperCase() || "BACKTEST",
          strategy: $("#bt-strategy").value,
          fast: Number($("#bt-fast").value),
          slow: Number($("#bt-slow").value),
          initialCash: Number($("#bt-cash").value),
          fixedQty: Number($("#bt-qty").value),
          commission: Number($("#bt-commission").value),
          slippage: Number($("#bt-slippage").value),
          stopPct: Number($("#bt-stop").value),
          targetPct: Number($("#bt-target").value)
        });
        $("#bt-status").textContent = result.returnPct >= 0 ? "PROFITABLE" : "LOSS";
        $("#bt-note").textContent = `${result.trades.length} simulated trades · ${Math.round(result.winRate * 100)}% win rate · ${money(result.net)} net`;
        $("#bt-stats").innerHTML = [
          `<article class="stat-card"><div class="stat-top"><span>Final cash</span><span class="stat-icon amber">$</span></div><div class="stat-value">${money(result.finalCash)}</div><div class="stat-foot">${result.returnPct >= 0 ? "+" : ""}${(result.returnPct * 100).toFixed(2)}% return</div></article>`,
          `<article class="stat-card"><div class="stat-top"><span>Win rate</span><span class="stat-icon amber">◒</span></div><div class="stat-value">${Math.round(result.winRate * 100)}%</div><div class="stat-foot">${result.wins} wins · ${result.losses} losses</div></article>`,
          `<article class="stat-card"><div class="stat-top"><span>Profit factor</span><span class="stat-icon amber">⇄</span></div><div class="stat-value">${result.profitFactor === null ? "—" : result.profitFactor === Infinity ? "∞" : result.profitFactor.toFixed(2)}</div><div class="stat-foot">Gross wins ÷ gross losses</div></article>`,
          `<article class="stat-card"><div class="stat-top"><span>Max drawdown</span><span class="stat-icon amber">▼</span></div><div class="stat-value negative">${money(result.maxDrawdown)}</div><div class="stat-foot">Largest equity retreat</div></article>`
        ].join("");
        $("#bt-trades").innerHTML = result.trades.length
          ? `<div class="table-wrap"><table class="trade-table"><thead><tr><th>DATE</th><th>SIDE</th><th>ENTRY</th><th>EXIT</th><th>SIZE</th><th>P&amp;L</th></tr></thead><tbody>${result.trades.map(t => `<tr><td>${t.date}</td><td>${t.side}</td><td>${money(t.entry)}</td><td>${money(t.exit)}</td><td>${t.quantity}</td><td class="${t.pnl >= 0 ? "positive" : "negative"}">${t.pnl >= 0 ? "+" : ""}${money(t.pnl)}</td></tr>`).join("")}</tbody></table></div>`
          : `<div class="volume-empty">No trades were produced by this rule and historical file.</div>`;
        draw(result);
      } catch (error) {
        $("#bt-status").textContent = "ERROR";
        $("#bt-note").textContent = error.message;
      }
    });

    app.viewHooks.backtest = () => $("#bt-status").textContent = candles.length ? `${candles.length} CANDLES` : "WAITING";
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUi);
    else initUi();
  }

  return { sma, parseCsv, runBacktest, initUi };
});
