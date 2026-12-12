/* eslint-disable */
/**
 * Loads the electron mock and then the real main process.
 *
 * Provides a tiny synchronous CommonJS loader (the harness runs over HTTP, so
 * files are fetched with XHR) with three virtual modules:
 *   - 'electron'  -> test/mocks/electron.js
 *   - 'node:path' -> a POSIX path shim
 *   - 'node:fs'   -> a store that never touches a real disk
 */
(function () {
  'use strict';

  const baseUrl = window.__VITRO_HOST__.baseUrl;

  // Node globals the main process relies on but browsers do not have.
  if (typeof window.setImmediate !== 'function') {
    window.setImmediate = (fn, ...args) => setTimeout(fn, 0, ...args);
    window.clearImmediate = (id) => clearTimeout(id);
  }
  const cache = new Map();

  const FILES = {};

  function read(url) {
    if (FILES[url]) return FILES[url];
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.send(null);
    if (xhr.status !== 200 && xhr.status !== 0) throw new Error(`cannot fetch ${url} (${xhr.status})`);
    FILES[url] = xhr.responseText;
    return FILES[url];
  }

  // Paths in the harness are URLs ("http://host/src"), so keep the origin out
  // of the way when normalising.
  function splitOrigin(p) {
    const m = /^([a-z][a-z0-9+.-]*:\/\/[^/]*)(.*)$/i.exec(p);
    return m ? { origin: m[1], rest: m[2] || '/' } : { origin: '', rest: p };
  }

  function normalize(p) {
    const { origin, rest } = splitOrigin(p);
    const out = [];
    for (const seg of rest.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') out.pop(); else out.push(seg);
    }
    return `${origin}/${out.join('/')}`;
  }

  const pathShim = {
    sep: '/',
    join: (...parts) => normalize(parts.filter(Boolean).join('/')),
    dirname: (p) => normalize(p).replace(/\/[^/]*$/, '') || '/',
    extname: (p) => { const m = /(\.[^./]+)$/.exec(p); return m ? m[1] : ''; },
    basename: (p, ext) => {
      const base = normalize(p).replace(/^.*\//, '');
      return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
    },
    resolve: (...parts) => normalize(parts.filter(Boolean).join('/')),
  };

  const fileStore = new Map();
  const cryptoShim = {
    createHash: () => ({
      update() { return this; },
      digest: () => 'h'.repeat(20),
    }),
  };

  const fsShim = {
    existsSync: (p) => fileStore.has(p),
    mkdirSync: () => {},
    readFileSync: (p) => fileStore.get(p) || '',
    writeFileSync: (p, data) => { fileStore.set(p, String(data)); },
    renameSync: (from, to) => { fileStore.set(to, fileStore.get(from)); fileStore.delete(from); },
  };

  let electronMock = null;

  /** Built assets live under desktop/assets/shared (sync-shared copies them). */
  function mapAssetPath(url) {
    if (url.includes('/assets/shared/js/vitro-core.js')) return `${baseUrl}vitro/shared/js/vitro-core.js`;
    return url;
  }

  function evaluate(url, shared) {
    url = mapAssetPath(url);
    if (cache.has(url)) return cache.get(url).exports;
    const module = { exports: {} };
    cache.set(url, module);
    const dir = normalize(url).replace(/\/[^/]*$/, '');
    const localRequire = (spec) => {
      if (spec === 'electron') return electronMock;
      if (spec === 'node:path') return pathShim;
      if (spec === 'node:fs') return fsShim;
      if (spec === 'node:url') return { URL };
      if (spec === 'node:crypto') return cryptoShim;
      if (spec.startsWith('./') || spec.startsWith('../')) {
        let target2 = normalize(`${dir}/${spec}`);
        let target = normalize(`${dir}/${spec}`);
        if (cache.has(target)) return cache.get(target).exports;
        if (!/\.js$/.test(target)) target += '.js';
        return evaluate(target);
      }
      if (/^https?:\/\//.test(spec)) return evaluate(spec, true);
      throw new Error(`harness cannot require "${spec}"`);
    };
    const source = read(url);
    const fn = new Function('module', 'exports', 'require', '__dirname', '__filename',
      `${source}\n//# sourceURL=${url}`);
    fn.call(module.exports, module, module.exports, localRequire, dir, url);
    return module.exports;
  }

  // The mock is evaluated with its own tiny wrapper so it can reach `window`.
  function evaluateMock() {
    const module = { exports: {} };
    const url = `${baseUrl}test/mocks/electron.js`;
    const fn = new Function('module', 'exports', 'require', 'window', `${read(url)}\n//# sourceURL=${url}`);
    fn.call(module.exports, module, module.exports, () => { throw new Error('mock does not require'); }, window);
    return module.exports;
  }

  electronMock = evaluateMock();

  // The shared core is a UMD module: in a browser it attaches itself to
  // `self.VitroShared` instead of filling `module.exports`. Wrap it so the
  // CommonJS branch runs and `require()` returns the real API.
  // The shared source lives one level above desktop/, so the server exposes /vitro/.
  const coreUrl = `${baseUrl}vitro/shared/js/vitro-core.js`;
  const coreSource = read(coreUrl);
  cache.set(coreUrl, { exports: (function () {
    const module = { exports: {} };
    const fn = new Function('module', 'exports', 'self', 'globalThis', `${coreSource}\n//# sourceURL=${coreUrl}`);
    fn.call(window, module, module.exports, undefined, window);
    return module.exports;
  })() });

  // Share registry object identity between mock and harness page.
  const shared = window.__VITRO_HOST__.REGISTRY;
  const mockState = electronMock.__STATE;
  shared.windows = mockState.windows;
  shared.views = mockState.views;
  shared.ipcHandlers = mockState.ipcHandlers;
  shared.ipcListeners = mockState.ipcListeners;
  shared.shortcuts = mockState.shortcuts;
  shared.protocolHandlers = mockState.protocolHandlers;

  window.__MOCK__ = electronMock;
  window.__MOCK_STATE__ = shared;

  // Expose the real main process for the assertions.
  const main = evaluate(`${baseUrl}src/main.js`);
  window.__MAIN__ = main;
})();
