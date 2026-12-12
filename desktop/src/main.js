'use strict';

/**
 * Vitro — main process.
 *
 * One opaque frameless BrowserWindow. Its own document owns the left rail.
 * Each tab is a WebContentsView pinned exactly to the page rectangle (right of
 * the rail). The command bar is a separate *opaque* WebContentsView that is
 * only as big as the bar itself, and hidden entirely when closed — a view with
 * a transparent background would still swallow clicks over the page.
 *
 * All tab state lives here; the renderers render what they are sent.
 */

const path = require('node:path');
const fs = require('node:fs');
const {
  app, BrowserWindow, WebContentsView, Menu, clipboard, dialog, ipcMain, screen,
  session, shell, nativeTheme, protocol, net,
} = require('electron');

const {
  COLORS, MIN_WIDTH, MIN_HEIGHT, DEFAULT_WIDTH, DEFAULT_HEIGHT, ZOOM_FACTORS, DEFAULT_ZOOM,
} = require('./constants');
const { computeLayout, sameBounds, BAR_HEIGHT, FIND_WIDTH } = require('./layout');
const Store = require('./store');
const { Tab } = require('./tab');
const { accelFor } = require('./keys');

const UI_DIR = path.join(__dirname, '..', 'ui');
const SHARED_DIR = path.join(__dirname, '..', 'assets', 'shared');
const PARTITION = 'persist:vitro';
const HOME_URL = 'vitro://newtab';
const NEWTAB_FILE = path.join(UI_DIR, 'newtab.html');

/* `process.env` is read through one place so the headless harness can inject it. */
const ENV = (typeof process !== 'undefined' && process.env) || (typeof window !== 'undefined' && window.__VITRO_HOST__ && window.__VITRO_HOST__.VITRO_ENV) || {};

const isDev = !app.isPackaged || ENV.VITRO_DEV === '1';
const isSmoke = ENV.VITRO_SMOKE === '1';
/* The new-tab route. Overridable so the smoke test can point it at a local server. */
const HOME_PAGE_URL = ENV.VITRO_HOME_URL || HOME_URL;

/* ------------------------------------------------------------------ */
/* CLI switches                                                        */
/* ------------------------------------------------------------------ */

for (const s of [
  'disable-background-networking',
  'disable-sync',
  'disable-default-apps',
  'disable-domain-reliability',
  'disable-breakpad',
  'disable-component-update',
]) {
  try { app.commandLine.appendSwitch(s); } catch (_) { /* ignore */ }
}
try {
  app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter,OptimizationHints');
} catch (_) { /* ignore */ }

// The smoke test drives the real app over the DevTools protocol. Only enabled
// when the test asks for it, never in a normal launch.
if (ENV.VITRO_SMOKE === '1' && ENV.VITRO_DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', ENV.VITRO_DEBUG_PORT);
  app.commandLine.appendSwitch('remote-allow-origins', '*');
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

const STATE = {
  win: null,
  uiWc: null,          // the window document: rail, tabs, nav, window buttons
  barView: null,       // command bar overlay (opaque, hidden when closed)
  findView: null,      // find bar overlay (opaque, hidden when closed)
  barOpen: false,
  tabs: [],
  activeId: null,
  findOpen: false,
  nextTabId: 1,
  layout: null,
  recentlyClosed: [],
  lastNormalBounds: null,
  ready: false,
};

let store = null;
let quitting = false;
let sharedCore = null;

const core = () => {
  if (!sharedCore) sharedCore = require(path.join(SHARED_DIR, 'js', 'vitro-core.js'));
  return sharedCore;
};

const sendUi = (channel, payload) => {
  const wc = STATE.uiWc;
  if (!wc || wc.isDestroyed()) return;
  try { wc.send(channel, payload); } catch (_) { /* ignore */ }
};

const sendBar = (channel, payload) => {
  const view = STATE.barView;
  if (!view || view.webContents.isDestroyed()) return;
  try { view.webContents.send(channel, payload); } catch (_) { /* ignore */ }
};

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

function persisted() {
  return store ? store.read() : {};
}

function saveSession() {
  if (!store) return;
  const win = STATE.win;
  const tabs = STATE.tabs.map(t => ({ url: t.url || HOME_URL, title: t.title || '' }));
  let bounds = STATE.lastNormalBounds;
  if (win && !win.isDestroyed()) {
    bounds = win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
  }
  store.update(prev => Object.assign({}, prev, {
    session: {
      tabs,
      activeIndex: Math.max(0, STATE.tabs.findIndex(t => t.id === STATE.activeId)),
    },
    window: Object.assign({}, prev.window, bounds ? {
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    } : {}, {
      maximized: Boolean(win && !win.isDestroyed() && win.isMaximized()),
    }),
  }));
}

let saveTimer = null;
function saveSessionDebounced() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { saveSession(); } catch (_) { /* ignore */ } }, 600);
}

/* ------------------------------------------------------------------ */
/* State publishing                                                    */
/* ------------------------------------------------------------------ */

function findTab(id) {
  return STATE.tabs.find(t => t.id === id) || null;
}

function activeTab() {
  return findTab(STATE.activeId);
}

const favicons = require('./favicons');

function tabSummary(t) {
  return {
    id: t.id,
    title: t.title || 'New tab',
    url: t.url === HOME_URL ? 'vitro://newtab' : t.url,
    icon: favicons.urlFor(t.url),
    loading: t.loading,
    canGoBack: t.canGoBack,
    canGoForward: t.canGoForward,
    isActive: t.id === STATE.activeId,
    muted: t.muted,
    audible: t.audible,
  };
}

