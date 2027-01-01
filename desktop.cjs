"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const { pathToFileURL } = require("node:url");

const MAX_RESPONSE_BYTES = 6 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;

// https only, and never loopback / private-network targets.
function safeHttpsUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":")) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  return url;
}

function trustedSender(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return typeof url === "string" && url.startsWith("file://");
}

ipcMain.handle("net:fetch-text", async (event, rawUrl) => {
  if (!trustedSender(event)) return { ok: false, status: 0, error: "Blocked sender." };
  const url = safeHttpsUrl(rawUrl);
  if (!url) return { ok: false, status: 0, error: "Only public https addresses can be fetched." };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MosaicTradeJournal/1.3; +local desktop app)",
        "Accept": "application/json, application/xml, text/xml, text/csv, text/plain, */*"
      }
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_RESPONSE_BYTES) return { ok: false, status: response.status, error: "Response was too large." };
    return { ok: response.ok, status: response.status, text: buffer.toString("utf8") };
  } catch (error) {
    const code = error && error.cause && error.cause.code ? ` (${error.cause.code})` : "";
    return { ok: false, status: 0, error: error.name === "AbortError" ? `${url.hostname} took too long to respond.` : `Could not reach ${url.hostname}. Check your internet connection, VPN or firewall${code}.` };
  } finally {
    clearTimeout(timer);
  }
});

ipcMain.handle("net:open-external", async (event, rawUrl) => {
  if (!trustedSender(event)) return false;
  const url = safeHttpsUrl(rawUrl);
  if (!url) return false;
  await shell.openExternal(url.href);
  return true;
});

const bridgeWatchers = new Map();

ipcMain.handle("bridge:choose-file", async event => {
  if (!trustedSender(event)) return { ok: false, error: "Blocked sender." };
  const result = await dialog.showOpenDialog({
    title: "Choose a TradingView, MT4 or MT5 export",
    properties: ["openFile"],
    filters: [
      { name: "Trade export", extensions: ["csv", "txt", "json"] },
      { name: "All files", extensions: ["*"] }
    ]
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
  return { ok: true, filePath: result.filePaths[0] };
});

ipcMain.handle("bridge:read-file", async (event, filePath) => {
  if (!trustedSender(event)) return { ok: false, error: "Blocked sender." };
  if (typeof filePath !== "string" || !filePath.trim()) return { ok: false, error: "Choose a file first." };
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) return { ok: false, error: "The selected path is not a file." };
    if (stats.size > 10 * 1024 * 1024) return { ok: false, error: "The bridge file is over 10 MB." };
    return { ok: true, text: fs.readFileSync(filePath, "utf8"), modifiedAt: stats.mtimeMs };
  } catch (error) {
    return { ok: false, error: error.message || "Could not read the bridge file." };
  }
});

ipcMain.handle("bridge:start-watch", async (event, filePath) => {
  if (!trustedSender(event)) return { ok: false, error: "Blocked sender." };
  if (typeof filePath !== "string" || !filePath.trim()) return { ok: false, error: "Choose a file first." };
  const sender = event.sender;
  const previous = bridgeWatchers.get(sender.id);
  if (previous) fs.unwatchFile(previous.filePath);
  let lastSize = -1;
  let lastModified = -1;
  const watch = () => {
    try {
      const stats = fs.statSync(filePath);
      if (stats.size === lastSize && stats.mtimeMs === lastModified) return;
      lastSize = stats.size;
      lastModified = stats.mtimeMs;
      if (stats.size <= 10 * 1024 * 1024) {
        sender.send("bridge:file-changed", { filePath, text: fs.readFileSync(filePath, "utf8"), modifiedAt: stats.mtimeMs });
      }
    } catch (error) {
      sender.send("bridge:file-error", { filePath, error: error.message });
    }
  };
  fs.watchFile(filePath, { interval: 1500 }, watch);
  bridgeWatchers.set(sender.id, { filePath });
  watch();
  return { ok: true };
});

ipcMain.handle("bridge:stop-watch", async (event, filePath) => {
  if (!trustedSender(event)) return { ok: false };
  const sender = event.sender;
  const previous = bridgeWatchers.get(sender.id);
  if (previous) fs.unwatchFile(previous.filePath);
  if (filePath) fs.unwatchFile(filePath);
  bridgeWatchers.delete(sender.id);
  return { ok: true };
});

function createWindow() {
  const indexPath = path.join(__dirname, "index.html");
  const window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: "#101010",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    const appUrl = pathToFileURL(indexPath).href;
    if (url !== appUrl && !url.startsWith(`${appUrl}#`)) event.preventDefault();
  });
  window.loadFile(indexPath);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
