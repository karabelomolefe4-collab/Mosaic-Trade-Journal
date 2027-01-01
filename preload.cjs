"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// The page gets exactly two capabilities: fetch an https URL as text, and open an https link in the default browser.
contextBridge.exposeInMainWorld("mosaicNet", {
  fetchText: url => ipcRenderer.invoke("net:fetch-text", String(url)),
  openExternal: url => ipcRenderer.invoke("net:open-external", String(url))
});

contextBridge.exposeInMainWorld("mosaicBridge", {
  chooseFile: () => ipcRenderer.invoke("bridge:choose-file"),
  readFile: filePath => ipcRenderer.invoke("bridge:read-file", String(filePath)),
  startWatch: filePath => ipcRenderer.invoke("bridge:start-watch", String(filePath)),
  stopWatch: filePath => ipcRenderer.invoke("bridge:stop-watch", String(filePath)),
  onFileChanged: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("bridge:file-changed", listener);
    ipcRenderer.on("bridge:file-error", listener);
    return () => {
      ipcRenderer.removeListener("bridge:file-changed", listener);
      ipcRenderer.removeListener("bridge:file-error", listener);
    };
  }
});
