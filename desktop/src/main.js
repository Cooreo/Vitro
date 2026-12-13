'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  dialog,
  shell,
  nativeTheme,
  protocol,
  net,
  app,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  session,
  screen,
  Menu,
} = require('electron');

const { sessionFile, preferencesFile } = require('./profile');
const importer = require('./importer');
const { discover } = require('./discovery');
const downloads = require('./downloads');
const { blocked } = require('./shield');
const HEIGHT = 92;
const SETTINGS = 'vitro://settings/';
const WELCOME = 'vitro://welcome/';
const HOME = 'vitro://newtab/';
protocol.registerSchemesAsPrivileged([
  { scheme: 'vitro', privileges: { standard: true, secure: true } },
]);

function registerInternalPages() {
  const logo = '../assets/shared/assets/vitro-droplet.svg';
  const pages = new Map([
    [
      'newtab',
      new Map([
        ['/', 'newtab.html'],
        ['/newtab.css', 'newtab.css'],
        ['/newtab.js', 'newtab.js'],
        ['/logo.svg', logo],
      ]),
    ],
    [
      'settings',
      new Map([
        ['/', 'settings.html'],
        ['/chrome.css', 'chrome.css'],
        ['/settings.js', 'settings.js'],
      ]),
    ],
    [
      'welcome',
      new Map([
        ['/', 'welcome.html'],
        ['/chrome.css', 'chrome.css'],
        ['/welcome.css', 'welcome.css'],
        ['/welcome.js', 'welcome.js'],
        ['/logo.svg', logo],
      ]),
    ],
  ]);
  protocol.handle('vitro', (request) => {
    const { host, pathname } = new URL(request.url);
    const file = pages.get(host)?.get(pathname);
    if (!file) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(path.join(__dirname, file)).href);
  });
}

let win, active, menu, panel, profile, prefs, saveTimer;
let restoring = true,
  closing = false;
const panelSizes = { menu: [296, 396], find: [360, 56], downloads: [350, 288] };
function panelState() {
  if (!menu || menu.webContents.isDestroyed()) return;
  menu.webContents.send('panel', {
    panel,
    zoom: Math.round(active.wc.getZoomFactor() * 100),
    downloads: panel === 'downloads' ? downloads.list() : [],
  });
}
const tabs = [];
const closed = [];
const preferences = { preload: path.join(__dirname, 'preload.js'), sandbox: true };

function shortcuts(wc) {
  wc.on('before-input-event', (event, key) => {
    if (key.type !== 'keyDown' || key.alt || key.isComposing) return;
    const mod = process.platform === 'darwin' ? key.meta : key.control;
    const letter = key.key.toLowerCase();
    let action;
    if (key.key === 'F5') action = 'reload';
    else if (key.control && key.key === 'Tab') action = key.shift ? 'previous' : 'next';
    else if (mod && key.shift && letter === 't') action = 'reopen';
    else if (mod && !key.shift)
      action = { t: 'new', w: 'close', l: 'address', r: 'reload' }[letter];
    if (mod && !key.shift && letter === 'f') action = 'find';
    if (mod && !key.shift && letter === 'j') action = 'downloads';
    if (mod && ['=', '+', '-', '0'].includes(letter)) {
      action = letter === '0' ? 'reset' : letter === '-' ? 'smaller' : 'larger';
    }
    if (action) {
      event.preventDefault();
      // Avoid destroying the sender inside Chromium's input callback.
      setImmediate(() => {
        if (!win.isDestroyed()) command(action);
      });
    }
  });
}

// Native views are opaque before Chromium has parsed any CSS. Keep these
// backing colors in sync with --paper and --surface in the internal pages.
function paper() {
  return nativeTheme.shouldUseDarkColors ? '#13191f' : '#f5f7f8';
}
function surface() {
  return nativeTheme.shouldUseDarkColors ? '#1d252e' : '#ffffff';
}
function paintBacking(tab, url) {
  if (url === HOME || url === WELCOME) tab.view.setBackgroundColor(paper());
  else tab.view.setBackgroundColor(url === SETTINGS ? surface() : '#ffffff');
}
function updateBacking() {
  if (win.isDestroyed()) return;
  win.setBackgroundColor(paper());
  menu?.setBackgroundColor(surface());
  for (const tab of tabs) paintBacking(tab, tab.wc.getURL() || tab.initial);
}

