const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame && location.href === 'vitro://newtab/') {
  contextBridge.exposeInMainWorld('newTab', {
    submit: (text) => ipcRenderer.send('submit', text),
    onEngine: (callback) => ipcRenderer.on('preferences', (_, values) => callback(values.engine)),
    onMotion: (callback) => ipcRenderer.on('motion', (_, enabled) => callback(enabled)),
  });
}
if (process.isMainFrame && ['vitro://welcome/', 'vitro://settings/'].includes(location.href)) {
  contextBridge.exposeInMainWorld('settings', {
    updates: (manual = false) => ipcRenderer.invoke('windows-updates', manual),
    profiles: () => ipcRenderer.invoke('profiles'),
    importProfile: (index, selected) => ipcRenderer.invoke('import-profile', index, selected),
    onProgress: (callback) => ipcRenderer.on('import-progress', (_, key) => callback(key)),
    preview: (browser, selected) => ipcRenderer.invoke('preview-import', browser, selected),
    confirmImport: () => ipcRenderer.invoke('confirm-import'),
    onLibrary: (callback) => ipcRenderer.on('show-library', () => callback()),
    library: (clear = false) => ipcRenderer.invoke('library', clear),
    onChange: (callback) => ipcRenderer.on('preferences', (_, values) => callback(values)),
    set: (key, value) => ipcRenderer.invoke('preference', key, value),
  });
}

// Sample in the isolated preload world. Never pass site-controlled CSS directly
// to the chrome. A one-pixel sRGB canvas also handles modern CSS color spaces.
if (process.isMainFrame && /^https?:$/.test(location.protocol)) {
  function sample() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    function opaque(color) {
      if (!color || !CSS.supports('color', color)) return null;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = 'transparent';
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return a === 255 ? [r, g, b] : null;
    }
    let rgb = null;
    for (const node of [document.body, document.documentElement]) {
      if (node) rgb = opaque(getComputedStyle(node).backgroundColor);
      if (rgb) break;
    }
    if (!rgb) {
      for (const meta of document.querySelectorAll('meta[name="theme-color" i]')) {
        if (meta.media && !matchMedia(meta.media).matches) continue;
        rgb = opaque(meta.content);
        if (rgb) break;
      }
    }
    ipcRenderer.send('page-color', location.href, rgb);
  }
  ipcRenderer.on('sample-color', sample);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sample);
}
