/* Mosaic playbook — strategy notes, pre-trade rules and discipline analytics.
 * adherenceReport() is pure (tested in Node); the UI attaches when running in the app. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.MosaicPlaybook = api; if (typeof document !== "undefined") api.initUi(); }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const KEY = "mosaic.playbook.v1";
  const DEFAULT_SETTINGS = { accountSize: null, maxRiskPct: 2, smaFast: 20, smaSlow: 50, atrPeriod: 14 };

  const mean = values => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  function summarise(pnls) {
    return { n: pnls.length, expectancy: mean(pnls), winRate: pnls.length ? pnls.filter(v => v > 0).length / pnls.length : 0, net: pnls.reduce((a, b) => a + b, 0) };
  }

  /* records: [{ pnl, rules: { [ruleId]: true|false } }]. Trades with no recorded check are ignored. */
  function adherenceReport(records, rules) {
    const ruleIds = new Set(rules.map(r => r.id));
    const checked = records.map(r => {
      const entries = Object.entries(r.rules || {}).filter(([id, v]) => ruleIds.has(id) && typeof v === "boolean");
      return { pnl: r.pnl, entries };
    }).filter(r => r.entries.length);
    const allFollowed = checked.filter(r => r.entries.every(([, v]) => v));
    const anyBroken = checked.filter(r => r.entries.some(([, v]) => !v));
    const perRule = rules.map(rule => {
      const followed = [], broken = [];
      checked.forEach(r => r.entries.forEach(([id, v]) => { if (id === rule.id) (v ? followed : broken).push(r.pnl); }));
      return { id: rule.id, text: rule.text, active: rule.active, followed: summarise(followed), broken: summarise(broken) };
    }).filter(r => r.followed.n + r.broken.n > 0);
    const followedStats = summarise(allFollowed.map(r => r.pnl)), brokenStats = summarise(anyBroken.map(r => r.pnl));
    return {
      checkedCount: checked.length, followedStats, brokenStats,
      complianceRate: checked.length ? allFollowed.length / checked.length : null,
      expectancyGap: followedStats.n && brokenStats.n ? followedStats.expectancy - brokenStats.expectancy : null,
      perRule
    };
  }

  function initUi() {
    const app = window.MosaicApp;
    if (!app) return;
    const { $, $$, escapeHtml, money, pnl } = app;

    function load() {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (error) { console.error("Could not read the playbook.", error); }
      if (saved && typeof saved === "object") {
        return {
          strategy: typeof saved.strategy === "string" ? saved.strategy : "",
          notes: Array.isArray(saved.notes) ? saved.notes.filter(n => n && typeof n.text === "string") : [],
          rules: Array.isArray(saved.rules) ? saved.rules.filter(r => r && typeof r.id === "string" && typeof r.text === "string") : [],
          settings: Object.assign({}, DEFAULT_SETTINGS, saved.settings || {})
        };
      }
      return {
        strategy: "", notes: [], settings: { ...DEFAULT_SETTINGS },
        rules: [
          { id: crypto.randomUUID(), text: "Price is on the right side of my SMA for the trade direction", active: true },
          { id: crypto.randomUUID(), text: "Stop-loss and dollar risk are decided before I enter", active: true },
          { id: crypto.randomUUID(), text: "No high-impact news in the next 30 minutes", active: true }
        ]
      };
    }

    const accounts = window.MosaicAccounts;
    const store = load();
    // Account size now belongs to each account. Carry over a value saved by version 1.3.
    if (accounts && store.settings.accountSize > 0) {
      const main = accounts.list().find(a => a.id === "main");
      if (main && main.accountSize === null) { try { accounts.update("main", { accountSize: store.settings.accountSize }); } catch (error) { /* ignore */ } }
      store.settings.accountSize = null;
      try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (error) { /* ignore */ }
    }
    function save() {
      try { localStorage.setItem(KEY, JSON.stringify(store)); return true; }
      catch (error) { console.error("Could not save the playbook.", error); app.showToast("Could not save the playbook."); return false; }
    }
    const api = window.MosaicPlaybook;
    api.store = store;
    api.save = save;
    api.reset = full => {
      if (full) { store.strategy = ""; store.notes = []; store.rules = []; store.settings = { ...DEFAULT_SETTINGS }; }
      save();
      if (app.state.view === "playbook") app.viewHooks.playbook();
    };
    const activeRules = () => store.rules.filter(r => r.active);

    /* ----- trade form checklist ----- */
    let editingRules = {};
    app.hooks.tradeOpen = trade => {
      editingRules = Object.assign({}, trade && trade.rules ? trade.rules : {});
      const box = $("#rules-checklist");
      const rules = activeRules();
      box.classList.toggle("hidden", !rules.length);
      $("#rules-checklist-list").innerHTML = rules.map(rule => {
        const value = editingRules[rule.id] === true ? "yes" : editingRules[rule.id] === false ? "no" : "";
        return `<label class="rule-check"><span>${escapeHtml(rule.text)}</span><select data-rule-id="${escapeHtml(rule.id)}" aria-label="Did you follow: ${escapeHtml(rule.text)}">
          <option value=""${value === "" ? " selected" : ""}>—</option><option value="yes"${value === "yes" ? " selected" : ""}>Followed</option><option value="no"${value === "no" ? " selected" : ""}>Broken</option></select></label>`;
      }).join("");
    };
    app.hooks.tradeCollect = () => {
      const result = Object.assign({}, editingRules);
      $$("#rules-checklist-list select").forEach(select => {
        if (select.value === "yes") result[select.dataset.ruleId] = true;
        else if (select.value === "no") result[select.dataset.ruleId] = false;
        else delete result[select.dataset.ruleId];
      });
      return { rules: Object.keys(result).length ? result : undefined };
    };

    /* ----- view ----- */
    const signed = v => `${v > 0 ? "+" : ""}${money(v)}`;
    const tone = v => (v > 0 ? "positive" : v < 0 ? "negative" : "");

    function renderRules() {
      $("#pb-rules").innerHTML = store.rules.length ? store.rules.map(rule => `<div class="pb-rule${rule.active ? "" : " off"}" data-rule="${escapeHtml(rule.id)}">
        <input type="checkbox" data-rule-active ${rule.active ? "checked" : ""} aria-label="Rule is active">
        <input type="text" class="pb-rule-text" data-rule-text maxlength="140" value="${escapeHtml(rule.text)}" aria-label="Rule text">
        <button type="button" class="row-action" data-rule-delete>Delete</button></div>`).join("") : '<p class="pb-empty">No rules yet. Add the checks you want to pass before every trade.</p>';
    }

    function renderNotes() {
      $("#pb-notes").innerHTML = store.notes.length ? store.notes.slice().reverse().map(note => `<article class="pb-note" data-note="${escapeHtml(note.id)}">
        <div><small>${escapeHtml(note.date)}</small><p>${escapeHtml(note.text)}</p></div><button type="button" class="row-action" data-note-delete>Delete</button></article>`).join("") : '<p class="pb-empty">Capture how you felt, what you noticed, or a lesson to remember.</p>';
    }

    function renderAdherence() {
      const records = app.state.trades.map(t => ({ pnl: pnl(t), rules: t.rules }));
      const report = adherenceReport(records, store.rules);
      const gap = report.expectancyGap;
      $("#pb-adherence-stats").innerHTML = [
        ["Trades checked", "✓", String(report.checkedCount), "Trades where you recorded rule checks"],
        ["Full compliance", "◎", report.complianceRate === null ? "—" : `${Math.round(report.complianceRate * 100)}%`, "Trades with every checked rule followed"],
        ["Followed all rules", "↑", report.followedStats.n ? signed(report.followedStats.expectancy) : "—", report.followedStats.n ? `Expectancy · ${report.followedStats.n} trades · ${Math.round(report.followedStats.winRate * 100)}% won` : "Expectancy per trade", tone(report.followedStats.expectancy)],
        ["Broke a rule", "↓", report.brokenStats.n ? signed(report.brokenStats.expectancy) : "—", report.brokenStats.n ? `Expectancy · ${report.brokenStats.n} trades · ${Math.round(report.brokenStats.winRate * 100)}% won` : "Expectancy per trade", tone(report.brokenStats.expectancy)]
      ].map(([label, icon, value, foot, cls = ""]) => `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon amber">${icon}</span></div><div class="stat-value ${cls}">${value}</div><div class="stat-foot">${foot}</div></article>`).join("");
      let verdict = "Mark each rule as Followed or Broken when you log a trade, and this section will show what discipline is worth.";
      if (gap !== null) {
        const small = Math.min(report.followedStats.n, report.brokenStats.n) < 10;
        verdict = gap > 0
          ? `Trades where you followed your rules earned ${money(gap)} more per trade than trades where you broke one.`
          : `Trades where you broke a rule earned ${money(-gap)} more per trade than disciplined ones. Either those rules aren't helping your edge, or the sample is too small to say.`;
        if (small) verdict += " With fewer than 10 trades in a group, treat this as a hint, not a conclusion.";
      }
      $("#pb-verdict").textContent = verdict;
      $("#pb-adherence-table").innerHTML = report.perRule.length ? `<table class="trade-table quant-table" aria-label="Per-rule results"><thead><tr><th>RULE</th><th>FOLLOWED</th><th>BROKEN</th><th>AVG P&amp;L FOLLOWED</th><th>AVG P&amp;L BROKEN</th></tr></thead><tbody>${report.perRule.map(r => `<tr><td>${escapeHtml(r.text)}${r.active ? "" : ' <small>(paused)</small>'}</td><td>${r.followed.n}</td><td>${r.broken.n}</td>
        <td class="pnl-cell ${tone(r.followed.expectancy)}">${r.followed.n ? signed(r.followed.expectancy) : "—"}</td><td class="pnl-cell ${tone(r.broken.expectancy)}">${r.broken.n ? signed(r.broken.expectancy) : "—"}</td></tr>`).join("")}</tbody></table>` : "";
    }

    function renderSettings() {
      const s = store.settings;
      $("#set-account").value = accounts ? (accounts.active().accountSize ?? "") : (s.accountSize ?? "");
      $("#set-maxrisk").value = s.maxRiskPct ?? "";
      $("#set-sma-fast").value = s.smaFast; $("#set-sma-slow").value = s.smaSlow; $("#set-atr").value = s.atrPeriod;
    }

    function renderAll() {
      if ($("#pb-strategy") !== document.activeElement) $("#pb-strategy").value = store.strategy;
      renderRules(); renderNotes(); renderAdherence(); renderSettings();
    }

    let timer = null;
    $("#pb-strategy").addEventListener("input", event => {
      store.strategy = event.target.value.slice(0, 8000);
      $("#pb-strategy-status").textContent = "Saving…";
      clearTimeout(timer);
      timer = setTimeout(() => { if (save()) $("#pb-strategy-status").textContent = "Saved"; }, 500);
    });

    function addRule() {
      const input = $("#pb-rule-input");
      const text = input.value.trim();
      if (!text) return;
      store.rules.push({ id: crypto.randomUUID(), text: text.slice(0, 140), active: true });
      input.value = "";
      save(); renderRules(); renderAdherence();
    }
    $("#pb-rule-add").addEventListener("click", addRule);
    $("#pb-rule-input").addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); addRule(); } });
    $("#pb-rules").addEventListener("change", event => {
      const row = event.target.closest("[data-rule]"); if (!row) return;
      const rule = store.rules.find(r => r.id === row.dataset.rule); if (!rule) return;
      if (event.target.matches("[data-rule-active]")) rule.active = event.target.checked;
      if (event.target.matches("[data-rule-text]")) rule.text = event.target.value.trim().slice(0, 140) || rule.text;
      save(); renderAll();
    });
    $("#pb-rules").addEventListener("click", event => {
      const button = event.target.closest("[data-rule-delete]"); if (!button) return;
      const row = button.closest("[data-rule]");
      const rule = store.rules.find(r => r.id === row.dataset.rule); if (!rule) return;
      if (!window.confirm(`Delete this rule?\n\n${rule.text}\n\nPast trades keep their notes, but this rule drops out of the discipline report.`)) return;
      store.rules = store.rules.filter(r => r.id !== rule.id);
      save(); renderAll();
    });

    function addNote() {
      const input = $("#pb-note-input");
      const text = input.value.trim();
      if (!text) return;
      store.notes.push({ id: crypto.randomUUID(), date: new Date().toISOString().slice(0, 10), text: text.slice(0, 1000) });
      input.value = "";
      save(); renderNotes();
    }
    $("#pb-note-add").addEventListener("click", addNote);
    $("#pb-notes").addEventListener("click", event => {
      const button = event.target.closest("[data-note-delete]"); if (!button) return;
      store.notes = store.notes.filter(n => n.id !== button.closest("[data-note]").dataset.note);
      save(); renderNotes();
    });

    function readSettings() {
      const int = (id, min, max, fallback) => { const v = parseInt($(id).value, 10); return Number.isFinite(v) && v >= min && v <= max ? v : fallback; };
      const account = parseFloat($("#set-account").value);
      const maxRisk = parseFloat($("#set-maxrisk").value);
      const s = store.settings;
      const size = Number.isFinite(account) && account > 0 ? account : null;
      if (accounts) { try { accounts.update(accounts.activeId(), { accountSize: size }); } catch (error) { app.showToast(error.message); } } else s.accountSize = size;
      s.maxRiskPct = Number.isFinite(maxRisk) && maxRisk > 0 && maxRisk <= 100 ? maxRisk : DEFAULT_SETTINGS.maxRiskPct;
      s.smaFast = int("#set-sma-fast", 2, 400, s.smaFast);
      s.smaSlow = int("#set-sma-slow", 2, 400, s.smaSlow);
      s.atrPeriod = int("#set-atr", 2, 100, s.atrPeriod);
      save(); renderSettings();
      document.dispatchEvent(new CustomEvent("mosaic-settings"));
    }
    ["#set-account", "#set-maxrisk", "#set-sma-fast", "#set-sma-slow", "#set-atr"].forEach(id => $(id).addEventListener("change", readSettings));

    app.viewHooks.playbook = renderAll;
  }

  // Shared handle so other modules can read rules and settings.
  const handle = { adherenceReport, initUi, store: null, save: () => false };
  handle.rules = () => (handle.store ? handle.store.rules.slice() : []);
  handle.settings = () => {
    const s = handle.store ? Object.assign({}, handle.store.settings) : Object.assign({}, DEFAULT_SETTINGS);
    if (typeof window !== "undefined" && window.MosaicAccounts) s.accountSize = window.MosaicAccounts.active().accountSize;
    return s;
  };
  return handle;
});
