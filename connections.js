/* Mosaic account connections — local read-only bridge files for TradingView, MT4 and MT5.
 * No passwords or broker credentials are requested or stored. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MosaicConnections = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const STORAGE_KEY = "mosaic.connections.v1";

  function parseCsv(text) {
    const lines = String(text).split(/\r?\n/).filter(line => line.trim());
    if (!lines.length) return [];
    const delimiter = [",", ";", "\t"].map(d => [d, lines[0].split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    return lines.map(line => line.split(delimiter).map(cell => cell.trim().replace(/^"|"$/g, "")));
  }

  function headerMap(headers) {
    const normalized = headers.map(h => h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
    const find = names => normalized.findIndex(h => names.includes(h));
    return {
      symbol: find(["symbol", "ticker", "instrument", "market", "product"]),
      date: find(["date", "close time", "closetime", "closed at", "exit date", "timestamp"]),
      side: find(["side", "direction", "type", "action", "position"]),
      entry: find(["entry", "entry price", "open price", "openprice", "average entry"]),
      exit: find(["exit", "exit price", "close price", "closeprice", "average exit"]),
      quantity: find(["quantity", "qty", "size", "volume", "lots", "contracts"]),
      pnl: find(["realized pnl", "realized pnl usd", "realized p l", "realized p l usd", "profit", "net pnl", "pnl", "profit loss"]),
      fees: find(["fees", "commission", "commissions", "fee"]),
      setup: find(["setup", "strategy", "tag"]),
      notes: find(["notes", "comment", "memo"])
    };
  }

  function numberFrom(value) {
    const text = String(value ?? "").trim().replace(/[$€£,\s]/g, "");
    if (!text) return NaN;
    return Number(text);
  }

  function dateFrom(value) {
    const text = String(value ?? "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const match = text.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
  }

  function normalizeProviderRows(text, provider) {
    const rows = parseCsv(text);
    if (rows.length < 2) return [];
    const map = headerMap(rows[0]);
    const get = (cells, field) => map[field] >= 0 ? (cells[map[field]] || "").trim() : "";
    const accepted = [];
    rows.slice(1).forEach((cells, index) => {
      let symbol = get(cells, "symbol").toUpperCase();
      let date = dateFrom(get(cells, "date"));
      let sideText = get(cells, "side").toLowerCase();
      let entry = numberFrom(get(cells, "entry"));
      let exit = numberFrom(get(cells, "exit"));
      let quantity = numberFrom(get(cells, "quantity"));
      let pnl = numberFrom(get(cells, "pnl"));
      let fees = numberFrom(get(cells, "fees"));

      if (provider === "MT4" || provider === "MT5") {
        if (!sideText) sideText = get(cells, "side").toLowerCase();
      }
      const side = /short|sell|sell to|sto|stc|s$/i.test(sideText) ? "Short" : "Long";
      if (!Number.isFinite(entry) && provider === "MT5") entry = numberFrom(get(cells, "entry"));
      if (!symbol || !date || !Number.isFinite(entry) || !Number.isFinite(exit) || !Number.isFinite(quantity) || quantity <= 0) return;
      if (!Number.isFinite(fees)) fees = 0;
      const trade = {
        id: `bridge-${provider.toLowerCase()}-${index}-${cryptoFingerprint(symbol, date, side, entry, exit, quantity)}`,
        symbol, date, side, entry, exit, quantity, fees,
        setup: get(cells, "setup"),
        notes: get(cells, "notes"),
        importKey: `bridge:${provider}:${cryptoFingerprint(symbol, date, side, entry, exit, quantity)}`
      };
      if (Number.isFinite(pnl)) trade.pnlOverride = pnl;
      accepted.push(trade);
    });
    return accepted;
  }

  function cryptoFingerprint(...values) {
    return values.join("|").replace(/[^a-z0-9.-]+/gi, "").slice(0, 60) || "trade";
  }

  function loadConnections() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch (error) {
      console.error("Could not read account connections.", error);
      return [];
    }
  }

  function saveConnections(connections) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(connections)); return true; }
    catch (error) { console.error("Could not save account connections.", error); return false; }
  }

  function initUi() {
    const app = window.MosaicApp;
    if (!app) return;
    const { $, escapeHtml } = app;
    let connections = loadConnections();
    let pendingFile = null;
    let unsubscribe = null;

    function render() {
      const grid = $("#connections-grid");
      if (!connections.length) {
        grid.innerHTML = `<div class="panel connection-empty"><strong>No account connections yet</strong><span>Add a TradingView, MT4 or MT5 export/bridge file. Mosaic never stores broker passwords.</span></div>`;
        return;
      }
      grid.innerHTML = connections.map(connection => `<article class="panel connection-card">
        <div class="connection-card-top"><span class="connection-provider">${escapeHtml(connection.provider)}</span><span class="connection-status ${connection.lastStatus === "error" ? "error" : ""}">${connection.lastStatus === "error" ? "Needs review" : connection.lastStatus ? "Synced" : "Configured"}</span></div>
        <h2>${escapeHtml(connection.name)}</h2>
        <p class="connection-path">${escapeHtml(connection.fileName || connection.filePath || "Browser file")}</p>
        <small>Last sync: ${connection.lastSync ? escapeHtml(new Date(connection.lastSync).toLocaleString()) : "Never"} · ${connection.syncedTrades || 0} trades synced</small>
        <div class="connection-actions"><button type="button" class="button button-quiet" data-connection-sync="${escapeHtml(connection.id)}">Sync now</button><button type="button" class="row-action" data-connection-remove="${escapeHtml(connection.id)}">Remove</button></div>
      </article>`).join("");
    }

    async function syncConnection(connection) {
      let text = "";
      if (window.mosaicBridge && connection.filePath) {
        const read = await window.mosaicBridge.readFile(connection.filePath);
        if (!read.ok) { connection.lastStatus = "error"; saveConnections(connections); render(); app.showToast(read.error); return; }
        text = read.text;
      } else if (pendingFile) {
        text = await pendingFile.text();
      } else {
        app.showToast("Choose the export or bridge file again.");
        return;
      }
      const trades = normalizeProviderRows(text, connection.provider);
      const result = app.mergeBridgeTrades(trades);
      connection.lastStatus = "ok";
      connection.lastSync = new Date().toISOString();
      connection.syncedTrades = (connection.syncedTrades || 0) + result.accepted;
      saveConnections(connections);
      render();
    }

    $("#connections-add").addEventListener("click", () => $("#connection-dialog").showModal());
    $("#connection-save").addEventListener("click", async () => {
      const provider = $("#connection-provider").value;
      const name = $("#connection-name").value.trim();
      if (!name) { $("#connection-error").textContent = "Give this account a name."; return; }
      let file = $("#connection-file").files[0] || pendingFile;
      let filePath = "";
      let fileName = file ? file.name : "";
      if (window.mosaicBridge && !file) {
        const chosen = await window.mosaicBridge.chooseFile();
        if (!chosen.ok) { if (!chosen.canceled) $("#connection-error").textContent = chosen.error; return; }
        filePath = chosen.filePath;
        fileName = filePath.split(/[\\\\/]/).pop();
      }
      if (!file && !filePath) { $("#connection-error").textContent = "Choose an export or bridge file."; return; }
      pendingFile = file || null;
      const connection = { id: crypto.randomUUID(), provider, name, fileName, filePath: filePath || "", lastStatus: "", lastSync: "", syncedTrades: 0 };
      connections.push(connection);
      saveConnections(connections);
      $("#connection-dialog").close();
      render();
      await syncConnection(connection);
      if (window.mosaicBridge && filePath) {
        await window.mosaicBridge.startWatch(filePath);
        if (!unsubscribe) unsubscribe = window.mosaicBridge.onFileChanged(async payload => {
          if (!payload.filePath) return;
          const current = connections.find(c => c.filePath === payload.filePath);
          if (!current) return;
          if (payload.error) { current.lastStatus = "error"; saveConnections(connections); render(); app.showToast(payload.error); return; }
          const trades = normalizeProviderRows(payload.text, current.provider);
          const result = app.mergeBridgeTrades(trades);
          current.lastStatus = "ok"; current.lastSync = new Date().toISOString(); current.syncedTrades = (current.syncedTrades || 0) + result.accepted;
          saveConnections(connections); render();
        });
      }
    });

    $("#connection-file").addEventListener("change", event => { pendingFile = event.target.files[0] || null; });
    $("#connections-grid").addEventListener("click", async event => {
      const sync = event.target.closest("[data-connection-sync]");
      const remove = event.target.closest("[data-connection-remove]");
      if (sync) {
        const connection = connections.find(c => c.id === sync.dataset.connectionSync);
        if (connection) await syncConnection(connection);
      }
      if (remove) {
        const connection = connections.find(c => c.id === remove.dataset.connectionRemove);
        if (!connection || !window.confirm(`Remove ${connection.provider} connection “${connection.name}”? Synced trades stay in Mosaic.`)) return;
        if (window.mosaicBridge && connection.filePath) await window.mosaicBridge.stopWatch(connection.filePath);
        connections = connections.filter(c => c.id !== connection.id);
        saveConnections(connections); render();
      }
    });

    app.viewHooks.connections = render;
    render();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUi);
    else initUi();
  }

  return { parseCsv, normalizeProviderRows, loadConnections, saveConnections, initUi };
});