function buildUiState() {
  const tab = activeTab();
  const win = STATE.win;
  return {
    tabs: STATE.tabs.map(tabSummary),
    activeId: STATE.activeId,
    window: win && !win.isDestroyed() ? {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
      focused: win.isFocused(),
    } : {},
    nav: tab ? {
      url: tab.url === HOME_URL ? 'vitro://newtab' : tab.url,
      title: tab.title || '',
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      loading: tab.loading,
      secure: /^https:/i.test(tab.url || ''),
      zoom: tab.zoom,
      find: tab.find,
    } : null,
    bar: { open: STATE.barOpen },
    downloads: STATE.downloads.slice(-5),
    dev: isDev,
  };
}

let uiQueued = false;
function warmIcon(tab) {
  if (!tab || !tab.url || isInternalUrl(tab.url)) return;
  favicons.ensure(tab.url, net.fetch).then((url) => {
    if (url) publishUi();
  }).catch(() => {});
}

function publishUi() {
  if (uiQueued) return;
  uiQueued = true;
  setImmediate(() => {
    uiQueued = false;
    if (!STATE.ready) return;
    const state = buildUiState();
    sendUi('ui:state', state);
    if (STATE.barOpen) sendBar('bar:state', state);
    if (STATE.findOpen) publishFind();
  });
}

function publishBar() {
  sendBar('bar:state', buildUiState());
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

function applyLayout() {
  const win = STATE.win;
  if (!win || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  const layout = computeLayout({
    width, height, barOpen: STATE.barOpen, barHeight: BAR_HEIGHT, findOpen: STATE.findOpen,
  });
  STATE.layout = layout;

  const tab = activeTab();
  if (tab && tab.view && !tab.view.webContents.isDestroyed()) {
    if (!sameBounds(tab.view.getBounds(), layout.page)) tab.view.setBounds(layout.page);
  }

  const bar = STATE.barView;
  if (bar && !bar.webContents.isDestroyed()) {
    if (layout.bar) {
      if (!sameBounds(bar.getBounds(), layout.bar)) bar.setBounds(layout.bar);
      bar.setVisible(true);
    } else {
      bar.setVisible(false);
      bar.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }

  const find = STATE.findView;
  if (find && !find.webContents.isDestroyed()) {
    if (layout.find) {
      if (!sameBounds(find.getBounds(), layout.find)) find.setBounds(layout.find);
      find.setVisible(true);
    } else {
      find.setVisible(false);
      find.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Command bar                                                         */
/* ------------------------------------------------------------------ */

function createBarView() {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-bar.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      devTools: isDev,
      backgroundThrottling: false,
    },
  });
  view.setBackgroundColor(COLORS.window);
  view.setVisible(false);
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  STATE.win.contentView.addChildView(view);
  STATE.barView = view;
  const url = `file://${path.join(UI_DIR, 'bar.html').replace(/\\/g, '/')}`;
  view.webContents.loadURL(url).catch(() => { /* ignore */ });
  view.webContents.on('did-finish-load', () => { if (STATE.barOpen) publishBar(); });
  view.webContents.on('render-process-gone', () => closeBar());
  return view;
}

function createFindView() {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-find.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      devTools: isDev,
      backgroundThrottling: false,
    },
  });
  view.setBackgroundColor(COLORS.window);
  view.setVisible(false);
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  STATE.win.contentView.addChildView(view);
  STATE.findView = view;
  view.webContents.loadURL(`file://${path.join(UI_DIR, 'find.html').replace(/\\/g, '/')}`).catch(() => {});
  view.webContents.on('did-finish-load', () => { if (STATE.findOpen) publishFind(); });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return view;
}

function publishFind() {
  const view = STATE.findView;
  if (!view || view.webContents.isDestroyed()) return;
  const tab = activeTab();
  try {
    view.webContents.send('find:state', { find: tab ? tab.find : { open: false, text: '', result: null } });
  } catch (_) { /* ignore */ }
}

function openBar(mode) {
  const win = STATE.win;
  if (!win || win.isDestroyed() || !STATE.barView) return;
  const tab = activeTab();
  STATE.barOpen = true;
  applyLayout();
  publishBar();
  sendBar('bar:open', {
    mode: mode || 'url',
    value: tab ? (tab.url === HOME_URL ? '' : tab.url) : '',
  });
  STATE.barView.webContents.focus();
  publishUi();
}

function closeBar() {
  if (!STATE.barOpen) return;
  STATE.barOpen = false;
  applyLayout();
  const tab = activeTab();
  if (tab && tab.view) {
    try { tab.view.webContents.focus(); } catch (_) { /* ignore */ }
  }
  publishUi();
}

function toggleBar() {
  if (STATE.barOpen) closeBar(); else openBar('url');
}

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

function mapHome(url) {
  if (!url) return url;
  if (url === HOME_URL || url === HOME_PAGE_URL) return HOME_PAGE_URL;
  return url;
}

function navigateTab(tab, url) {
  if (!tab || !url) return;
  tab.load(mapHome(url));
  publishUi();
}

function handleInput(raw, opts = {}) {
  const input = String(raw || '').trim();
  if (!input) return;

  const lower = input.toLowerCase();
  if (lower === 'vitro://newtab' || lower === 'about:newtab' || lower === 'vitro://') {
    const tab = activeTab();
    if (tab && !opts.newTab) navigateTab(tab, HOME_URL);
    else addTab({ url: HOME_URL });
    return;
  }
  if (lower.startsWith('vitro://')) {
    // Only the new-tab route exists; anything else is a search for honesty.
    const resolution = core().resolveInput(input, core().mergedBangs(store.bangStore()));
    if (resolution && resolution.url) handleInput(resolution.url, opts);
    return;
  }

  const resolution = core().resolveInput(input, core().mergedBangs(store.bangStore()));
  const url = resolution && resolution.url;
  if (!url) return;

  if (opts.newTab) {
    addTab({ url });
    return;
  }
  const tab = activeTab();
  if (tab) navigateTab(tab, url);
  else addTab({ url });
}

