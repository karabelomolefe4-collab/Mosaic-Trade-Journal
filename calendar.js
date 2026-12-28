/* Mosaic calendar — daily P&L heatmap. Builder is pure (tested in Node); UI attaches when running in the app. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.MosaicCalendar = api; if (typeof document !== "undefined") api.initUi(); }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const pad = n => String(n).padStart(2, "0");
  const key = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

  /* records: [{ date: "YYYY-MM-DD", pnl }]. month is 0-based. Weeks start on Monday. */
  function buildMonth(records, year, month) {
    const byDay = new Map();
    records.forEach(r => {
      const day = byDay.get(r.date) || { pnl: 0, count: 0, wins: 0 };
      day.pnl += r.pnl; day.count++; if (r.pnl > 0) day.wins++;
      byDay.set(r.date, day);
    });
    const first = new Date(Date.UTC(year, month, 1));
    const lead = (first.getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const date = key(year, month, d);
      const data = byDay.get(date);
      cells.push({ date, day: d, pnl: data ? data.pnl : 0, count: data ? data.count : 0, wins: data ? data.wins : 0 });
    }
    while (cells.length % 7) cells.push(null);
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) {
      const days = cells.slice(i, i + 7);
      weeks.push({ days, pnl: days.reduce((t, c) => t + (c ? c.pnl : 0), 0), count: days.reduce((t, c) => t + (c ? c.count : 0), 0) });
    }
    const active = cells.filter(c => c && c.count);
    const winDays = active.filter(c => c.pnl > 0).length, lossDays = active.filter(c => c.pnl < 0).length;
    const best = active.length ? active.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null;
    const worst = active.length ? active.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null;
    return {
      year, month, weeks,
      maxAbs: Math.max(0, ...active.map(c => Math.abs(c.pnl))),
      summary: { pnl: active.reduce((t, c) => t + c.pnl, 0), trades: active.reduce((t, c) => t + c.count, 0), tradingDays: active.length, winDays, lossDays, best, worst }
    };
  }

  function latestMonth(records) {
    if (!records.length) { const now = new Date(); return { year: now.getFullYear(), month: now.getMonth() }; }
    const last = records.map(r => r.date).sort().pop();
    return { year: Number(last.slice(0, 4)), month: Number(last.slice(5, 7)) - 1 };
  }

  function initUi() {
    const app = window.MosaicApp;
    if (!app) return;
    const { $, escapeHtml, money, pnl } = app;
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    let cursor = null, selected = null;

    const records = () => app.state.trades.map(t => ({ date: t.date, pnl: pnl(t), id: t.id }));
    const signed = v => `${v > 0 ? "+" : ""}${money(v)}`;
    const tone = v => (v > 0 ? "positive" : v < 0 ? "negative" : "");
    const compact = v => {
      const abs = Math.abs(v);
      const text = abs >= 10000 ? `${(abs / 1000).toFixed(1)}k` : abs >= 1000 ? abs.toLocaleString(undefined, { maximumFractionDigits: 0 }) : abs.toFixed(abs % 1 ? 2 : 0);
      return `${v < 0 ? "-" : v > 0 ? "+" : ""}$${text}`;
    };

    function card(label, icon, value, foot, cls = "") {
      return `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon amber">${icon}</span></div><div class="stat-value ${cls}">${value}</div><div class="stat-foot">${foot}</div></article>`;
    }

    function render() {
      const all = records();
      if (!cursor) cursor = latestMonth(all);
      const m = buildMonth(all, cursor.year, cursor.month);
      $("#cal-month-label").textContent = `${MONTHS[m.month]} ${m.year}`;
      const s = m.summary;
      $("#cal-stats").innerHTML = [
        card("Month P&L", "$", s.trades ? signed(s.pnl) : "$0.00", `${s.trades} ${s.trades === 1 ? "trade" : "trades"}`, tone(s.pnl)),
        card("Trading days", "▦", String(s.tradingDays), s.tradingDays ? `${Math.round(s.winDays / s.tradingDays * 100)}% were green` : "No trades this month"),
        card("Green vs red days", "◐", `${s.winDays} / ${s.lossDays}`, "Profitable days / losing days"),
        card("Best / worst day", "↕", s.best ? `${compact(s.best.pnl)} / ${compact(s.worst.pnl)}` : "—", s.best ? `${s.best.date.slice(8)} ${MONTHS[m.month].slice(0, 3)} / ${s.worst.date.slice(8)} ${MONTHS[m.month].slice(0, 3)}` : "")
      ].join("");

      const head = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Week"].map(d => `<div class="cal-head">${d}</div>`).join("");
      const todayKey = new Date().toISOString().slice(0, 10);
      const body = m.weeks.map((week, index) => {
        const days = week.days.map(c => {
          if (!c) return '<div class="cal-day empty"></div>';
          const classes = ["cal-day"];
          let style = "";
          if (c.count) {
            classes.push(c.pnl > 0 ? "win" : c.pnl < 0 ? "loss" : "flat");
            style = ` style="--i:${m.maxAbs ? (Math.abs(c.pnl) / m.maxAbs).toFixed(3) : 0}"`;
          }
          if (c.date === todayKey) classes.push("today");
          if (c.date === selected) classes.push("selected");
          const inner = `<span class="cal-num">${c.day}</span>${c.count ? `<strong class="cal-pnl">${compact(c.pnl)}</strong><span class="cal-count">${c.count} ${c.count === 1 ? "trade" : "trades"}</span>` : ""}`;
          return c.count
            ? `<button type="button" class="${classes.join(" ")}"${style} data-cal-date="${c.date}" aria-label="${c.date}: ${signed(c.pnl)}, ${c.count} trades">${inner}</button>`
            : `<div class="${classes.join(" ")}">${inner}</div>`;
        }).join("");
        const weekCell = `<div class="cal-week ${tone(week.pnl)}"><span>W${index + 1}</span>${week.count ? `<strong>${compact(week.pnl)}</strong><small>${week.count} ${week.count === 1 ? "trade" : "trades"}</small>` : ""}</div>`;
        return days + weekCell;
      }).join("");
      $("#cal-grid").innerHTML = head + body;
      renderDetail();
    }

    function renderDetail() {
      const panel = $("#cal-detail");
      if (!selected) { panel.classList.add("hidden"); return; }
      const trades = app.state.trades.filter(t => t.date === selected);
      if (!trades.length) { panel.classList.add("hidden"); return; }
      const total = trades.reduce((t, trade) => t + pnl(trade), 0);
      const wins = trades.filter(t => pnl(t) > 0).length;
      panel.classList.remove("hidden");
      panel.innerHTML = `<div class="panel-heading"><div><h2>${escapeHtml(selected)}</h2><p>${trades.length} ${trades.length === 1 ? "trade" : "trades"} · ${wins} won · ${trades.length - wins} not</p></div><strong class="cal-detail-total ${tone(total)}">${signed(total)}</strong></div>
        <div class="table-wrap">${app.tableMarkup(trades, false)}</div>`;
    }

    function shift(delta) {
      const d = new Date(Date.UTC(cursor.year, cursor.month + delta, 1));
      cursor = { year: d.getUTCFullYear(), month: d.getUTCMonth() };
      selected = null;
      render();
    }

    $("#cal-prev").addEventListener("click", () => shift(-1));
    $("#cal-next").addEventListener("click", () => shift(1));
    $("#cal-today").addEventListener("click", () => { const n = new Date(); cursor = { year: n.getFullYear(), month: n.getMonth() }; selected = null; render(); });
    $("#cal-grid").addEventListener("click", event => {
      const cell = event.target.closest("[data-cal-date]");
      if (!cell) return;
      selected = selected === cell.dataset.calDate ? null : cell.dataset.calDate;
      render();
    });
    document.addEventListener("mosaic-account", () => { cursor = null; selected = null; });
    app.viewHooks.calendar = () => { cursor = cursor || latestMonth(records()); render(); };
  }

  return { buildMonth, latestMonth, initUi };
});
