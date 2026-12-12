/* eslint-disable */
/**
 * Module bootstrap for the headless harness.
 *
 * The real main process is CommonJS (`require('electron')`). This file provides
 * a tiny in-page `require`/`module` shim that maps built-ins to stand-ins and
 * reads `src/*.js` from disk, then hands its registry to the harness page.
 */
(function () {
  'use strict';

  const baseUrl = window.__VITRO_HOST__.baseUrl;
  const REG = window.__VITRO_REGISTRIES__;
  const env = window.__VITRO_HOST__.VITRO_ENV;

  const ENV = {
    VITRO_SMOKE: env.smoke ? '1' : '',
    VITRO_HOME_URL: env.homeUrl || '',
    VITRO_NO_ADBLOCK: '1',
  };

  const builtins = {
    'node:path': {
      sep: '/',
      join: (...parts) => parts.filter(Boolean).join('/').replace(/\/+/g, '/'),
      dirname: (p) => p.replace(/\/[^/]*$/, '') || '/',
      extname: (p) => { const m = /(\.[^./]+)$/.exec(p); return m ? m[1] : ''; },
      basename: (p, ext) => {
        const base = p.replace(/^.*\//, '');
        return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
      },
      resolve: (...parts) => parts.join('/').replace(/\/+/g, '/'),
    },
    'node:fs': {
      existsSync: () => false,
      mkdirSync: () => {},
      readFileSync: () => { throw new Error('fs.readFileSync is unavailable in the harness'); },
      writeFileSync: () => {},
      renameSync: () => {},
    },
    'node:url': { URL },
  };

  const cache = new Map();

  function normalize(p) {
    const parts = [];
    for (const seg of p.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop(); else parts.push(seg);
    }
    return parts.join('/');
  }

  let electronMock = null;

  function loadModule(url) {
    if (cache.has(url)) return cache.get(url).exports;
    const module = { exports: {} };
    cache.set(url, module);
    // Synchronous XHR keeps the CommonJS semantics (require returns exports).
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.send(null);
    if (xhr.status && xhr.status !== 200 && xhr.status !== 0) {
      throw new Error(`cannot load ${url}: HTTP ${xhr.status}`);
    }
    const source = xhr.responseText;
    const dir = url.replace(/\/[^/]*$/, '');
    const localRequire = (spec) => {
      if (spec === 'electron') {
        if (!electronMock) throw new Error('electron requested before bootstrap');
        return electronMock;
      }
      if (builtins[spec]) return builtins[spec];
      if (spec.startsWith('node:') && builtins[spec]) return builtins[spec];
      if (spec.startsWith('./') || spec.startsWith('../')) {
        let target = normalize(`${dir}/${spec}`);
        if (!/\.js$/.test(target)) target += '.js';
        return loadModule(target);
      }
      throw new Error(`harness cannot require "${spec}" from ${url}`);
    };
    const wrapper = new Function('module', 'exports', 'require', '__dirname', '__filename', 'process',
      `${source}\n//# sourceURL=${url}`);
    wrapper.call(module.exports, module, module.exports, localRequire, dir, url, {
      env: ENV,
      platform: 'linux',
      argv: [],
      cwd: () => '/',
      versions: { node: '22.0.0', electron: '45.7.0' },
      on() {},
      exit() {},
      nextTick: (fn) => setTimeout(fn, 0),
    });
    return module.exports;
  }

  // The electron stand-in needs to be loaded through the same shim so that its
  // `module.exports` is what main.js receives.
  electronMock = (function () {
    const module = { exports: {} };
    const xhr = new XMLHttpRequest();
    xhr.open('GET', `${baseUrl}test/mocks/electron.js`, false);
    xhr.send(null);
    const source = xhr.responseText;
    const wrapper = new Function('module', 'exports', 'require', 'window',
      `${source}\n//# sourceURL=${baseUrl}test/mocks/electron.js`);
    wrapper.call(module.exports, module, module.exports, () => { throw new Error('mock require'); }, window);
    return module.exports;
  })();

  // Keep the object identity: the harness page shares REG.STATE with the mock.
  const shared = REG.STATE;
  shared.windows = electronMock.__STATE.windows;
  shared.views = electronMock.__STATE.views;
  shared.ipcHandlers = electronMock.__STATE.ipcHandlers;
  shared.ipcListeners = electronMock.__STATE.ipcListeners;
  shared.shortcuts = electronMock.__STATE.shortcuts;
  shared.clipboard = electronMock.__STATE.clipboard;
  window.__MOCK_STATE__ = shared;
  window.__MOCK__ = electronMock;
  window.__VITRO_ENV_OBJ__ = ENV;
  window.__vitroRequire = loadModule;
})();
