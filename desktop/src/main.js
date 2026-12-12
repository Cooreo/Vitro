'use strict';

/**
 * Vitro — Desktop Shell (Electron)
 * =================================
 * One frameless, transparent Chrome/web-view pipeline:
 *
 *   shell window (transparent) — glass launcher (stage 1) → blob (stage 2)
 *                              → shell chrome (stage 3: bezel + tab strip + pill)
 *   page window  (transparent) — hosts the pre-warmed WebContentsView
 *
 * State lives in-memory; restored across launches from userData/window-state.json.
 */

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, WebContentsView, session, ipcMain } = require('electron');

const SHARED_DIR = path.join(__dirname, '..', 'assets', 'shared');
const CORE = require(path.join(SHARED_DIR, 'js', 'vitro-core.js'));

const STATE_PATH = () => path.join(app.getPath('userData'), 'window-state.json');
const DEFAULT_BOUNDS = { width: 1180, height: 780 };
const FAILSAFE_MS = 2_500;
const IDLE_HIBERNATE_MS = 90_000;

/* --------------------------- CLI flags ---------------------------------- */

for (const s of [
  'disable-background-networking',
  'disable-sync',
  'disable-breakpad',
  'enable-gpu-rasterization',
  'enable-zero-copy',
  'disable-translate',
  'disable-default-apps',
  'disable-domain-reliability',
]) {
  try { app.commandLine.appendSwitch(s); } catch (_) { /* ignore */ }
}
app.commandLine.appendSwitch('disable-features', 'TranslateUI,MediaRouter');

/* --------------------------- state -------------------------------------- */

const mainSettings = { adBlock: true, hibernate: true };

const STATE = {
  shellWindow: null,
  pageWindow: null,
  stage: 'launcher', // launcher | loading | shell
  tabs: [],          // [{ id, url, title, view, idleTimer }]
  activeTabId: null,
  pendingTint: null,
  failsafeTimer: null,
  idleTimer: null,
  hibernated: false,
  didFinishDuringSubmit: false,
  tabSeq: 1,
};

function readState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH(), 'utf8'));
    if (parsed && typeof parsed.width === 'number' && typeof parsed.height === 'number') return parsed;
  } catch (_) { /* corrupt or missing */ }
  return null;
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_PATH()), { recursive: true });
    fs.writeFileSync(STATE_PATH(), JSON.stringify(state, null, 2));
  } catch (e) {
    console.error('[vitro] failed to persist window state:', e.message);
  }
}

let saveTimer = null;
function saveStateDebounced() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!STATE.pageWindow || STATE.pageWindow.isDestroyed()) return;
    const b = STATE.pageWindow.getBounds();
    writeState({ width: b.width, height: b.height, x: b.x, y: b.y });
  }, 600);
}

function restoreBounds() {
  const s = readState();
  if (s && s.width >= 640 && s.height >= 460 && s.width <= 4000 && s.height <= 2600) return s;
  return Object.assign({}, DEFAULT_BOUNDS);
}

/* --------------------------- windows ------------------------------------- */

function createShellWindow() {
  STATE.shellWindow = new BrowserWindow({
    width: 560,
    height: 680,
    frame: false,
    transparent: true,
    movable: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    show: false,
    center: true,
    titleBarStyle: 'hidden',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: false,
    },
  });
  STATE.shellWindow.loadFile(path.join(SHARED_DIR, 'web', 'newtab.html'));
  const shell = STATE.shellWindow;
  shell.once('ready-to-show', () => shell.show());
  shell.on('closed', () => { STATE.shellWindow = null; });
}

function createPageWindow() {
  if (STATE.pageWindow && !STATE.pageWindow.isDestroyed()) return STATE.pageWindow;
  const b = restoreBounds();
  let x = b.x;
  let y = b.y;
  if (x === undefined || y === undefined) {
    const display = app.getPrimaryDisplay().workArea;
    x = Math.round(display.x + (display.width - b.width) / 2);
    y = Math.round(display.y + (display.height - b.height) / 2);
  }
  STATE.pageWindow = new BrowserWindow({
    x, y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    show: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#00000000',
    webPreferences: {
      backgroundThrottling: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: false,
      allowRunningInsecureContent: false,
    },
  });
  const win = STATE.pageWindow;
  win.once('closed', () => { STATE.pageWindow = null; });
  win.on('resize', () => { syncBounds(); saveStateDebounced(); });
  win.on('move', () => { syncBounds(); saveStateDebounced(); });
  return win;
}

