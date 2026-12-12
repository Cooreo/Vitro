'use strict';

/**
 * Minimal Electron stand-in used to execute `src/main.js` without a display.
 *
 * It is not a browser: it records what the main process asks for (window
 * options, view bounds, visibility, IPC registrations) and fires the same
 * lifecycle events Electron would. The host `test/harness.js` runs this file
 * inside headless Chromium with `process`-like globals, which lets the real
 * window document and the real main-process logic be exercised together:
 *
 *   main.js  ──IPC──▶  ui/index.html (real)
 *            ──IPC──▶  ui/bar.html    (real)
 *
 * Every tab view is a "virtual window" whose targets are returned by the
 * harness so its geometry can be asserted.
 *
 * Nothing here is shipped in the app bundle.
 */

const ENV = (typeof window !== 'undefined' && window.__VITRO_HOST__ && window.__VITRO_HOST__.VITRO_ENV) || {};

// The harness page owns these objects so both sides share object identity.
const SHARED = (typeof window !== 'undefined' && window.__VITRO_HOST__ && window.__VITRO_HOST__.REGISTRY) || null;
const STATE = SHARED || {
  windows: [], views: [], ipcHandlers: new Map(), ipcListeners: new Map(),
  shortcuts: [], protocolHandlers: new Map(), clipboard: null, quit: false,
};
STATE.appEvents = STATE.appEvents || new Map();
STATE.wcEvents = STATE.wcEvents || new Map();
STATE.quoted = STATE.quoted || [];

let seq = 1;
const nextId = () => seq++;

const host = () => window.__VITRO_HOST__;

/**
 * Views that are mounted as real iframes in the harness (i.e. the window
 * document). They are driven by the host page over postMessage and forward
 * their DOM events back here.
 */
const CHILDREN = new Map();