function isInternalUrl(url) {
  return typeof url === 'string' && url.startsWith('vitro://');
}

function resolveMaybeRelative(raw, base) {
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  if (base && /^https?:/i.test(base)) {
    try { return new URL(raw, base).toString(); } catch (_) { /* fall through */ }
  }
  const resolution = core().resolveInput(raw, core().mergedBangs(store.bangStore()));
  return resolution ? resolution.url : null;
}

function handleNewWindow(details, openerTab) {
  if (!details) return { action: 'deny' };
  let url = details.url;
  if (!url || url === 'about:blank' || url.startsWith('about:blank#')) {
    // window.open() with no URL: give the tab the opener's page.
    url = openerTab ? (openerTab.url || HOME_URL) : HOME_URL;
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('about:')) {
    url = resolveMaybeRelative(details.url || '', openerTab ? openerTab.url : null) || HOME_URL;
  }

  // Named window that already exists: load into it instead of making a tab.
  const named = details.frameName;
  if (named && openerTab && openerTab.childWindows.has(named)) {
    const wc = openerTab.childWindows.get(named);
    if (wc && !wc.isDestroyed()) {
      wc.loadURL(url).catch(() => { /* ignore */ });
      return { action: 'deny' };
    }
  }

  const background = details.disposition === 'background-tab';
  const geometry = (typeof details.x === 'number' && typeof details.y === 'number' && details.width)
    ? { x: details.x, y: details.y, width: details.width, height: details.height }
    : null;

  const tab = addTab({ url, background, geometry });
  if (tab && named) tab.childWindows.set(named, tab.view.webContents);
  return { action: 'deny' };
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

function addTab({ url = HOME_URL, background = false, index = null, geometry = null } = {}) {
  const win = STATE.win;
  if (!win || win.isDestroyed()) return null;

  const tab = new Tab({
    id: STATE.nextTabId++,
    url: mapHome(url),
    zoom: DEFAULT_ZOOM,
    partition: PARTITION,
    homeUrl: HOME_URL,
    isDev,
    geometry,
    onStateChange: publishUi,
    onNewWindow: handleNewWindow,
    onContextMenu: (params) => showContextMenu(tab, params),
  });

  tab.view.webContents.data.tabId = tab.id;
  win.contentView.addChildView(tab.view);
  tab.view.setBounds(STATE.layout ? STATE.layout.page : { x: 0, y: 0, width: 0, height: 0 });
  tab.view.setVisible(false);

  const at = index == null ? STATE.tabs.length : Math.max(0, Math.min(index, STATE.tabs.length));
  STATE.tabs.splice(at, 0, tab);

  if (!background || STATE.activeId == null) activateTab(tab.id);
  applyLayout();
  tab.view.webContents.on('did-navigate', () => warmIcon(tab));
  tab.view.webContents.on('did-navigate-in-page', (_e, _url, isMain) => { if (isMain) warmIcon(tab); });
  tab.view.webContents.on('page-title-updated', () => warmIcon(tab));
  publishUi();
  saveSessionDebounced();
  return tab;
}

function detachInactiveViews() {
  for (const t of STATE.tabs) {
    if (!t.view || t.view.webContents.isDestroyed()) continue;
    t.view.setVisible(t.id === STATE.activeId);
  }
}

function activateTab(id, { focus = true } = {}) {
  const tab = findTab(id);
  if (!tab) return;
  STATE.activeId = tab.id;
  if (STATE.findOpen) setTimeout(publishFind, 0);
  detachInactiveViews();
  applyLayout();
  if (focus && !STATE.barOpen) {
    try { tab.view.webContents.focus(); } catch (_) { /* ignore */ }
  }
  publishUi();
  saveSessionDebounced();
}

function closeTab(id) {
  const idx = STATE.tabs.findIndex(t => t.id === id);
  if (idx === -1) return;
  const [tab] = STATE.tabs.splice(idx, 1);
  if (tab.url && !isInternalUrl(tab.url)) {
    STATE.recentlyClosed.push(tab.url);
    if (STATE.recentlyClosed.length > 20) STATE.recentlyClosed.shift();
  }
  tab.dispose();

  const needsNewActive = STATE.activeId === id || !activeTab();
  if (needsNewActive) {
    const next = STATE.tabs[idx] || STATE.tabs[idx - 1] || null;
    STATE.activeId = next ? next.id : null;
  }
  if (STATE.tabs.length === 0) {
    if (!quitting) addTab({ url: HOME_URL });
    return;
  }
  if (needsNewActive) activateTab(STATE.activeId);
  else { detachInactiveViews(); applyLayout(); }
  publishUi();
  saveSessionDebounced();
}

function closeActiveTab() {
  if (STATE.activeId != null) closeTab(STATE.activeId);
}

function reopenClosedTab() {
  const url = STATE.recentlyClosed.pop();
  addTab({ url: url || HOME_URL });
}

function reorderTab(id, toIndex) {
  const from = STATE.tabs.findIndex(t => t.id === id);
  if (from === -1) return;
  const [tab] = STATE.tabs.splice(from, 1);
  const clamped = Math.max(0, Math.min(Math.round(toIndex), STATE.tabs.length));
  STATE.tabs.splice(clamped, 0, tab);
  publishUi();
  saveSessionDebounced();
}

function cycleTab(dir) {
  if (STATE.tabs.length < 2) return;
  const idx = STATE.tabs.findIndex(t => t.id === STATE.activeId);
  const next = (idx + dir + STATE.tabs.length) % STATE.tabs.length;
  activateTab(STATE.tabs[next].id);
}

function moveTab(dir) {
  const idx = STATE.tabs.findIndex(t => t.id === STATE.activeId);
  if (idx === -1) return;
  reorderTab(STATE.activeId, idx + dir);
}

function activateTabByIndex(n) {
  const tab = STATE.tabs[n - 1];
  if (tab) activateTab(tab.id);
}

function activateLastTab() {
  const tab = STATE.tabs[STATE.tabs.length - 1];
  if (tab) activateTab(tab.id);
}

/* ------------------------------------------------------------------ */
/* Zoom / find                                                         */
/* ------------------------------------------------------------------ */

function setZoomForActive(zoom) {
  const tab = activeTab();
  if (!tab) return;
  tab.setZoom(zoom);
  publishUi();
}

function stepZoom(direction) {
  const tab = activeTab();
  if (!tab) return;
  let idx = ZOOM_FACTORS.findIndex(z => Math.abs(z - tab.zoom) < 0.001);
  if (idx === -1) idx = ZOOM_FACTORS.indexOf(DEFAULT_ZOOM);
  const next = Math.max(0, Math.min(ZOOM_FACTORS.length - 1, idx + direction));
  setZoomForActive(ZOOM_FACTORS[next]);
}

function openFind() {
  const tab = activeTab();
  if (!tab || !STATE.findView) return;
  const wasOpen = STATE.findOpen;
  STATE.findOpen = true;
  tab.openFind();
  // The bar takes the top-right corner as its own view, sized to itself only.
  applyLayout();
  STATE.findView.webContents.focus();
  sendFind('find:open', { text: tab.find.text || '' });
  if (!wasOpen) STATE.findView.webContents.send('find:state', { find: tab.find });
  publishUi();
}

function stepFind(direction) {
  const tab = activeTab();
  if (!tab) return;
  tab.stepFind(direction);
}

function closeFind() {
  if (!STATE.findOpen) return;
  STATE.findOpen = false;
  const tab = activeTab();
  if (tab) tab.closeFind();
  applyLayout();
  if (tab && tab.view) {
    try { tab.view.webContents.focus(); } catch (_) { /* ignore */ }
  }
  publishUi();
}

function sendFind(channel, payload) {
  const view = STATE.findView;
  if (!view || view.webContents.isDestroyed()) return;
  try { view.webContents.send(channel, payload); } catch (_) { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* Context menu                                                        */
/* ------------------------------------------------------------------ */

function showContextMenu(tab, params) {
  if (!STATE.win || STATE.win.isDestroyed() || !params) return;
  const wc = tab.view.webContents;
  const items = [];

  if (params.linkURL) {
    items.push(
      { label: 'Open link in new tab', click: () => addTab({ url: params.linkURL }) },
      { label: 'Open link in background tab', click: () => addTab({ url: params.linkURL, background: true }) },
      { label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) },
      { type: 'separator' },
    );
  }
  if (params.misspelledWord) {
    const suggestions = (params.dictionarySuggestions || []).slice(0, 5);
    for (const suggestion of suggestions) {
      items.push({ label: suggestion, click: () => wc.replaceMisspelling(suggestion) });
    }
    if (suggestions.length) items.push({ type: 'separator' });
    items.push({
      label: 'Add to dictionary',
      click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    items.push({ type: 'separator' });
  }
  if (params.isEditable) {
    items.push(
      { role: 'cut', enabled: params.editFlags.canCut },
      { role: 'copy', enabled: params.editFlags.canCopy },
      { role: 'paste', enabled: params.editFlags.canPaste },
      { role: 'selectAll', enabled: params.editFlags.canSelectAll },
      { type: 'separator' },
    );
  } else if (params.selectionText) {
    items.push({ role: 'copy' }, { type: 'separator' });
  }
  items.push(
    { label: 'Back', enabled: tab.canGoBack, click: () => tab.goBack() },
    { label: 'Forward', enabled: tab.canGoForward, click: () => tab.goForward() },
    { label: 'Reload', click: () => tab.reload() },
    { type: 'separator' },
    { label: 'Save page as…', click: () => wc.downloadURL(tab.url) },
  );
  if (isDev) {
    items.push({ label: 'Inspect element', click: () => wc.inspectElement(params.x, params.y) });
  }
  Menu.buildFromTemplate(items).popup({ window: STATE.win });
}

/* ------------------------------------------------------------------ */
/* Session: permissions, downloads, ad blocking                        */
/* ------------------------------------------------------------------ */

const DOWNLOADS = [];
Object.defineProperty(STATE, 'downloads', { get: () => DOWNLOADS });

const SESSION_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);

function installPermissionHandlers(sess) {
  sess.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (SESSION_PERMISSIONS.has(permission)) return callback(true);
    let origin = 'This site';
    try {
      origin = new URL((details && details.requestingUrl) || wc.getURL()).host;
    } catch (_) { /* keep default */ }
    const opts = {
      type: 'question',
      buttons: ['Deny', 'Allow'],
      defaultId: 0,
      cancelId: 0,
      title: 'Vitro',
      message: `Allow ${permission.replace(/-/g, ' ')}?`,
      detail: `${origin} is asking for permission. Your choice is remembered for this page only.`,
      noLink: true,
    };
    const win = STATE.win && !STATE.win.isDestroyed() ? STATE.win : undefined;
    const answer = win ? dialog.showMessageBoxSync(win, opts) : dialog.showMessageBoxSync(opts);
    callback(answer === 1);
  });
  // Anything checked outside an explicit request is denied.
  sess.setPermissionCheckHandler((_wc, permission) => SESSION_PERMISSIONS.has(permission));
}

function uniquePath(target) {
  if (!fs.existsSync(target)) return target;
  const dir = path.dirname(target);
  const ext = path.extname(target);
  const base = path.basename(target, ext);
  for (let i = 1; i < 1000; i++) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return target;
}

function installDownloadHandling(sess) {
  sess.on('will-download', (_event, item) => {
    let savePath = '';
    try {
      savePath = uniquePath(path.join(app.getPath('downloads'), item.getFilename() || 'download'));
      item.setSavePath(savePath);
    } catch (_) { savePath = ''; }

    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      filename: item.getFilename(),
      savePath,
      received: 0,
      total: item.getTotalBytes(),
      state: 'progressing',
    };
    DOWNLOADS.push(record);
    publishUi();

    item.on('updated', (_e, state) => {
      record.state = state;
      record.received = item.getReceivedBytes();
      record.total = item.getTotalBytes();
      publishUi();
    });
    item.once('done', (_e, state) => {
      record.state = state;
      record.received = item.getReceivedBytes();
      record.savePath = item.getSavePath() || savePath;
      publishUi();
    });
  });
}