function syncBounds() {
  const page = STATE.pageWindow;
  const shell = STATE.shellWindow;
  if (!page || page.isDestroyed() || !shell || shell.isDestroyed()) return;
  const b = page.getBounds();
  const s = shell.getBounds();
  if (b.width !== s.width || b.height !== s.height || b.x !== s.x || b.y !== s.y) {
    shell.setBounds(b);
  }
}

function destroyViewForTab(tab) {
  if (!tab || !tab.view || tab.view.webContents.isDestroyed()) { if (tab) tab.view = null; return; }
  try {
    if (STATE.pageWindow && !STATE.pageWindow.isDestroyed()) {
      STATE.pageWindow.contentView.removeChildView(tab.view);
    }
  } catch (_) { /* ignore */ }
  try { tab.view.webContents.destroy(); } catch (_) { /* ignore */ }
  tab.view = null;
}

function destroyAllViews() {
  for (const tab of STATE.tabs) destroyViewForTab(tab);
}

function sendShell(name, payload) {
  const shell = STATE.shellWindow;
  if (!shell || shell.isDestroyed()) return;
  try { shell.webContents.send(name, payload || {}); } catch (_) { /* ignore */ }
}

function syncTabsToShell() {
  const payload = STATE.tabs.map(t => ({
    id: t.id,
    title: t.title || '',
    url: t.url || '',
    active: t.id === STATE.activeTabId,
    hibernated: !t.view,
  }));
  sendShell('vitro:tabs-changed', payload);
}

/* --------------------------- page loading ------------------------------- */

function captureBezelTint(view) {
  try {
    const img = view.webContents.capturePage();
    if (!img || img.isEmpty()) return null;
    const size = img.getSize();
    const w = size.width, h = size.height;
    if (!w || !h) return null;
    const bitmap = img.toBitmap();
    if (!bitmap || !bitmap.length) return null;
    let r = 0, g = 0, b = 0, n = 0;
    const total = w * h;
    const stride = Math.max(1, Math.floor(total / 3500));
    for (let i = 0; i < bitmap.length; i += 3 * stride) {
      r += bitmap[i]; g += bitmap[i + 1]; b += bitmap[i + 2]; n++;
    }
    if (!n) return null;
    return `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})`;
  } catch (_) { return null; }
}

function finalizeShell() {
  if (STATE.stage !== 'loading') return;
  STATE.stage = 'shell';
  clearTimeout(STATE.failsafeTimer);
  STATE.failsafeTimer = null;

  const page = STATE.pageWindow;
  if (page && !page.isDestroyed()) {
    if (!page.isVisible()) page.show();
    syncBounds();
  }
  const shell = STATE.shellWindow;
  if (shell && !shell.isDestroyed()) {
    // shell stays in front, but non-interactive areas let clicks pass through
    shell.setIgnoreMouseEvents(true, { forward: true });
    shell.moveTop();
  }
  if (STATE.pendingTint) {
    sendShell('vitro:tint', { tint: STATE.pendingTint });
    STATE.pendingTint = null;
  }
  const active = STATE.tabs.find(t => t.id === STATE.activeTabId);
  if (active && active.view && !active.view.webContents.isDestroyed()) {
    try { active.title = active.view.webContents.getTitle(); } catch (_) { /* ignore */ }
  }
  sendShell('vitro:stage', { stage: 3 });
  syncTabsToShell();
  armHibernationTimer();
}

function attachViewEvents(view, tab) {
  view.webContents.on('did-finish-load', () => {
    if (STATE.stage !== 'loading' || tab.id !== STATE.activeTabId) return;
    STATE.didFinishDuringSubmit = true;
    const tint = captureBezelTint(view);
    if (tint) STATE.pendingTint = tint;
    finalizeShell();
  });
  view.webContents.on('page-title-updated', () => {
    const t = STATE.tabs.find(x => x.id === tab.id);
    if (t) t.title = view.webContents.getTitle();
    syncTabsToShell();
  });
  view.webContents.on('destroyed', () => {
    const t = STATE.tabs.find(x => x.id === tab.id);
    if (t) t.view = null;
  });
}