function showMenu(mode = 'menu') {
  if (menu) {
    if (panel === 'find') active.wc.stopFindInPage('clearSelection');
    panel = mode;
    layout();
    panelState();
    return;
  }
  panel = mode;
  const view = new WebContentsView({ webPreferences: preferences });
  view.setBackgroundColor(surface());
  view.setBorderRadius(16);
  menu = view;
  win.contentView.addChildView(view);
  layout();
  shortcuts(view.webContents);
  view.webContents.on('blur', hideMenu);
  view.webContents
    .loadFile(path.join(__dirname, 'menu.html'))
    .then(() => {
      if (menu === view) {
        view.webContents.focus();
        panelState();
      }
    })
    .catch((error) => {
      if (menu === view) console.error(error);
    });
}

function hideMenu() {
  if (!menu) return;
  if (panel === 'find' && !active.wc.isDestroyed()) active.wc.stopFindInPage('clearSelection');
  const view = menu;
  menu = null;
  win.contentView.removeChildView(view);
  view.webContents.close();
}

function layout() {
  const { width, height } = win.contentView.getBounds();
  if (menu) {
    const [w, h] = panelSizes[panel];
    menu.setBounds({
      x: width - w - 10,
      y: HEIGHT,
      width: w,
      height: Math.min(h, height - HEIGHT),
    });
  }
  for (const tab of tabs)
    tab.view.setBounds({ x: 0, y: HEIGHT, width, height: Math.max(1, height - HEIGHT) });
}

function saveSession() {
  if (prefs.values.restore) profile.save(tabs, active);
  else profile.clear();
}

function publish() {
  if (!win || win.isDestroyed() || closing || !active) return;
  if (!restoring) {
    clearTimeout(saveTimer);
    if (prefs.values.restore) saveTimer = setTimeout(saveSession, 500);
  }
  const { wc } = active;
  win.webContents.send('state', {
    engine: prefs.values.engine,
    restoring,
    motion: prefs.values.motion,
    pageColor: prefs.values.tint ? active.color : null,
    active: wc.id,
    tabs: tabs.map((tab) => ({
      id: tab.wc.id,
      title: tab.wc.getTitle() || tab.wc.getURL() || 'New Tab',
      favicon: tab.favicon,
    })),
    url: wc.getURL(),
    loading: wc.isLoadingMainFrame(),
    back: wc.navigationHistory.canGoBack(),
    forward: wc.navigationHistory.canGoForward(),
    maximized: win.isMaximized(),
  });
}

function updateMotion() {
  const enabled =
    prefs.values.animateHome && win.isVisible() && win.isFocused() && !win.isMinimized();
  for (const tab of tabs) {
    if (tab.wc.getURL() === HOME) tab.wc.send('motion', enabled && tab === active);
  }
}