async function installAdBlocker(sess) {
  if (ENV.VITRO_NO_ADBLOCK === '1') return;
  try {
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    const fetchFn = require('cross-fetch');
    const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetchFn);
    blocker.enableBlockingInSession(sess);
  } catch (err) {
    console.warn('[vitro] ad blocking unavailable:', err && err.message);
  }
}

/* ------------------------------------------------------------------ */
/* Shortcuts                                                           */
/* ------------------------------------------------------------------ */

function toggleDevTools() {
  const tab = activeTab();
  if (!tab || !isDev) return;
  const wc = tab.view.webContents;
  if (wc.isDevToolsOpened()) wc.closeDevTools();
  else wc.openDevTools({ mode: 'detach' });
}

function toggleFullScreen() {
  if (!STATE.win || STATE.win.isDestroyed()) return;
  STATE.win.setFullScreen(!STATE.win.isFullScreen());
}

function shortcutTable() {
  return [
    { accel: 'Ctrl+T', label: 'New tab', run: () => addTab({ url: HOME_URL }) },
    { accel: 'Ctrl+W', label: 'Close tab', run: closeActiveTab },
    { accel: 'Ctrl+Shift+T', label: 'Reopen closed tab', run: reopenClosedTab },
    { accel: 'Ctrl+L', label: 'Focus address bar', run: () => openOrFocusBar('url') },
    { accel: 'Ctrl+K', label: 'Focus address bar', run: () => openOrFocusBar('url') },
    { accel: 'Ctrl+F', label: 'Find in page', run: openFind },
    { accel: 'Ctrl+R', label: 'Reload', run: () => { const t = activeTab(); if (t) t.reload(); } },
    { accel: 'Ctrl+Shift+R', label: 'Reload ignoring cache', run: () => { const t = activeTab(); if (t) t.reloadIgnoringCache(); } },
    { accel: 'Ctrl+=', label: 'Zoom in', run: () => stepZoom(1) },
    { accel: 'Ctrl+-', label: 'Zoom out', run: () => stepZoom(-1) },
    { accel: 'Ctrl+0', label: 'Actual size', run: () => setZoomForActive(DEFAULT_ZOOM) },
    { accel: 'Ctrl+Tab', label: 'Next tab', run: () => cycleTab(1), macAccel: 'CmdOrCtrl+Alt+Right' },
    { accel: 'Ctrl+Shift+Tab', label: 'Previous tab', run: () => cycleTab(-1), macAccel: 'CmdOrCtrl+Alt+Left' },
    { accel: 'Ctrl+Shift+]', label: 'Next tab', run: () => cycleTab(1) },
    { accel: 'Ctrl+Shift+[', label: 'Previous tab', run: () => cycleTab(-1) },
    { accel: 'Ctrl+Shift+PgUp', label: 'Move tab left', run: () => moveTab(-1) },
    { accel: 'Ctrl+Shift+PgDown', label: 'Move tab right', run: () => moveTab(1) },
    { accel: 'Alt+Left', label: 'Back', run: () => { const t = activeTab(); if (t) t.goBack(); } },
    { accel: 'Alt+Right', label: 'Forward', run: () => { const t = activeTab(); if (t) t.goForward(); } },
    { accel: 'F5', label: 'Reload page', run: () => { const t = activeTab(); if (t) t.reload(); } },
    { accel: 'F11', label: 'Full screen', run: toggleFullScreen },
    { accel: 'F12', label: 'Developer tools', run: toggleDevTools, dev: true },
    { accel: 'Ctrl+Shift+I', label: 'Developer tools', run: toggleDevTools, dev: true },
    { accel: 'Ctrl+1', label: 'Tab 1', run: () => activateTabByIndex(1) },
    { accel: 'Ctrl+2', label: 'Tab 2', run: () => activateTabByIndex(2) },
    { accel: 'Ctrl+3', label: 'Tab 3', run: () => activateTabByIndex(3) },
    { accel: 'Ctrl+4', label: 'Tab 4', run: () => activateTabByIndex(4) },
    { accel: 'Ctrl+5', label: 'Tab 5', run: () => activateTabByIndex(5) },
    { accel: 'Ctrl+6', label: 'Tab 6', run: () => activateTabByIndex(6) },
    { accel: 'Ctrl+7', label: 'Tab 7', run: () => activateTabByIndex(7) },
    { accel: 'Ctrl+8', label: 'Tab 8', run: () => activateTabByIndex(8) },
    { accel: 'Ctrl+9', label: 'Last tab', run: activateLastTab },
  ];
}

