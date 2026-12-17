const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('iim', { getUrl: () => ipcRenderer.invoke('getUrl'), connect: u => ipcRenderer.invoke('connect', u) });