function navigate(url) {
  if (
    typeof url !== 'string' ||
    (![HOME, SETTINGS, WELCOME].includes(url) && !/^https?:\/\//i.test(url))
  )
    return;
  if (url === HOME) paintBacking(active, url);
  active.wc.loadURL(url).catch((error) => {
    if (error.code !== 'ERR_ABORTED') console.error(error.message);
  });
  if (!active.pendingHome) active.wc.focus();
}

function select(tab) {
  if (!tab) return;
  active = tab;
  for (const item of tabs) item.view.setVisible(item === tab && !item.pendingHome);
  if (tab.pendingHome) win.webContents.focus();
  else tab.wc.focus();
  updateMotion();
  publish();
}

function close(tab) {
  if (!tab) return;
  const index = tabs.indexOf(tab);
  closed.push({ url: tab.wc.getURL() || HOME, index });
  if (closed.length > 25) closed.shift();
  tabs.splice(index, 1);
  win.contentView.removeChildView(tab.view);
  tab.wc.close();
  if (!tabs.length) open(HOME);
  else if (tab === active) select(tabs[index] || tabs.at(-1));
  else publish();
}

function open(url, index = tabs.length, showLibrary = false) {
  const view = new WebContentsView({
    webPreferences: { sandbox: true, preload: path.join(__dirname, 'page.js') },
  });
  const wc = view.webContents;
  const tab = { view, wc, initial: url, pendingHome: url === HOME };
  view.setVisible(false);
  paintBacking(tab, url);
  // Keep the themed backing visible instead of the empty about:blank document.
  if (tab.pendingHome)
    wc.once('did-stop-loading', () => {
      tab.pendingHome = false;
      if (tab !== active || closing) return;
      view.setVisible(true);
      if (!tab.editingAddress && !menu) wc.focus();
      updateMotion();
    });
  wc.on('found-in-page', (_, result) => {
    if (menu && panel === 'find' && tab === active && result.finalUpdate) {
      menu.webContents.send('matches', `${result.activeMatchOrdinal}/${result.matches}`);
    }
  });
  tabs.splice(index, 0, tab);
  shortcuts(wc);
  wc.on('dom-ready', () => {
    sendPreferences(wc);
    if (showLibrary && wc.getURL() === SETTINGS) wc.send('show-library');
    showLibrary = false;
    updateMotion();
  });
  wc.on('page-favicon-updated', (_, icons) => {
    tab.favicon = icons.find((icon) => /^https?:/i.test(icon));
    publish();
  });
  wc.on('did-navigate', (_, url) => {
    paintBacking(tab, url);
    delete tab.profiles;
    delete tab.preview;
    tab.favicon = null;
    tab.color = null;
  });
  function sampleColor() {
    if (/^https?:/.test(wc.getURL())) wc.send('sample-color');
  }
  wc.on('did-finish-load', sampleColor);
  wc.on('did-navigate-in-page', (_, url, isMainFrame) => {
    if (isMainFrame) sampleColor();
  });
  win.contentView.addChildView(view);
  layout();
  for (const event of [
    'did-start-loading',
    'did-stop-loading',
    'did-navigate',
    'did-navigate-in-page',
    'page-title-updated',
  ]) {
    wc.on(event, publish);
  }
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) open(url);
    return { action: 'deny' };
  });
  select(tab);
  navigate(url);
}

function command(action, value) {
  const { wc } = active;
  if (['menu', 'find', 'downloads'].includes(action)) return showMenu(action);
  if (['smaller', 'larger', 'reset'].includes(action)) {
    const factor = action === 'reset' ? 1 : wc.getZoomFactor() + (action === 'larger' ? 0.1 : -0.1);
    wc.setZoomFactor(Math.max(0.5, Math.min(3, Math.round(factor * 10) / 10)));
    panelState();
    return;
  }
  if (action === 'download') return downloads.action(value);
  if (action === 'searchPage') {
    if (!value.text) wc.stopFindInPage('clearSelection');
    else wc.findInPage(value.text, { forward: value.forward, findNext: !value.next });
    return;
  }
  hideMenu();
  const byId = (id) => tabs.find((tab) => tab.wc.id === id);
  switch (action) {
    case 'library':
    case 'settings':
      open(SETTINGS, tabs.length, action === 'library');
      break;
    case 'new':
      open(HOME);
      break;
    case 'select':
      select(byId(value));
      break;
    case 'next':
      select(tabs[(tabs.indexOf(active) + 1) % tabs.length]);
      break;
    case 'previous':
      select(tabs.at(tabs.indexOf(active) - 1));
      break;
    case 'close':
      close(value == null ? active : byId(value));
      break;
    case 'reopen': {
      const recent = closed.pop();
      if (recent) open(recent.url, recent.index);
      break;
    }
    case 'move': {
      const tab = byId(value.id);
      if (!tab || !Number.isInteger(value.index)) break;
      tabs.splice(tabs.indexOf(tab), 1);
      tabs.splice(value.index, 0, tab);
      publish();
      break;
    }
    case 'resolved':
      if (wc.id === value.id && wc.getURL() === HOME) navigate(value.url);
      break;
    case 'navigate':
      navigate(value);
      break;
    case 'back':
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      break;
    case 'forward':
      if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      break;
    case 'reload':
      win.webContents.send('reload-effect');
      wc.reload();
      break;
    case 'stop':
      wc.stop();
      break;
    case 'address':
      if (active.pendingHome) active.editingAddress = true;
      win.webContents.focus();
      win.webContents.send('address');
      break;
    case 'page':
      wc.focus();
      break;
    case 'minimize':
      win.minimize();
      break;
    case 'maximize':
      win.isMaximized() ? win.unmaximize() : win.maximize();
      break;
    case 'quit':
      win.close();
      break;
  }
}

