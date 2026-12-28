/* Mosaic tools — trading accounts (separate journals) and the clear-journal flow. */
(function () {
  "use strict";
  const app = window.MosaicApp;
  const reg = window.MosaicAccounts;
  if (!app || !reg) return;
  const { $, escapeHtml } = app;

  /* ---------- accounts ---------- */
  const select = $("#account-select");
  const dialog = $("#account-dialog");

  function fillSelect() {
    const activeId = reg.activeId();
    select.innerHTML = reg.list().map(a => `<option value="${escapeHtml(a.id)}"${a.id === activeId ? " selected" : ""}>${escapeHtml(a.name)}</option>`).join("");
    $("#profile-name").textContent = reg.active().name;
  }

  function afterSwitch(message) {
    app.reloadTrades();
    fillSelect();
    if (dialog.open) renderManage();
    if (message) app.showToast(message);
  }

  select.addEventListener("change", () => {
    try { reg.setActive(select.value); afterSwitch(`Switched to ${reg.active().name}.`); }
    catch (error) { fillSelect(); app.showToast(error.message); }
  });

  function renderManage() {
    const activeId = reg.activeId();
    const accounts = reg.list();
    $("#account-list").innerHTML = accounts.map(a => {
      const count = reg.tradeCount(a.id);
      return `<li class="${a.id === activeId ? "current" : ""}"><span><strong>${escapeHtml(a.name)}</strong><br><small>${count} ${count === 1 ? "trade" : "trades"}${a.accountSize ? ` · $${Number(a.accountSize).toLocaleString()}` : ""}</small></span>
        ${a.id === activeId ? '<small>Current</small>' : `<button type="button" class="button button-quiet" data-switch="${escapeHtml(a.id)}">Switch</button>`}</li>`;
    }).join("");
    const active = reg.active();
    $("#account-name").value = active.name;
    $("#account-size").value = active.accountSize ?? "";
    $("#account-delete").disabled = accounts.length < 2;
    $("#account-delete").title = accounts.length < 2 ? "You need at least one account" : "";
    $("#account-error").textContent = "";
    $("#account-delete-box").classList.add("hidden");
    $("#account-delete-confirm").value = ""; $("#account-delete-go").disabled = true;
  }

  $("#account-manage").addEventListener("click", () => { renderManage(); dialog.showModal(); });
  $("#account-list").addEventListener("click", event => {
    const button = event.target.closest("[data-switch]");
    if (!button) return;
    try { reg.setActive(button.dataset.switch); afterSwitch(`Switched to ${reg.active().name}.`); }
    catch (error) { $("#account-error").textContent = error.message; }
  });

  $("#account-save").addEventListener("click", () => {
    try {
      reg.update(reg.activeId(), { name: $("#account-name").value, accountSize: $("#account-size").value });
      fillSelect(); renderManage();
      document.dispatchEvent(new CustomEvent("mosaic-settings"));
      if (app.state.view === "playbook") app.viewHooks.playbook();
      app.showToast("Account saved.");
    } catch (error) { $("#account-error").textContent = error.message; }
  });

  function createAccount() {
    const input = $("#account-new-name");
    try {
      const account = reg.create(input.value);
      input.value = "";
      dialog.close();
      afterSwitch(`Created ${account.name}. Import its trades with the Import button.`);
      app.setView("overview");
    } catch (error) { $("#account-error").textContent = error.message; }
  }
  $("#account-create").addEventListener("click", createAccount);
  $("#account-new-name").addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); createAccount(); } });

  $("#account-delete").addEventListener("click", () => {
    const active = reg.active();
    const count = reg.tradeCount(active.id);
    $("#account-delete-name").textContent = active.name;
    $("#account-delete-count").textContent = String(count);
    $("#account-delete-box").classList.remove("hidden");
    $("#account-delete-confirm").focus();
  });
  $("#account-delete-confirm").addEventListener("input", event => {
    $("#account-delete-go").disabled = event.target.value.trim().toLowerCase() !== reg.active().name.toLowerCase();
  });
  $("#account-delete-go").addEventListener("click", () => {
    const name = reg.active().name;
    if ($("#account-delete-confirm").value.trim().toLowerCase() !== name.toLowerCase()) return;
    try {
      reg.remove(reg.activeId());
      dialog.close();
      afterSwitch(`Deleted ${name}. Now showing ${reg.active().name}.`);
      app.setView("overview");
    } catch (error) { $("#account-error").textContent = error.message; }
  });

  fillSelect();

  /* ---------- clear journal (applies to the current account) ---------- */
  const clearDialog = $("#clear-dialog");
  const confirmInput = $("#clear-confirm");

  function describe() {
    const trades = app.state.trades.length;
    const ins = window.MosaicInsights;
    const priced = ins ? Object.keys(ins.candleCache).length : 0;
    const checks = app.state.trades.filter(t => t.rules && Object.keys(t.rules).length).length;
    const name = reg.active().name;
    $("#clear-title").textContent = `Clear “${name}”?`;
    $("#clear-intro").textContent = `This permanently removes the following from ${reg.list().length > 1 ? "this account. Your other accounts are not touched" : "this device so you can import a different trading account"}:`;
    $("#clear-summary").innerHTML = `<li><strong>${trades}</strong> logged or imported ${trades === 1 ? "trade" : "trades"} (including planned risk and notes)</li>
      <li><strong>${checks}</strong> ${checks === 1 ? "trade" : "trades"} with recorded rule checks</li>
      <li>Imported CSV rows. The app keeps only the parsed trades, not the original files.</li>`;
    $("#clear-cache-label").textContent = `Also clear downloaded market data, imported price CSVs and cached news (shared by all accounts · ${priced} ${priced === 1 ? "symbol" : "symbols"} cached)`;
    $("#clear-backup").checked = trades > 0;
    $("#clear-backup").disabled = trades === 0;
    $("#clear-playbook").checked = false;
    $("#clear-cache").checked = false;
    confirmInput.value = "";
    $("#clear-go").disabled = true;
  }

  $("#clear-journal-button").addEventListener("click", () => { describe(); clearDialog.showModal(); confirmInput.focus(); });
  confirmInput.addEventListener("input", () => { $("#clear-go").disabled = confirmInput.value.trim().toUpperCase() !== "CLEAR"; });
  $("#clear-go").addEventListener("click", () => {
    if (confirmInput.value.trim().toUpperCase() !== "CLEAR") return;
    const name = reg.active().name;
    if ($("#clear-backup").checked && app.state.trades.length) app.downloadCsv();
    const ok = app.clearTrades();
    if ($("#clear-cache").checked && window.MosaicInsights) window.MosaicInsights.resetCaches();
    if ($("#clear-playbook").checked && window.MosaicPlaybook) window.MosaicPlaybook.reset(true);
    clearDialog.close();
    app.setView("overview");
    app.showToast(ok ? `${name} cleared. Import its next set of trades whenever you're ready.` : "Cleared, but the browser could not save the change.");
  });
})();
