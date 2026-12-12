'use strict';
const path = require('node:path');
const { app, BrowserWindow, WebContentsView, ipcMain, session, screen, Menu } = require('electron');

const HEIGHT = 92;
const HOME = 'https://example.com/';
let win, active;

function layout() {
  const { width, height } = win.getContentBounds();
  active.view.setBounds({ x: 0, y: HEIGHT, width, height: Math.max(1, height - HEIGHT) });
}

function publish() {
  if (!win || win.isDestroyed() || !active) return;
  const { wc } = active;
  win.webContents.send('state', {
    url: wc.getURL(), loading: wc.isLoadingMainFrame(),
    back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward(),
    maximized: win.isMaximized()
  });
}

function navigate(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return;
  active.wc.loadURL(url).catch(error => {
    if (error.code !== 'ERR_ABORTED') console.error(error.message);
  });
  active.wc.focus();
}

function open(url) {
  const view = new WebContentsView({ webPreferences: { sandbox: true } });
  const wc = view.webContents;
  active = { view, wc };
  win.contentView.addChildView(view);
  layout();
  for (const event of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) {
    wc.on(event, publish);
  }
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  navigate(url);
}

function command(action, value) {
  const { wc } = active;
  switch (action) {
    case 'navigate': navigate(value); break;
    case 'back': wc.navigationHistory.goBack(); break;
    case 'forward': wc.navigationHistory.goForward(); break;
    case 'reload': wc.reload(); break;
    case 'stop': wc.stop(); break;
    case 'address': win.webContents.focus(); win.webContents.send('address'); break;
    case 'page': wc.focus(); break;
    case 'minimize': win.minimize(); break;
    case 'maximize': win.isMaximized() ? win.unmaximize() : win.maximize(); break;
    case 'quit': win.close(); break;
  }
}

ipcMain.on('command', (event, ...args) => {
  if (event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame) command(...args);
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(width, 1280), height: Math.min(height, 840), minWidth: 480, minHeight: 300,
    frame: false, show: false, title: 'Vitro',
    ...(process.platform === 'darwin' && { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: 14 } }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true }
  });
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadFile(path.join(__dirname, 'chrome.html'));
  open(HOME);
  for (const event of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) {
    win.on(event, () => { layout(); publish(); });
  }
  win.on('closed', () => { active.wc.close(); app.quit(); });
  win.show();
});
