'use strict';

(() => {

/**
 * Bridge for the command-bar overlay: submit a value, ask for a completion,
 * dismiss itself. Nothing else, so a compromised bar page can do very little.
 *
 * In Electron it uses contextBridge. Loaded as a plain script in a browser (the
 * headless test harness) it falls back to postMessage with the same contract.
 */
/* eslint-disable */
const isElectron = typeof window !== 'undefined'
  && Boolean(window.process && window.process.versions && window.process.versions.electron);
const { contextBridge, ipcRenderer } = isElectron ? require('electron') : { contextBridge: null, ipcRenderer: null };

function makeFallbackBridge() {
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  window.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.vitro !== 'to-child') return;
    if (data.type === 'init') { window.postMessage({ vitro: 'from-child', type: 'ready' }, '*'); return; }
    if (data.type === 'invoke-result') {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.value); else entry.reject(new Error(data.error));
      return;
    }
    for (const fn of (listeners.get(data.channel) || []).slice()) fn(data.payload);
  });
  window.parent.postMessage({ vitro: 'from-child', type: 'ready' }, '*');
  return {
    send: (channel, ...args) => window.parent.postMessage({ vitro: 'from-child', type: 'send', channel, args }, '*'),
    invoke: (channel, ...args) => {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        window.parent.postMessage({ vitro: 'from-child', type: 'invoke', channel, id, args }, '*');
      });
    },
    on: (channel, cb) => {
      if (!listeners.has(channel)) listeners.set(channel, []);
      listeners.get(channel).push(cb);
      return () => {
        const list = listeners.get(channel) || [];
        const at = list.indexOf(cb);
        if (at >= 0) list.splice(at, 1);
      };
    },
  };
}

const fallback = isElectron ? null : makeFallbackBridge();

const on = (channel, cb) => {
  if (fallback) return fallback.on(channel, cb);
  const listener = (_event, payload) => { try { cb(payload); } catch (err) { console.error(err); } };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
const send = (channel, payload) => (fallback ? fallback.send(channel, payload) : ipcRenderer.send(channel, payload));
const invoke = (channel, ...args) => (fallback ? fallback.invoke(channel, ...args) : ipcRenderer.invoke(channel, ...args));

const api = {
  onOpen: (cb) => on('bar:open', cb),
  onState: (cb) => on('bar:state', cb),
  submit: (value, newTab) => send('bar:submit', { value, newTab: Boolean(newTab) }),
  close: () => send('bar:close'),
  complete: (input) => invoke('bar:complete', input),
  findClose: () => send('find:close'),
};

if (contextBridge) contextBridge.exposeInMainWorld('vitroBar', api);
else window.vitroBar = api;
})();