/**
 * Shortcuts are registered twice on purpose:
 *
 *  1. as hidden application-menu accelerators — Electron routes these to the
 *     focused WebContents, which is what makes them work while a page has
 *     focus (the old build could not do this);
 *  2. as a `before-input-event` fallback for keys a page might swallow.
 *
 * `runAction` de-duplicates, so one key press never runs an action twice.
 */
let lastRun = { accel: '', at: 0 };

function runAction(accel, entry) {
  const now = Date.now();
  if (lastRun.accel === accel && now - lastRun.at < 120) return;
  lastRun = { accel, at: now };
  try { entry.run(); } catch (err) { console.warn('[vitro] shortcut failed', accel, err && err.message); }
}

const MENU_KEYS = {
  Ctrl: 'CmdOrCtrl',
};

function toElectronAccel(accel) {
  return accel
    .split('+')
    .map(part => (MENU_KEYS[part] ? MENU_KEYS[part] : part))
    .join('+')
    .replace(/\+PgUp$/, '+PageUp')
    .replace(/\+PgDown$/, '+PageDown')
    .replace(/\+=/, '+Plus')
    .replace(/\+Return$/, '+Enter');
}

function menuAccelFor(entry) {
  if (process.platform === 'darwin' && entry.macAccel) return entry.macAccel;
  return toElectronAccel(entry.accel);
}