ipcMain.on('page-color', (event, url, rgb) => {
  const tab = tabs.find((item) => item.wc === event.sender);
  if (
    !tab ||
    event.senderFrame !== tab.wc.mainFrame ||
    tab.wc.getURL() !== url ||
    !/^https?:/.test(url)
  )
    return;
  if (
    rgb !== null &&
    !(
      Array.isArray(rgb) &&
      rgb.length === 3 &&
      rgb.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    )
  )
    return;
  tab.color = rgb;
  if (tab === active) publish();
});

function sendPreferences(wc) {
  if ([HOME, SETTINGS, WELCOME].includes(wc.getURL())) wc.send('preferences', prefs.values);
}

function trusted(event, ...pages) {
  return (
    event.sender === active?.wc &&
    !event.sender.isDestroyed() &&
    event.senderFrame === event.sender.mainFrame &&
    pages.includes(event.sender.getURL())
  );
}

let updates;
ipcMain.handle('windows-updates', async (event, manual) => {
  if (!trusted(event, SETTINGS) || !updates) return;
  return {
    version: updates.version,
    portable: updates.portable,
    message: manual === true ? await updates.check(true) : '',
  };
});
let library;
function syncEngines() {
  try {
    win.webContents.send('engines', library.read().engines);
  } catch {
    console.warn('[import] Could not read stored engines');
  }
}
ipcMain.handle('profiles', async (event) => {
  if (!trusted(event, SETTINGS)) return [];
  const profiles = await discover();
  if (!trusted(event, SETTINGS)) return [];
  active.profiles = profiles;
  return profiles;
});
ipcMain.handle('import-profile', async (event, index, selected) => {
  if (
    !trusted(event, SETTINGS) ||
    !Number.isInteger(index) ||
    !Array.isArray(selected) ||
    !selected.length ||
    !selected.every((key) => importer.categories.includes(key))
  )
    return;
  const tab = active,
    profile = tab.profiles?.[index];
  if (!profile || tab.importing) return;
  tab.importing = true;
  try {
    // Accept an index only. Recheck the directory before reading any file.
    const current = await discover();
    if (!current.some((p) => p.browser === profile.browser && p.folder === profile.folder))
      return { error: 'Profile no longer available. Reopen Settings.' };
    const batch = await importer.scan({ ...profile, selected }, (key) => {
      if (trusted(event, SETTINGS)) event.sender.send('import-progress', key);
    });
    if (!trusted(event, SETTINGS)) return;
    const reserved = await win.webContents.executeJavaScript(
      'Object.keys(VitroShared.mergedBangs())',
    );
    if (!trusted(event, SETTINGS)) return;
    const summary = library.merge(batch, true, reserved);
    syncEngines();
    return { summary };
  } catch {
    return {
      error:
        'Could not finish the import. Check file permissions and disk space. Existing data was not replaced.',
    };
  } finally {
    tab.importing = false;
  }
});
ipcMain.handle('library', (event, clear) => {
  if (!trusted(event, SETTINGS)) return;
  if (clear) library.clear();
  return library.read();
});

