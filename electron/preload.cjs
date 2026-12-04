const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('depuraDesktop', {
  saveFiles: (payload) => ipcRenderer.invoke('depura:save-files', payload),
});
