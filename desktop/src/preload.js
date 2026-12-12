'use strict';

/**
 * Vitro — renderer preload. Exposes a minimal, context-isolated bridge
 * to the glass launcher & shell chrome.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vitroDesktop', {
  submit: (payload) => ipcRenderer.invoke('vitro:submit', payload),
  closeWindow: () => ipcRenderer.send('vitro:close'),
  newTab: () => ipcRenderer.send('vitro:reset'),
  selectTab: (id) => ipcRenderer.send('vitro:select-tab', id),
  getTabs: () => ipcRenderer.invoke('vitro:tabs'),
  reload: () => ipcRenderer.send('vitro:reload'),
  setAdBlock: (enabled) => ipcRenderer.send('vitro:setting-adblock', enabled),
  setHibernation: (enabled) => ipcRenderer.send('vitro:setting-hibernate', enabled),
  resetWindowState: () => ipcRenderer.invoke('vitro:reset-state'),
  interaction: () => ipcRenderer.send('vitro:interaction'),
  onStage: (cb) => ipcRenderer.on('vitro:stage', (_e, payload) => cb(payload)),
  onTint: (cb) => ipcRenderer.on('vitro:tint', (_e, payload) => cb(payload)),
  onTabsChanged: (cb) => ipcRenderer.on('vitro:tabs-changed', (_e, payload) => cb(payload)),
  onError: (cb) => ipcRenderer.on('vitro:error', (_e, payload) => cb(payload)),
});