ipcMain.handle('preview-import', async (event, browser, selected) => {
  if (
    !trusted(event, WELCOME) ||
    !importer.browsers.includes(browser) ||
    !Array.isArray(selected) ||
    !selected.length ||
    !selected.every((key) => ['bookmarks', 'history'].includes(key))
  )
    return;
  const tab = active;
  delete tab.preview;
  const result = await dialog.showOpenDialog(win, {
    title: `Choose your ${browser} profile folder`,
    properties: ['openDirectory', 'showHiddenFiles'],
    buttonLabel: 'Preview import',
  });
  if (result.canceled || !trusted(event, WELCOME)) return;
  const folder = result.filePaths[0];
  const batch = await importer.scan({ folder, browser, selected, previewOnly: true });
  if (!trusted(event, WELCOME)) return;
  tab.preview = batch;
  return { name: path.basename(folder), summary: library.merge(batch) };
});
ipcMain.handle('confirm-import', (event) => {
  if (!trusted(event, WELCOME) || !active.preview) return;
  const summary = library.merge(active.preview, true);
  delete active.preview;
  return summary;
});

ipcMain.handle('preference', (event, key, value) => {
  if (!trusted(event, SETTINGS, WELCOME)) return false;
  const saved = prefs.set(key, value);
  if (saved && key === 'restore' && !value) profile.clear();
  nativeTheme.themeSource = prefs.values.theme;
  for (const tab of tabs) sendPreferences(tab.wc);
  updateMotion();
  publish();
  return saved;
});

ipcMain.on('submit', (event, text) => {
  if (
    event.sender !== active?.wc ||
    event.senderFrame !== event.sender.mainFrame ||
    event.sender.getURL() !== HOME
  )
    return;
  win.webContents.send('resolve', event.sender.id, text);
});

ipcMain.on('command', (event, ...args) => {
  if (
    (event.sender === win?.webContents || event.sender === menu?.webContents) &&
    event.senderFrame === event.sender.mainFrame
  )
    command(...args);
});

app.whenReady().then(async () => {
  registerInternalPages();
  library = importer.library(app.getPath('userData'));
  prefs = preferencesFile(app.getPath('userData'));
  nativeTheme.themeSource = prefs.values.theme;
  profile = sessionFile(app.getPath('userData'), HOME);
  downloads.listen(session.defaultSession, () => {
    if (panel === 'downloads') panelState();
  });
  session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: blocked(details) }),
  );
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(width, 1280),
    height: Math.min(height, 840),
    minWidth: 480,
    minHeight: 300,
    backgroundColor: paper(),
    frame: false,
    show: false,
    title: 'Vitro',
    ...(process.platform === 'darwin' && {
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 14, y: 14 },
    }),
    webPreferences: preferences,
  });
  nativeTheme.on('updated', updateBacking);
  shortcuts(win.webContents);
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadFile(path.join(__dirname, 'chrome.html'));
  syncEngines();
  const saved = prefs.values.restore ? profile.load() : { urls: [HOME], selected: 0 };
  if (saved.firstRun && !prefs.values.setupComplete) open(WELCOME);
  else for (const url of saved.urls) open(url);
  select(tabs[saved.selected] || tabs[0]);
  restoring = false;
  // On X11 the native resize can precede the final content view bounds.
  win.contentView.on('bounds-changed', layout);
  for (const event of [
    'resize',
    'maximize',
    'unmaximize',
    'enter-full-screen',
    'leave-full-screen',
  ]) {
    win.on(event, () => {
      layout();
      publish();
    });
  }
  win.on('blur', hideMenu);
  win.on('close', () => {
    hideMenu();
    clearTimeout(saveTimer);
    saveSession();
  });
  win.on('closed', () => {
    closing = true;
    clearTimeout(saveTimer);
    for (const tab of tabs) tab.wc.close();
    app.quit();
  });
  for (const event of ['show', 'hide', 'blur', 'focus', 'minimize', 'restore'])
    win.on(event, updateMotion);
  if (app.isPackaged && process.platform === 'win32' && process.arch === 'x64') {
    updates = require('./updates').windowsUpdates(win, { app, dialog, shell });
    const check = () => updates.check();
    win.on('focus', check);
    const timer = setInterval(check, 3600000);
    win.once('closed', () => clearInterval(timer));
  }
  win.show();
  win.focus();
  if (!active.pendingHome) active.wc.focus();
});