function buildAppMenu() {
  const items = shortcutTable()
    .filter(entry => !entry.dev || isDev)
    .map(entry => ({
      label: entry.label || entry.accel,
      accelerator: menuAccelFor(entry),
      click: () => runAction(entry.accel, entry),
    }));
  const template = process.platform === 'darwin'
    ? [{ role: 'appMenu' }, { label: 'Navigate', submenu: items }, { role: 'editMenu' }, { role: 'windowMenu' }]
    : [{ label: 'Navigate', submenu: items }];
  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } catch (err) {
    console.warn('[vitro] could not install the shortcut menu:', err && err.message);
  }
}

function openOrFocusBar(mode) {
  if (STATE.barOpen) {
    sendBar('bar:open', { mode: mode || 'url', value: activeTab() ? activeTab().url : '' });
    STATE.barView.webContents.focus();
    return;
  }
  openBar(mode);
}

let inputFallbackInstalled = false;
function installInputFallback() {
  if (inputFallbackInstalled) return;
  inputFallbackInstalled = true;
  app.on('web-contents-created', (_event, wc) => {
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const accel = accelFor(input);
      if (!accel) return;
      const match = shortcutTable().find(s => s.accel === accel && (!s.dev || isDev));
      if (!match) return;
      // Overlays handle their own Escape / Enter / arrows.
      if (STATE.barOpen && accel === 'Escape') return;
      if (STATE.findOpen && accel === 'Escape') return;
      event.preventDefault();
      runAction(match.accel, match);
    });
  });
}

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

function sanitizeBounds(saved) {
  const fallback = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  if (!saved || typeof saved !== 'object') return fallback;
  const width = Math.max(MIN_WIDTH, Math.min(6000, Math.round(Number(saved.width)) || DEFAULT_WIDTH));
  const height = Math.max(MIN_HEIGHT, Math.min(4000, Math.round(Number(saved.height)) || DEFAULT_HEIGHT));
  const result = { width, height };
  if (typeof saved.x === 'number' && typeof saved.y === 'number') {
    const visible = screen.getAllDisplays().some((display) => {
      const area = display.workArea;
      return saved.x + 120 > area.x && saved.y + 80 > area.y
        && saved.x < area.x + area.width - 120 && saved.y < area.y + area.height - 60;
    });
    if (visible) { result.x = saved.x; result.y = saved.y; }
  }
  return result;
}

function createWindow() {
  const saved = persisted();
  const bounds = sanitizeBounds(saved.window);

  const win = new BrowserWindow(Object.assign(
    {
      width: bounds.width,
      height: bounds.height,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      frame: false,
      transparent: false,
      backgroundColor: COLORS.window,
      show: false,
      title: 'Vitro',
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 12, y: 20 },
    },
    bounds.x != null ? { x: bounds.x, y: bounds.y } : {},
    {
      webPreferences: {
        preload: path.join(__dirname, 'preload-ui.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false,
        devTools: isDev,
        backgroundThrottling: false,
      },
    },
  ));

  STATE.win = win;
  STATE.uiWc = win.webContents;
  STATE.lastNormalBounds = win.getBounds();

  try { Menu.setApplicationMenu(null); } catch (_) { /* ignore */ }
  try { win.setMenuBarVisibility(false); } catch (_) { /* ignore */ }

  win.loadURL(`file://${path.join(UI_DIR, 'index.html').replace(/\\/g, '/')}`).catch(() => { /* ignore */ });

  win.webContents.on('did-finish-load', () => {
    STATE.ready = true;
    applyLayout();
    publishUi();
  });

  win.webContents.setWindowOpenHandler((details) => {
    const url = resolveMaybeRelative(details.url, null);
    if (url) addTab({ url });
    return { action: 'deny' };
  });


  createBarView();
  createFindView();

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.show();
    if (saved.window && saved.window.maximized) win.maximize();
    applyLayout();
    restoreSession(saved.session);
    win.focus();

    // Smoke test: open straight to the address bar so typing can be checked
    // without synthesising a global shortcut.
    if (isSmoke) setTimeout(() => openOrFocusBar('url'), 900);
  });

  const remember = () => {
    if (!win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) {
      STATE.lastNormalBounds = win.getBounds();
    }
  };

  win.on('resize', () => { remember(); applyLayout(); publishUi(); saveSessionDebounced(); });
  win.on('move', () => { remember(); saveSessionDebounced(); });
  win.on('maximize', () => { applyLayout(); publishUi(); saveSessionDebounced(); });
  win.on('unmaximize', () => { applyLayout(); publishUi(); saveSessionDebounced(); });
  win.on('enter-full-screen', () => { applyLayout(); publishUi(); });
  win.on('leave-full-screen', () => { applyLayout(); publishUi(); });
  win.on('focus', publishUi);
  win.on('blur', publishUi);

  win.on('close', (event) => {
    if (quitting) return;
    saveSession();
    event.preventDefault();
    quitting = true;
    STATE.ready = false;
    for (const t of STATE.tabs.slice()) t.dispose();
    STATE.tabs = [];
    app.quit();
  });

  win.on('closed', () => {
    STATE.win = null;
    STATE.uiWc = null;
  });

  win.on('session-end', () => { try { saveSession(); } catch (_) { /* ignore */ } });

  // Register the global accelerator table for this window's contents.
  buildAppMenu();
  return win;
}

