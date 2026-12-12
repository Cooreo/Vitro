'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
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

const HEIGHT = 92;
const HOME = 'vitro://newtab/';
protocol.registerSchemesAsPrivileged([
  { scheme: 'vitro', privileges: { standard: true, secure: true } },
]);

function registerNewTab() {
  const files = new Map([
    ['/', 'newtab.html'],
    ['/newtab.css', 'newtab.css'],
    ['/newtab.js', 'newtab.js'],
    ['/logo.svg', '../assets/shared/assets/vitro-droplet.svg'],
  ]);
  protocol.handle('vitro', (request) => {
    const { host, pathname } = new URL(request.url);
    const file = files.get(pathname);
    if (host !== 'newtab' || !file) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(path.join(__dirname, file)).href);
  });
}

let win, active, menu;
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
    else if (mod && !key.shift) action = { t: 'new', w: 'close', l: 'address', r: 'reload' }[letter];
    if (action) {
      event.preventDefault();
      // Avoid destroying the sender inside Chromium's input callback.
      setImmediate(() => {
        if (!win.isDestroyed()) command(action);
      });
    }
  });
}

function showMenu() {
  if (menu) return;
  const view = new WebContentsView({ webPreferences: preferences });
  menu = view;
  win.contentView.addChildView(view);
  layout();
  shortcuts(view.webContents);
  view.webContents.on('blur', hideMenu);
  view.webContents
    .loadFile(path.join(__dirname, 'menu.html'))
    .then(() => {
      if (menu === view) view.webContents.focus();
    })
    .catch((error) => {
      if (menu === view) console.error(error);
    });
}

function hideMenu() {
  if (!menu) return;
  const view = menu;
  menu = null;
  win.contentView.removeChildView(view);
  view.webContents.close();
}

function layout() {
  const { width, height } = win.contentView.getBounds();
  if (menu) menu.setBounds({ x: width - 226, y: HEIGHT, width: 216, height: 124 });
  for (const tab of tabs)
    tab.view.setBounds({ x: 0, y: HEIGHT, width, height: Math.max(1, height - HEIGHT) });
}

function publish() {
  if (!win || win.isDestroyed() || !active) return;
  const { wc } = active;
  win.webContents.send('state', {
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
  const enabled = win.isVisible() && win.isFocused() && !win.isMinimized();
  for (const tab of tabs) {
    if (tab.wc.getURL() === HOME) tab.wc.send('motion', enabled && tab === active);
  }
}

function navigate(url) {
  if (typeof url !== 'string' || (url !== HOME && !/^https?:\/\//i.test(url))) return;
  active.wc.loadURL(url).catch((error) => {
    if (error.code !== 'ERR_ABORTED') console.error(error.message);
  });
  active.wc.focus();
}

function select(tab) {
  if (!tab) return;
  active = tab;
  for (const item of tabs) item.view.setVisible(item === tab);
  tab.wc.focus();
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

function open(url, index = tabs.length) {
  const view = new WebContentsView({
    webPreferences: { sandbox: true, preload: path.join(__dirname, 'page.js') },
  });
  const wc = view.webContents;
  const tab = { view, wc };
  tabs.splice(index, 0, tab);
  shortcuts(wc);
  wc.on('dom-ready', updateMotion);
  wc.on('page-favicon-updated', (_, icons) => {
    tab.favicon = icons.find((icon) => /^https?:/i.test(icon));
    publish();
  });
  wc.on('did-navigate', () => {
    tab.favicon = null;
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
  if (action !== 'menu') hideMenu();
  const byId = (id) => tabs.find((tab) => tab.wc.id === id);
  switch (action) {
    case 'menu':
      showMenu();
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
      wc.navigationHistory.goBack();
      break;
    case 'forward':
      wc.navigationHistory.goForward();
      break;
    case 'reload':
      wc.reload();
      break;
    case 'stop':
      wc.stop();
      break;
    case 'address':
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
  registerNewTab();
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(width, 1280),
    height: Math.min(height, 840),
    minWidth: 480,
    minHeight: 300,
    frame: false,
    show: false,
    title: 'Vitro',
    ...(process.platform === 'darwin' && {
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 14, y: 14 },
    }),
    webPreferences: preferences,
  });
  shortcuts(win.webContents);
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadFile(path.join(__dirname, 'chrome.html'));
  open(HOME);
  // On X11 the native resize can precede the final content view bounds.
  win.contentView.on('bounds-changed', layout);
  for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    win.on(event, () => {
      layout();
      publish();
    });
  }
  win.on('blur', hideMenu);
  win.on('close', hideMenu);
  win.on('closed', () => {
    for (const tab of tabs) tab.wc.close();
    app.quit();
  });
  for (const event of ['show', 'hide', 'blur', 'focus', 'minimize', 'restore'])
    win.on(event, updateMotion);
  win.show();
  win.focus();
  active.wc.focus();
});
