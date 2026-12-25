const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("studio", {
  openAudio: () => ipcRenderer.invoke("audio:open")
});
