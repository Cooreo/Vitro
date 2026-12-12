const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('browser', {
  mac: process.platform === 'darwin',
  send: (action, value) => ipcRenderer.send('command', action, value),
  onState: callback => ipcRenderer.on('state', (_, state) => callback(state)),
  onAddress: callback => ipcRenderer.on('address', () => callback())
});
