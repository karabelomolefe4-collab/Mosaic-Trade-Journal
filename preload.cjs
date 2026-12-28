"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// The page gets exactly two capabilities: fetch an https URL as text, and open an https link in the default browser.
contextBridge.exposeInMainWorld("mosaicNet", {
  fetchText: url => ipcRenderer.invoke("net:fetch-text", String(url)),
  openExternal: url => ipcRenderer.invoke("net:open-external", String(url))
});
