const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('depuraDesktop', {
  // 'win32', 'darwin'…: la interfaz ajusta la cabecera según dónde dibuja el sistema sus botones.
  platform: process.platform,
  saveFiles: (payload) => ipcRenderer.invoke('depura:save-files', payload),
});
