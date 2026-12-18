"use strict";

const path = require("node:path");
const { app, BrowserWindow } = require("electron");
const { pathToFileURL } = require("node:url");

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
