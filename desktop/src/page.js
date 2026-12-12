const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame && location.href === 'vitro://newtab/') {
  contextBridge.exposeInMainWorld('newTab', {
    submit: (text) => ipcRenderer.send('submit', text),
    onMotion: (callback) => ipcRenderer.on('motion', (_, enabled) => callback(enabled)),
  });
}