function makeDispatcher(map) {
  if (!map || typeof map.get !== 'function') throw new TypeError('makeDispatcher needs a Map');
  return {
    on(event, fn) {
      if (!map.has(event)) map.set(event, []);
      map.get(event).push(fn);
      return this;
    },
    once(event, fn) {
      const wrapped = (...args) => { this.off(event, wrapped); fn(...args); };
      return this.on(event, wrapped);
    },
    off(event, fn) {
      const list = map.get(event) || [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
      return this;
    },
    emit(event, ...args) {
      const list = (map.get(event) || []).slice();
      for (const fn of list) fn(...args);
      return list.length > 0;
    },
  };
}

function makeEmitter(target) {
  const map = target.__map || new Map();
  Object.assign(target, makeDispatcher(map));
  target.__events = map;
  return target;
}

/* ------------------------------------------------------------------ */
/* Rect                                                                */
/* ------------------------------------------------------------------ */

class Rect {
  constructor(b) {
    Object.assign(this, { x: 0, y: 0, width: 0, height: 0 }, b || {});
  }
  toJSON() { return { x: this.x, y: this.y, width: this.width, height: this.height }; }
}

/* ------------------------------------------------------------------ */
/* WebContents stand-in                                                */
/* ------------------------------------------------------------------ */

function createWebContents({ url = 'about:blank', kind = 'tab', data = {} } = {}) {
  const wc = makeEmitter({
    id: nextId(),
    kind,
    data,
    _url: url,
    _destroyed: false,
    _muted: false,
    _audible: false,
    _zoom: 1,
    _loading: false,
    history: { entries: [url], index: 0 },
    windowOpenHandler: null,
    _find: { text: '', options: null },
    jsLog: [],

    getURL() { return this._url; },
    setBackgroundThrottling() {},
    getTitle() { return this.data.title || ''; },
    isDestroyed() { return this._destroyed; },
    isLoading() { return this._loading; },
    isAudioMuted() { return this._muted; },
    setAudioMuted(v) { this._muted = Boolean(v); },
    isCurrentlyAudible() { return this._audible; },
    setZoomFactor(z) { this._zoom = z; },
    getZoomFactor() { return this._zoom; },
    setUserAgent() {},
    getUserAgent() { return 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/Vitro Safari/537.36'; },
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn; },
    registerShortcut(accel, fn) {
      if (!this.__shortcuts) this.__shortcuts = new Map();
      this.__shortcuts.set(accel, fn);
      STATE.shortcuts.push(accel);
      return true;
    },
    openDevTools() { this.data.devtools = true; },
    closeDevTools() { this.data.devtools = false; },
    isDevToolsOpened() { return Boolean(this.data.devtools); },
    inspectElement(x, y) { this.data.inspected = { x, y }; },
    replaceMisspelling(word) { this.data.replaced = word; },
    downloadURL(u) { this.data.downloaded = u; },
    addWordToSpellCheckerDictionary() {},
    setCertificateVerifyProc() {},
    setPermissionRequestHandler(fn) { wc.permissionRequestHandler = fn; },
    setPermissionCheckHandler(fn) { wc.permissionCheckHandler = fn; },
    setSpellCheckerEnabled() {},
    setSpellCheckerLanguages() {},
    get navigationHistory() {
      const wcRef = this;
      return {
        canGoBack: () => wcRef.history.index > 0,
        canGoForward: () => wcRef.history.index < wcRef.history.entries.length - 1,
        goBack: () => { if (wcRef.history.index > 0) { wcRef.history.index -= 1; wcRef.navigate(wcRef.history.entries[wcRef.history.index]); } },
        goForward: () => {
          if (wcRef.history.index < wcRef.history.entries.length - 1) {
            wcRef.history.index += 1;
            wcRef.navigate(wcRef.history.entries[wcRef.history.index]);
          }
        },
      };
    },
    canGoBack() { return this.history.index > 0; },
    canGoForward() { return this.history.index < this.history.entries.length - 1; },
    goBack() { this.navigationHistory.goBack(); },
    goForward() { this.navigationHistory.goForward(); },

    loadURL(url) {
      const target = String(url);
      // vivo:// is served from the real newtab document.
      if (target.startsWith('vitro://')) {
        const rest = target.slice('vitro://'.length).replace(/[?#].*$/, '') || 'newtab';
        if (rest !== 'newtab') {
          this._url = target;
          this.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', target, true);
          return Promise.reject(new Error('not found'));
        }
        this._url = target;
        this.mount(`${host().baseUrl}ui/newtab.html`, 'newtab');
        return Promise.resolve();
      }
      this._url = target;
      this.history.entries = this.history.entries.slice(0, this.history.index + 1).concat(target);
      this.history.index = this.history.entries.length - 1;
      if (this.kind === 'tab') {
        this.emit('did-start-loading');
        this._loading = true;
        // Real local test pages render inside the harness page area.
        this.mount(target, 'page');
        setTimeout(() => {
          this._loading = false;
          this.emit('did-navigate', {}, target);
          this.emit('did-stop-loading');
        }, 120);
      }
      return Promise.resolve();
    },
    mount(target, mode) {
      this.data.mount = { target, mode };
      if (host() && host().mountView) host().mountView(this, target, mode);
    },
    reload() { this.emit('did-start-loading'); setTimeout(() => { this.emit('did-navigate', {}, this._url); this.emit('did-stop-loading'); }, 80); },
    reloadIgnoringCache() { this.reload(); },
    stop() { this.emit('did-stop-loading'); },
    focus() { this.data.focused = true; },
    close() { this._destroyed = true; this.emit('destroyed'); },
    destroy() { this.close(); },
    findInPage(text, options) {
      this._find = { text, options };
      this.emit('found-in-page', {}, { activeMatchOrdinal: text ? 1 : 0, matches: text ? 2 : 0 });
      return 1;
    },
    stopFindInPage() {},
    send(channel, payload) {
      const child = this.__child;
      if (child && child.ready && child.frame && child.frame.contentWindow) {
        child.frame.contentWindow.postMessage({ vitro: 'to-child', channel, payload }, '*');
      }
    },
    executeJavaScript() { return Promise.resolve(null); },
  });
  return wc;
}

/* ------------------------------------------------------------------ */
/* WebContentsView stand-in                                            */
/* ------------------------------------------------------------------ */

class WebContentsView {
  constructor(options = {}) {
    this.id = nextId();
    this.options = options;
    this.webContents = createWebContents({ kind: options.__kind || 'view' });
    if (options.webPreferences && options.webPreferences.__preferredKind) {
      this.webContents.kind = options.webPreferences.__preferredKind;
    }
    this._bounds = new Rect();
    this._visible = true;
    this._backgroundColor = null;
    this.parent = null;
    STATE.views.push(this);
    if (options.__kind) this.webContents.kind = options.__kind;
  }

  setBounds(bounds) {
    this._bounds = new Rect(bounds);
    if (host() && host().onBounds) host().onBounds(this, this._bounds);
  }

  getBounds() { return this._bounds.toJSON(); }
  setVisible(visible) {
    this._visible = Boolean(visible);
    if (host() && host().onVisible) host().onVisible(this, this._visible);
  }
  getVisible() { return this._visible; }
  setBackgroundColor(color) { this._backgroundColor = color; }
  getBackgroundColor() { return this._backgroundColor; }
}

/* ------------------------------------------------------------------ */
/* BrowserWindow                                                       */
/* ------------------------------------------------------------------ */

class BrowserWindow {
  constructor(options = {}) {
    makeEmitter(this);
    this.id = nextId();
    this.options = options;
    this.webContents = createWebContents({ url: 'about:blank', kind: 'shell' });
    this.contentView = {
      children: [],
      addChildView: (view) => {
        view.parent = this;
        const preloadPath = (view.options.webPreferences && view.options.webPreferences.preload) || '';
        view.kind = /preload-bar/.test(preloadPath) ? 'bar'
          : (/preload-find/.test(preloadPath) ? 'find'
            : (/preload-ui/.test(preloadPath) ? 'shell' : 'tab'));
        view.webContents.kind = view.kind;
        view.webContents.data.tabId = view.webContents.data.tabId || view.id;
        this.contentView.children.push(view);
        if (view.kind === 'bar' && host() && host().registerBar) host().registerBar(view);
        if (view.kind === 'find' && host() && host().registerFind) host().registerFind(view);
      },
      removeChildView: (view) => {
        const at = this.contentView.children.indexOf(view);
        if (at >= 0) this.contentView.children.splice(at, 1);
      },
      getChildViews: () => this.contentView.children.slice(),
    };
    this._bounds = new Rect({ x: 120, y: 90, width: options.width || 1024, height: options.height || 720 });
    this._maximized = false;
    this._fullscreen = false;
    this._visible = false;
    this._destroyed = false;
    STATE.windows.push(this);
    host().registerShell(this);
  }

  loadURL(url) { return this.webContents.loadURL(url); }
  loadFile(file) { return this.loadURL(`${host().baseUrl}${file}`); }
  show() { this._visible = true; host().syncShell(this); this.emit('show'); }
  hide() { this._visible = false; host().syncShell(this); }
  isVisible() { return this._visible; }
  isDestroyed() { return this._destroyed; }
  isFocused() { return true; }
  focus() { this.webContents.data.focused = true; }
  minimize() { this._visible = false; host().syncShell(this); }
  maximize() { this._maximized = true; this.emit('maximize'); host().syncShell(this); }
  unmaximize() { this._maximized = false; this.emit('unmaximize'); host().syncShell(this); }
  isMaximized() { return this._maximized; }
  isFullScreen() { return this._fullscreen; }
  setFullScreen(v) {
    this._fullscreen = Boolean(v);
    this.emit(v ? 'enter-full-screen' : 'leave-full-screen');
    host().syncShell(this);
  }
  getBounds() { return this._bounds.toJSON(); }
  getNormalBounds() { return this._bounds.toJSON(); }
  setBounds(b) { this._bounds = new Rect(b); host().syncShell(this); }
  getContentSize() { return [this._bounds.width, this._bounds.height]; }
  setContentSize(w, h) { this._bounds.width = w; this._bounds.height = h; this.emit('resize'); }
  setMenuBarVisibility() {}
  setIgnoreMouseEvents() { throw new Error('setIgnoreMouseEvents is not part of this design'); }
  close() {
    if (this._destroyed) return;
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    this.emit('close', event);
    if (!event.defaultPrevented) this._destroyed = true;
  }
  static getAllWindows() { return STATE.windows.filter(w => !w._destroyed); }
}

/* ------------------------------------------------------------------ */
/* app / session / misc                                                */
/* ------------------------------------------------------------------ */

const app = makeEmitter({
  isPackaged: false,
  commandLine: { appendSwitch: (name) => { STATE.quoted.push(name); } },
  whenReady: () => Promise.resolve(),
  getPath: (name) => (name === 'userData' ? `${host().baseUrl}__userdata` : `${host().baseUrl}__${name}`),
  getVersion: () => '45.7.0',
  setName() {},
  setAppUserModelId() {},
  quit() { STATE.quit = true; setTimeout(() => host().finish(), 40); },
  exit() {},
  registerShortcutForWebContents(accel) { STATE.shortcuts.push(accel); return true; },
});
Object.assign(app, makeDispatcher(STATE.appEvents));
app.__events = STATE.appEvents;

const sessionCache = new Map();
function sessionFromPartition(partition) {
  if (sessionCache.has(partition)) return sessionCache.get(partition);
  const s = makeEmitter({
    partition,
    setUserAgent() {},
    getUserAgent: () => 'Mozilla/5.0 Electron/45.7.0',
    setSpellCheckerEnabled() {},
    setPermissionRequestHandler(fn) { s.permissionRequestHandler = fn; },
    setPermissionCheckHandler(fn) { s.permissionCheckHandler = fn; },
    addWordToSpellCheckerDictionary() {},
  });
  sessionCache.set(partition, s);
  STATE.session = s;
  return s;
}

const ipcMain = {
  handle(channel, fn) { STATE.ipcHandlers.set(channel, fn); },
  on(channel, fn) { STATE.ipcListeners.set(channel, fn); },
  removeHandler(channel) { STATE.ipcHandlers.delete(channel); },
};

class Menu {
  constructor() { this.items = []; }
  static buildFromTemplate(items) {
    const m = new Menu();
    m.items = items;
    const collect = (list) => {
      for (const item of list || []) {
        if (item.accelerator) STATE.shortcuts.push(item.accelerator);
        if (item.submenu) collect(item.submenu);
      }
    };
    collect(items);
    return m;
  }
  static setApplicationMenu(menu) { STATE.menu = menu; }
  popup() {}
}

const MOCK = {
  app,
  BrowserWindow,
  WebContentsView,
  Menu,
  clipboard: { writeText: (t) => { STATE.clipboard = t; } },
  dialog: {
    showMessageBoxSync: () => 0, // always "Deny" in the harness
    showMessageBox: () => Promise.resolve({ response: 0 }),
  },
  ipcMain,
  // Only the pieces of `process` the main process reads are provided.
  processEnv: ENV,
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 900 } }),
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1600, height: 900 }, bounds: { x: 0, y: 0, width: 1600, height: 900 } }],
  },
  session: { fromPartition: sessionFromPartition, defaultSession: sessionFromPartition('default') },
  shell: { openPath() {}, showItemInFolder() {} },
  nativeTheme: { themeSource: 'system' },
  protocol: {
    handle(scheme, fn) { STATE.protocolHandlers.set(scheme, fn); },
    registerFileProtocol(scheme, fn) { STATE.protocolHandlers.set(scheme, fn); },
  },
  net: { fetch: (url) => fetch(url) },
};

MOCK.__STATE = STATE;
MOCK.__reset = () => {
  STATE.windows = [];
  STATE.views = [];
  STATE.ipcHandlers = new Map();
  STATE.ipcListeners = new Map();
  STATE.shortcuts = [];
  STATE.quit = false;
};

module.exports = MOCK;
