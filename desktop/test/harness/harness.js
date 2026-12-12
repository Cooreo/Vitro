/* eslint-disable */
/**
 * Headless test harness.
 *
 * Boots the real `src/main.js` (IPC, tab model, shortcuts, session policy)
 * against a mock `electron` module, and renders the real UI documents in
 * same-origin iframes:
 *
 *   iframe #shell  ->  ui/index.html   (window document / rail)
 *   iframe #bar    ->  ui/bar.html     (command-bar overlay)
 *   div    #page   ->  stands in for a tab's WebContentsView
 *
 * Real inputs can be dispatched through it (real mouse clicks in the harness
 * page), and every geometry change made by the main process is recorded in
 * `window.__VITRO_OUT__` so it can be asserted.
 */
(function () {
  'use strict';

  const baseUrl = new URL('/', location.href).href; // served from the desktop/ root
  const OUT = {
    views: {},
    barBounds: null,
    barVisible: false,
    findBounds: null,
    findVisible: false,
    logs: [],
    ipc: [],
  };
  window.__VITRO_OUT__ = OUT;

  document.body.style.margin = '0';
  const scene = document.createElement('div');
  scene.id = 'scene';
  scene.style.cssText = 'position:relative;overflow:hidden;background:#08090b';
  document.body.appendChild(scene);

  const shellFrame = document.createElement('iframe');
  shellFrame.id = 'shell-iframe';
  shellFrame.style.cssText = 'position:absolute;left:0;top:0;border:0;background:#08090b';
  scene.appendChild(shellFrame);

  const barFrame = document.createElement('iframe');
  barFrame.id = 'bar-iframe';
  barFrame.style.cssText = 'position:absolute;border:0;background:#08090b;display:none';
  scene.appendChild(barFrame);

  const findFrame = document.createElement('iframe');
  findFrame.id = 'find-iframe';
  findFrame.style.cssText = 'position:absolute;border:0;background:#08090b;display:none';
  scene.appendChild(findFrame);

  const pageLayer = document.createElement('div');
  pageLayer.id = 'page-layer';
  pageLayer.style.cssText = 'position:absolute;overflow:hidden;background:#101317;display:none';
  scene.appendChild(pageLayer);

  const rectStyle = (el, b) => {
    el.style.left = `${b.x}px`;
    el.style.top = `${b.y}px`;
    el.style.width = `${b.width}px`;
    el.style.height = `${b.height}px`;
  };

  /* ---------------------------------------------------------------- */
  /* Frame loading: production HTML + its preload, in the right order  */
  /* ---------------------------------------------------------------- */

  function loadFrame(frame, htmlPath, preloadPath) {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', baseUrl + htmlPath, false);
    xhr.send(null);
    let html = xhr.responseText;
    // Inject <base> so relative css/js resolve, then the preload before any
    // page script — exactly the ordering Electron gives a BrowserWindow.
    const injection = `<base href="${baseUrl}${htmlPath}"><script src="${baseUrl}${preloadPath}"></script>`;
    if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, m => m + injection);
    else html = injection + html;
    frame.srcdoc = html;
  }

  const children = new Map(); // wc.id -> { wc, kind, frame, ready }

  function childFor(wc) {
    return children.get(wc.id) || null;
  }

  window.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.vitro !== 'from-child') return;
    const child = [...children.values()].find(c => c.frame.contentWindow === event.source);
    if (!child) return;
    const wc = child.wc;

    if (data.type === 'ready') {
      child.ready = true;
      return;
    }
    if (data.type === 'invoke') {
      const handler = REGISTRY.ipcHandlers.get(data.channel);
      const reply = (payload) => event.source.postMessage(
        Object.assign({ vitro: 'to-child', type: 'invoke-result', id: data.id }, payload), '*');
      if (!handler) { reply({ ok: false, error: `no handler for ${data.channel}` }); return; }
      Promise.resolve()
        .then(() => handler({ sender: wc, senderFrame: null }, ...(data.args || [])))
        .then((value) => reply({ ok: true, value: value === undefined ? null : value }))
        .catch((err) => reply({ ok: false, error: String(err && err.message ? err.message : err) }));
      return;
    }
    if (data.type === 'send') {
      const fn = REGISTRY.ipcListeners.get(data.channel);
      OUT.ipc.push({ channel: data.channel, args: data.args });
      if (fn) {
        try { fn({ sender: wc, senderFrame: null }, ...(data.args || [])); }
        catch (err) { OUT.logs.push(`ipc ${data.channel} threw: ${err}`); }
      }
      return;
    }
    if (data.type === 'log') OUT.logs.push(String(data.message));
  });

  /* ---------------------------------------------------------------- */
  /* Registries shared with the electron mock                          */
  /* ---------------------------------------------------------------- */

  const REGISTRY = {
    windows: [],
    views: [],
    ipcHandlers: new Map(),
    ipcListeners: new Map(),
    shortcuts: [],
    protocolHandlers: new Map(),
    clipboard: null,
    quit: false,
  };

  const ENV = {
    VITRO_SMOKE: '1',
    VITRO_HOME_URL: `${baseUrl}test/fixtures/localpage.html`,
    VITRO_NO_ADBLOCK: '1',
  };

  /* ---------------------------------------------------------------- */
  /* Host API consumed by test/mocks/electron.js                       */
  /* ---------------------------------------------------------------- */

  const host = {
    baseUrl,
    VITRO_ENV: ENV,
    REGISTRY,

    registerShell(win) {
      const child = { wc: win.webContents, kind: 'shell', frame: shellFrame, ready: false };
      children.set(child.wc.id, child);
      win.webContents.__child = child;
      loadFrame(shellFrame, 'ui/index.html', 'src/preload-ui.js');
      shellFrame.addEventListener('load', () => {
        child.ready = true;
        win.webContents._url = `${baseUrl}ui/index.html`;
        // Order matches Electron: the document finishes, then the window may show.
        setTimeout(() => {
          win.webContents.emit('did-finish-load');
          win.emit('ready-to-show');
        }, 60);
      }, { once: true });
    },

    registerFind(view) {
      const child = { wc: view.webContents, kind: 'find', frame: findFrame, ready: false };
      children.set(child.wc.id, child);
      view.webContents.__child = child;
      loadFrame(findFrame, 'ui/find.html', 'src/preload-find.js');
      findFrame.addEventListener('load', () => {
        child.ready = true;
        view.webContents._url = `${baseUrl}ui/find.html`;
        view.webContents.emit('did-finish-load');
      }, { once: true });
    },

    registerBar(view) {
      const child = { wc: view.webContents, kind: 'bar', frame: barFrame, ready: false };
      children.set(child.wc.id, child);
      view.webContents.__child = child;
      loadFrame(barFrame, 'ui/bar.html', 'src/preload-bar.js');
      barFrame.addEventListener('load', () => {
        child.ready = true;
        view.webContents._url = `${baseUrl}ui/bar.html`;
        view.webContents.emit('did-finish-load');
      }, { once: true });
    },

    mountView(wc, target, mode) {
      if (mode !== 'page') return;
      pageLayer.dataset.url = target;
      pageLayer.style.background = '#f6f7f9';
      pageLayer.innerHTML = `<div style="padding:56px 64px;font:700 44px system-ui,sans-serif;color:#0f1218;letter-spacing:-0.02em">${wc.data.title || 'Page'}</div>`
        + `<div style="position:absolute;left:64px;bottom:40px;font:400 14px system-ui;color:#5a6472">${target}</div>`;
    },

    syncShell(win) {
      const b = win.getBounds();
      rectStyle(shellFrame, { x: 0, y: 0, width: b.width, height: b.height });
      scene.style.width = `${b.width}px`;
      scene.style.height = `${b.height}px`;
    },

    onBounds(view, bounds) {
      const wc = view.webContents;
      const b = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
      if (wc.kind === 'bar') {
        OUT.barBounds = b;
        rectStyle(barFrame, b);
      } else if (wc.kind === 'find') {
        OUT.findBounds = b;
        rectStyle(findFrame, b);
      } else if (wc.kind === 'tab') {
        const id = wc.data.tabId;
        OUT.views[id] = OUT.views[id] || {};
        OUT.views[id].bounds = b;
        OUT.views[id].url = wc.getURL();
        if (view.getVisible()) rectStyle(pageLayer, b);
      }
    },

    onVisible(view, visible) {
      const wc = view.webContents;
      if (wc.kind === 'bar') {
        OUT.barVisible = visible;
        barFrame.style.display = visible ? 'block' : 'none';
        if (!visible) OUT.barBounds = { x: 0, y: 0, width: 0, height: 0 };
      } else if (wc.kind === 'find') {
        OUT.findVisible = visible;
        findFrame.style.display = visible ? 'block' : 'none';
        if (!visible) OUT.findBounds = { x: 0, y: 0, width: 0, height: 0 };
      } else if (wc.kind === 'tab') {
        const id = wc.data.tabId;
        OUT.views[id] = OUT.views[id] || {};
        OUT.views[id].visible = visible;
        if (visible) {
          rectStyle(pageLayer, view.getBounds());
          pageLayer.style.display = 'block';
        }
      }
    },

    finish() { OUT.finished = true; },
  };
  window.__VITRO_HOST__ = host;

  /* ---------------------------------------------------------------- */
  /* Boot                                                              */
  /* ---------------------------------------------------------------- */

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new Error(`failed to load ${src}`));
      document.head.appendChild(el);
    });
  }

  window.__VITRO_READY__ = (async () => {
    // Process globals the main process reads, provided before it is evaluated.
    window.process = {
      env: ENV,
      platform: 'linux',
      argv: [],
      versions: { node: '22.0.0', electron: '45.7.0' },
      cwd: () => '/',
      on() {},
      exit() {},
      nextTick: (fn) => setTimeout(fn, 0),
    };
    await loadScript(`${baseUrl}test/harness/bootstrap.js`);
    return true;
  })();

  window.__VITRO_HELPERS__ = {
    openFrame: loadFrame,
    childFor,
    OUT,
  };
})();