function startLoading(resolution) {
  STATE.tabSeq += 1;
  const tab = { id: STATE.tabSeq, url: resolution.url, title: '', view: null };
  STATE.tabs.push(tab);
  STATE.activeTabId = tab.id;
  STATE.stage = 'loading';
  STATE.pendingTint = null;
  STATE.didFinishDuringSubmit = false;
  STATE.hibernated = false;

  clearTimeout(STATE.idleTimer);
  clearTimeout(STATE.failsafeTimer);

  const page = createPageWindow();
  const view = new WebContentsView({
    webPreferences: {
      partition: 'persist:vitro',
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      nodeIntegration: false,
      backgroundThrottling: true,
    },
  });
  tab.view = view;
  page.contentView.addChildView(view);
  attachViewEvents(view, tab);

  STATE.failsafeTimer = setTimeout(() => finalizeShell(), FAILSAFE_MS);

  try {
    view.webContents.loadURL(resolution.url).catch((e) => {
      console.warn('[vitro] loadURL failed:', e && e.message);
    });
  } catch (e) {
    console.warn('[vitro] loadURL threw:', e && e.message);
  }

  sendShell('vitro:stage', { stage: 2 });
  syncTabsToShell();
  return tab;
}

/* --------------------------- hibernation -------------------------------- */

function armHibernationTimer() {
  clearTimeout(STATE.idleTimer);
  if (!mainSettings.hibernate) return;
  STATE.idleTimer = setTimeout(() => hibernateActiveView(), IDLE_HIBERNATE_MS);
}

function hibernateActiveView() {
  const tab = STATE.tabs.find(t => t.id === STATE.activeTabId);
  if (!tab || !tab.view || tab.view.webContents.isDestroyed()) return;
  STATE.hibernated = true;
  try { tab.view.webContents.setAudioMuted(true); } catch (_) { /* ignore */ }
  try { tab.view.webContents.stop(); } catch (_) { /* ignore */ }
  destroyViewForTab(tab);
}

function awakenActiveView() {
  clearTimeout(STATE.idleTimer);
  if (STATE.hibernated) STATE.hibernated = false;
  const tab = STATE.tabs.find(t => t.id === STATE.activeTabId);
  if (!tab || !tab.url) return;
  if (tab.view && !tab.view.webContents.isDestroyed()) {
    try { tab.view.webContents.setAudioMuted(false); } catch (_) { /* ignore */ }
    armHibernationTimer();
    return;
  }
  const page = STATE.pageWindow;
  if (!page || page.isDestroyed()) return;
  const view = new WebContentsView({
    webPreferences: {
      partition: 'persist:vitro',
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      nodeIntegration: false,
      backgroundThrottling: true,
    },
  });
  tab.view = view;
  page.contentView.addChildView(view);
  attachViewEvents(view, tab);
  try { view.webContents.setAudioMuted(false); } catch (_) { /* ignore */ }
  try { view.webContents.loadURL(tab.url).catch(() => {}); } catch (_) { /* ignore */ }
  armHibernationTimer();
}

/* --------------------------- tabs ---------------------------------------- */

function switchToTab(id) {
  const tab = STATE.tabs.find(t => t.id === id);
  if (!tab) return;
  clearTimeout(STATE.idleTimer);
  STATE.activeTabId = tab.id;
  STATE.hibernated = false;

  // hide (keep alive) other views
  for (const t of STATE.tabs) {
    if (t.id === id || !t.view || t.view.webContents.isDestroyed()) continue;
    try { STATE.pageWindow && !STATE.pageWindow.isDestroyed() && STATE.pageWindow.contentView.removeChildView(t.view); } catch (_) {}
    try { t.view.webContents.setAudioMuted(true); } catch (_) {}
  }

  if (tab.view && tab.view.webContents.isDestroyed()) tab.view = null;
  if (!tab.view) {
    awakenActiveView();
    syncTabsToShell();
    return;
  }

  const page = STATE.pageWindow;
  if (!page || page.isDestroyed()) {
    awakenActiveView();
    return;
  }
  try { page.contentView.removeChildView(tab.view); } catch (_) {}
  try { tab.view.webContents.setAudioMuted(false); } catch (_) {}
  page.contentView.addChildView(tab.view);
  syncTabsToShell();
  armHibernationTimer();
}