function restoreSession(sessionState) {
  const list = sessionState && Array.isArray(sessionState.tabs) ? sessionState.tabs : [];
  const usable = list.filter(t => t && typeof t.url === 'string' && !isInternalUrl(t.url)).slice(0, 40);
  if (!usable.length) {
    addTab({ url: HOME_URL });
    return;
  }
  for (const entry of usable) addTab({ url: mapHome(entry.url), background: true });
  const index = Math.max(0, Math.min(Number(sessionState.activeIndex) || 0, STATE.tabs.length - 1));
  activateTab(STATE.tabs[index].id);
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  const fromUi = (event) => STATE.uiWc && event.sender === STATE.uiWc;
  const fromBar = (event) => STATE.barView && event.sender === STATE.barView.webContents;
  const fromFind = (event) => STATE.findView && event.sender === STATE.findView.webContents;
  const allowed = (event) => fromUi(event) || fromBar(event);

  ipcMain.handle('ui:get-state', (event) => (allowed(event) ? buildUiState() : null));
  ipcMain.handle('ui:test-bounds', (event) => {
    if (!allowed(event) || ENV.VITRO_SMOKE !== '1') return null;
    const tab = activeTab();
    const win = STATE.win;
    return {
      tabs: STATE.tabs.length,
      activeId: STATE.activeId,
      windowContentSize: win && !win.isDestroyed() ? win.getContentSize() : null,
      bounds: tab && tab.view ? tab.view.getBounds() : null,
      visible: tab && tab.view ? tab.view.getVisible() : false,
      barVisible: STATE.barView ? STATE.barView.getVisible() : false,
      barBounds: STATE.barView ? STATE.barView.getBounds() : null,
      layout: STATE.layout,
    };
  });
  ipcMain.handle('ui:resolve', (event, input) => {
    if (!allowed(event)) return null;
    return core().resolveInput(String(input || ''), core().mergedBangs(store.bangStore()));
  });

  ipcMain.on('tab:new', (event, payload) => {
    if (!allowed(event)) return;
    if (payload && typeof payload.url === 'string') addTab({ url: payload.url });
    else addTab({ url: HOME_URL });
  });
  ipcMain.on('tab:close', (event, id) => {
    if (!allowed(event)) return;
    closeTab(typeof id === 'number' ? id : STATE.activeId);
  });
  ipcMain.on('tab:activate', (event, id) => {
    if (!allowed(event)) return;
    if (typeof id === 'number') activateTab(id);
  });
  ipcMain.on('tab:reorder', (event, payload) => {
    if (!fromUi(event) || !payload) return;
    if (typeof payload.id === 'number' && typeof payload.toIndex === 'number') {
      reorderTab(payload.id, payload.toIndex);
    }
  });
  ipcMain.on('tab:move', (event, dir) => {
    if (!fromUi(event)) return;
    moveTab(dir > 0 ? 1 : -1);
  });
  ipcMain.on('tab:reopen', (event) => { if (fromUi(event)) reopenClosedTab(); });

  ipcMain.on('nav:back', (event) => { if (fromUi(event)) { const t = activeTab(); if (t) t.goBack(); } });
  ipcMain.on('nav:forward', (event) => { if (fromUi(event)) { const t = activeTab(); if (t) t.goForward(); } });
  ipcMain.on('nav:reload', (event) => { if (fromUi(event)) { const t = activeTab(); if (t) t.reload(); } });
  ipcMain.on('nav:stop', (event) => { if (fromUi(event)) { const t = activeTab(); if (t) t.stop(); } });
  ipcMain.on('nav:home', (event) => { if (fromUi(event)) { const t = activeTab(); if (t) navigateTab(t, HOME_URL); } });

  ipcMain.on('bar:open', (event, mode) => { if (fromUi(event)) openOrFocusBar(mode); });
  ipcMain.on('bar:close', (event) => { if (fromBar(event)) closeBar(); });
  ipcMain.on('bar:submit', (event, payload) => {
    if (!fromBar(event)) return;
    const value = payload && typeof payload.value === 'string' ? payload.value : '';
    const newTab = Boolean(payload && payload.newTab);
    closeBar();
    handleInput(value, { newTab });
  });
  ipcMain.handle('bar:complete', (event, input) => {
    if (!fromBar(event)) return null;
    const text = String(input || '').trim();
    if (!text) return null;
    if (text.startsWith('!')) {
      const parsed = core().parseInput(text);
      return parsed.bang && !parsed.query ? (core().quickLaunchUrl(parsed.bang) || null) : null;
    }
    const resolution = core().resolveInput(text, core().mergedBangs(store.bangStore()));
    return resolution && resolution.kind !== 'search' ? resolution.url : null;
  });

  ipcMain.on('find:open', (event) => { if (fromUi(event)) openFind(); });
  ipcMain.on('find:step', (event, dir) => { if (allowed(event) || fromFind(event)) stepFind(dir > 0 ? 1 : -1); });
  ipcMain.on('find:close', (event) => { if (allowed(event) || fromFind(event)) closeFind(); });
  ipcMain.on('find:blur', (event) => { if (fromFind(event)) closeFind(); });
  ipcMain.on('find:query', (event, text) => {
    if (!fromFind(event) && !fromUi(event)) return;
    const tab = activeTab();
    if (tab) tab.findInPage(String(text || ''));
  });

  ipcMain.on('zoom:step', (event, dir) => { if (fromUi(event)) stepZoom(dir > 0 ? 1 : -1); });
  ipcMain.on('zoom:reset', (event) => { if (fromUi(event)) setZoomForActive(DEFAULT_ZOOM); });

  ipcMain.on('window:minimize', (event) => { if (fromUi(event) && STATE.win) STATE.win.minimize(); });
  ipcMain.on('window:maximize', (event) => {
    if (!fromUi(event) || !STATE.win) return;
    if (STATE.win.isMaximized()) STATE.win.unmaximize(); else STATE.win.maximize();
  });
  ipcMain.on('window:close', (event) => { if (fromUi(event) && STATE.win) STATE.win.close(); });
  ipcMain.on('window:fullscreen', (event) => { if (fromUi(event)) toggleFullScreen(); });

  ipcMain.on('downloads:open', (event, savePath) => {
    if (!fromUi(event)) return;
    try {
      if (typeof savePath === 'string' && savePath) shell.showItemInFolder(savePath);
      else shell.openPath(app.getPath('downloads'));
    } catch (_) { /* ignore */ }
  });
  ipcMain.on('devtools:toggle', (event) => { if (fromUi(event)) toggleDevTools(); });
}

