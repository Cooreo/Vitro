const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('browser', {
  mac: process.platform === 'darwin',
  send: (action, value) => ipcRenderer.send('command', action, value),
  onEngines: (callback) => ipcRenderer.on('engines', (_, engines) => callback(engines)),
  onResolve: (callback) => ipcRenderer.on('resolve', (_, id, text) => callback(id, text)),
  onPanel: (callback) => ipcRenderer.on('panel', (_, data) => callback(data)),
  onMatches: (callback) => ipcRenderer.on('matches', (_, text) => callback(text)),
  onState: (callback) => ipcRenderer.on('state', (_, state) => callback(state)),
  onReload: (callback) => ipcRenderer.on('reload-effect', () => callback()),
  onAddress: (callback) => ipcRenderer.on('address', () => callback()),
});
