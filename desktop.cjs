"use strict";

const path = require("node:path");
const { app, BrowserWindow, ipcMain, shell } = require("electron");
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