/* ------------------------------------------------------------------ */
/* App lifecycle                                                       */
/* ------------------------------------------------------------------ */

function configureSession(sess) {
  const ua = sess.getUserAgent()
    .replace(/\sElectron\/[^\s]+/g, '')
    .replace(/\sVitro\/[^\s]+/g, '');
  sess.setUserAgent(ua);
  try { sess.setSpellCheckerEnabled(true); } catch (_) { /* ignore */ }
  installPermissionHandlers(sess);
  installDownloadHandling(sess);
  return sess;
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  try { saveSession(); } catch (_) { /* ignore */ }
  if (STATE.smokeServer && STATE.smokeServer.close) STATE.smokeServer.close();
});

app.on('web-contents-created', (_event, wc) => {
  wc.setWindowOpenHandler((details) => {
    // Views install their own handler in Tab; this is the net for anything else.
    if (STATE.uiWc && wc === STATE.uiWc) return { action: 'deny' };
    if (STATE.barView && wc === STATE.barView.webContents) return { action: 'deny' };
    return { action: 'deny' };
  });
});

async function startSmokeFixture() {
  if (!isSmoke || typeof require !== 'function') return;
  try {
    const site = require('../test/fixtures/site');
    const server = await site.start();
    STATE.smokeServer = server;
    console.log('[vitro] smoke fixture listening on', server.origin);
  } catch (err) {
    console.warn('[vitro] smoke fixture failed:', err && err.message);
  }
}

/**
 * `vitro://` serves the new-tab page; `vitro-asset://` is a narrow, read-only
 * file handler used by the UI for cached favicons (CSP-safe, no http images).
 */
function registerAssetProtocol() {
  favicons.setCacheDir(path.join(app.getPath('userData'), 'favicons'));
  try {
    protocol.handle('vitro-asset', (request) => {
      const name = String(request.url || '').replace(/^vitro-asset:\/\//i, '').replace(/[?#].*$/, '');
      if (!/^[a-z0-9._-]+\.(ico|png|jpg|jpeg|svg|webp)$/i.test(name)) {
        return new Response('Not found', { status: 404 });
      }
      const file = path.join(ICON_DIR, name);
      if (!fs.existsSync(file)) return new Response('Not found', { status: 404 });
      return net.fetch('file://' + file.split(path.sep).join('/'));
    });
  } catch (err) {
    console.warn('[vitro] could not register asset protocol:', err && err.message);
  }
}

function registerNewTabProtocol(sess) {
  try {
    protocol.handle('vitro', (request) => {
      const target = String(request.url || '').replace(/^vitro:\/\//i, '').replace(/[?#].*$/, '');
      if (target === '' || target === 'newtab') {
        return net.fetch('file://' + NEWTAB_FILE.split(path.sep).join('/'));
      }
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    });
  } catch (err) {
    console.warn('[vitro] could not register vitro:// protocol:', err && err.message);
  }
  void sess;
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  app.setName('Vitro');
  if (process.platform !== 'darwin') {
    try { app.setAppUserModelId('com.vitro.browser'); } catch (_) { /* ignore */ }
  }

  store = new Store(path.join(app.getPath('userData'), 'vitro-state.json'));

  // Tab renderer crashes are already surfaced per tab; this catches the rest.
  app.on('render-process-gone', (_event, wc, details) => {
    if (wc !== (STATE.uiWc || null) && wc !== (STATE.barView && STATE.barView.webContents)) return;
    console.error('[vitro] shell renderer gone:', details && details.reason);
  });
  app.on('child-process-gone', (_event, details) => {
    console.error('[vitro] child process gone:', details && details.type, details && details.reason);
  });

  const sess = configureSession(session.fromPartition(PARTITION));
  registerNewTabProtocol(sess);
  registerAssetProtocol();
  await startSmokeFixture();

  registerIpc();
  installInputFallback();
  const win = createWindow();

  // Ad blocking loads its lists in the background; the window never waits for it.
  if (ENV.VITRO_NO_ADBLOCK !== '1') installAdBlocker(sess).catch(() => {});

  if (ENV.VITRO_TEST_HOOKS === '1') {
    try {
      // eslint-disable-next-line global-require
      require('./test-hooks').install({ STATE, win, addTab, closeTab, activateTab, openBar, closeBar, handleInput });
    } catch (err) {
      console.warn('[vitro] test hooks unavailable:', err && err.message);
    }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else if (STATE.win && !STATE.win.isDestroyed()) STATE.win.show();
  });
}).catch((err) => {
  console.error('[vitro] startup failed:', err);
  app.quit();
});

process.on('uncaughtException', (err) => {
  console.error('[vitro] uncaught exception:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('[vitro] unhandled rejection:', err);
});

module.exports = {
  __testing: {
    STATE, computeLayout, shortcutTable, buildUiState, toElectronAccel, menuAccelFor,
  },
};