/* --------------------------- reset -------------------------------------- */

function resetLauncher() {
  STATE.stage = 'launcher';
  STATE.hibernated = false;
  clearTimeout(STATE.idleTimer);
  clearTimeout(STATE.failsafeTimer);
  const page = STATE.pageWindow;
  if (page && !page.isDestroyed()) page.hide();
  const shell = STATE.shellWindow;
  if (shell && !shell.isDestroyed()) {
    shell.setIgnoreMouseEvents(true, { forward: true });
    shell.moveTop();
  }
  sendShell('vitro:stage', { stage: 1 });
}

function resetWindowState() {
  try { writeState({}); } catch (_) { /* ignore */ }
  if (STATE.pageWindow && !STATE.pageWindow.isDestroyed()) {
    try { STATE.pageWindow.close(); } catch (_) {}
  }
  STATE.pageWindow = null;
  destroyAllViews();
  STATE.tabs = [];
  STATE.activeTabId = null;
  STATE.stage = 'launcher';
  clearTimeout(STATE.idleTimer);
  clearTimeout(STATE.failsafeTimer);
  sendShell('vitro:stage', { stage: 1 });
  syncTabsToShell();
}

/* --------------------------- IPC ---------------------------------------- */

function registerIpc() {
  ipcMain.handle('vitro:submit', async (_e, resolution) => {
    if (!resolution || !resolution.url) return { ok: false };
    try { startLoading(resolution); return { ok: true }; }
    catch (e) { console.error('[vitro] submit failed', e); return { ok: false }; }
  });

  ipcMain.handle('vitro:reset-state', () => {
    resetWindowState();
    return { ok: true };
  });

  ipcMain.handle('vitro:tabs', () => {
    return STATE.tabs.map(t => ({
      id: t.id,
      url: t.url || '',
      title: t.title || '',
      active: t.id === STATE.activeTabId,
    }));
  });

  ipcMain.on('vitro:close', () => {
    destroyAllViews();
    app.quit();
  });

  ipcMain.on('vitro:reset', () => resetLauncher());

  ipcMain.on('vitro:reload', () => {
    const tab = STATE.tabs.find(t => t.id === STATE.activeTabId);
    if (tab && tab.view && !tab.view.webContents.isDestroyed()) {
      try { tab.view.webContents.reload(); } catch (_) {}
    }
  });

  ipcMain.on('vitro:select-tab', (_e, id) => switchToTab(id));

  ipcMain.on('vitro:setting-adblock', (_e, enabled) => { mainSettings.adBlock = Boolean(enabled); });

  ipcMain.on('vitro:setting-hibernate', (_e, enabled) => {
    mainSettings.hibernate = Boolean(enabled);
    if (!mainSettings.hibernate) clearTimeout(STATE.idleTimer);
    else armHibernationTimer();
  });

  ipcMain.on('vitro:interaction', () => {
    if (STATE.hibernated) awakenActiveView();
    else { clearTimeout(STATE.idleTimer); armHibernationTimer(); }
  });
}

/* --------------------------- lifecycle ----------------------------------- */

function installAdFilter() {
  const sess = session.fromPartition('persist:vitro');
  sess.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    if (mainSettings.adBlock && CORE.matchesBlocklist(details.url)) {
      callback({ cancel: true });
      return;
    }
    callback({});
  });
}

app.whenReady().then(() => {
  installAdFilter();
  registerIpc();

  createShellWindow();
  createPageWindow();
  if (STATE.pageWindow && !STATE.pageWindow.isDestroyed()) STATE.pageWindow.hide();

  app.on('activate', () => {
    const shell = STATE.shellWindow;
    if (shell && !shell.isDestroyed()) shell.show();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
});
