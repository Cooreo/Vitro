'use strict';

(() => {

/**
 * Bridge for the window document (rail, tabs, navigation, window buttons).
 * No node access leaks: only these functions are exposed.
 */
/* eslint-disable */
const isElectron = typeof require === 'function' && typeof window !== 'undefined' && typeof window.process === 'object' && Boolean(window.process.versions && window.process.versions.electron);
const { contextBridge, ipcRenderer } = isElectron ? require('electron') : { contextBridge: null, ipcRenderer: null };

const on = (channel, cb) => {
  if (fallback) return fallback.on(channel, cb);
  const listener = (_event, payload) => { try { cb(payload); } catch (err) { console.error(err); } };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

const BRIDGE_NAME = 'vitro';

const send = (channel, payload) => (fallback ? fallback.send(channel, payload) : ipcRenderer.send(channel, payload));
const invoke = (channel, ...args) => (fallback ? fallback.invoke(channel, ...args) : ipcRenderer.invoke(channel, ...args));

/**
 * In a browser (the headless harness) the preload runs as a plain script and
 * posts the same calls to the parent page instead of using ipcRenderer.
 */
const makeFallbackBridge = () => {
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  window.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.vitro !== 'to-child') return;
    if (data.type === 'init') {
      window.postMessage({ vitro: 'from-child', type: 'ready', url: location.pathname.split('/').pop() }, '*');
      return;
    }
    if (data.type === 'invoke-result') {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.value);
      else entry.reject(new Error(data.error));
      return;
    }
    for (const fn of (listeners.get(data.channel) || []).slice()) fn(data.payload);
  });
  const send = (channel, ...args) => window.parent.postMessage({ vitro: 'from-child', type: 'send', channel, args }, '*');
  const invoke = (channel, ...args) => {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.parent.postMessage({ vitro: 'from-child', type: 'invoke', channel, id, args }, '*');
    });
  };
  const on = (channel, cb) => {
    if (!listeners.has(channel)) listeners.set(channel, []);
    listeners.get(channel).push(cb);
    return () => {
      const list = listeners.get(channel) || [];
      const at = list.indexOf(cb);
      if (at >= 0) list.splice(at, 1);
    };
  };
  window.parent.postMessage({ vitro: 'from-child', type: 'ready' }, '*');
  return { send, invoke, on };
};

const fallback = isElectron ? null : makeFallbackBridge();

const expose = (name, api) => {
  if (contextBridge) contextBridge.exposeInMainWorld(name, api);
  else window[name] = api;
};

expose(BRIDGE_NAME, {
  getState: () => invoke('ui:get-state'),
  testBounds: () => invoke('ui:test-bounds'),
  resolve: (input) => invoke('ui:resolve', input),
  onState: (cb) => on('ui:state', cb),
  onFocusFind: (cb) => on('ui:focus-find', cb),
  onDownload: (cb) => on('ui:download', cb),

  tabNew: (url) => send('tab:new', url ? { url } : {}),
  tabClose: (id) => send('tab:close', id),
  tabActivate: (id) => send('tab:activate', id),
  tabReorder: (id, toIndex) => send('tab:reorder', { id, toIndex }),
  tabMove: (dir) => send('tab:move', dir),
  tabReopen: () => send('tab:reopen'),

  back: () => send('nav:back'),
  forward: () => send('nav:forward'),
  reload: () => send('nav:reload'),
  stop: () => send('nav:stop'),
  home: () => send('nav:home'),

  openBar: (mode) => send('bar:open', mode || 'url'),

  find: (query) => send('find:query', query),
  findStep: (dir) => send('find:step', dir),
  findClose: () => send('find:close'),

  zoomStep: (dir) => send('zoom:step', dir),
  zoomReset: () => send('zoom:reset'),

  minimize: () => send('window:minimize'),
  maximize: () => send('window:maximize'),
  close: () => send('window:close'),
  fullscreen: () => send('window:fullscreen'),

  openDownload: (savePath) => send('downloads:open', savePath),
  devtools: () => send('devtools:toggle'),
});
})();
