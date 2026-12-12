'use strict';

const { WebContentsView } = require('electron');
const { COLORS } = require('./constants');

/**
 * One tab = one WebContentsView.
 *
 * The main process owns every piece of tab state (url, title, history flags,
 * loading, zoom, find results). Events are translated into `onStateChange()`
 * calls; the UI only renders.
 */
class Tab {
  constructor({ id, url, zoom, partition, homeUrl, isDev, geometry, onStateChange, onNewWindow, onContextMenu }) {
    this.id = id;
    this.url = url || homeUrl;
    this.title = '';
    this.canGoBack = false;
    this.canGoForward = false;
    this.loading = false;
    this.zoom = zoom || 1;
    this.muted = false;
    this.audible = false;

    this.find = { open: false, text: '', result: null };
    this.childWindows = new Map();
    this.disposed = false;

    this.homeUrl = homeUrl;
    this.isDev = isDev;
    this.partition = partition;
    this.onStateChange = onStateChange || (() => {});
    this.onNewWindow = onNewWindow || (() => ({ action: 'deny' }));
    this.onContextMenu = onContextMenu || (() => {});

    this.view = new WebContentsView({
      webPreferences: {
        partition,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: true,
        backgroundThrottling: true,
        devTools: isDev,
        safeDialogs: true,
        navigateOnDragDrop: false,
        autoplayPolicy: 'user-gesture-required',
        // Smoke tests drive real DevTools input; production views are not CDP-debuggable.
        webSecurity: true,
      },
    });
    this.view.setBackgroundColor(COLORS.page);
    this.view.setVisible(false);
    if (geometry) {
      try {
        this.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      } catch (_) { /* ignore */ }
    }

    this.wire();
    this.load(this.url);
  }

  get webContents() {
    return this.view.webContents;
  }

  /* ---------------------------------------------------------------- */

  emitNow() {
    if (this.disposed) return;
    this.onStateChange();
  }

  syncFromWebContents() {
    const wc = this.webContents;
    if (!wc || wc.isDestroyed()) return;
    try {
      const entry = wc.navigationHistory || null;
      if (entry && typeof entry.canGoBack === 'function') {
        this.canGoBack = entry.canGoBack();
        this.canGoForward = entry.canGoForward();
      } else {
        this.canGoBack = wc.canGoBack();
        this.canGoForward = wc.canGoForward();
      }
      const live = wc.getURL();
      if (live && live !== 'about:blank') this.url = live;
      this.muted = wc.isAudioMuted();
      this.audible = wc.isCurrentlyAudible();
    } catch (_) { /* webContents may be tearing down */ }
  }

  wire() {
    const wc = this.webContents;

    const onNav = () => {
      this.syncFromWebContents();
      this.emitNow();
    };

    wc.on('did-start-loading', () => {
      this.loading = true;
      this.syncFromWebContents();
      this.emitNow();
    });
    wc.on('did-stop-loading', () => {
      this.loading = false;
      this.syncFromWebContents();
      this.emitNow();
    });
    wc.on('did-navigate', (_e, url) => {
      this.url = url;
      this.syncFromWebContents();
      this.emitNow();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) this.url = url;
      this.syncFromWebContents();
      this.emitNow();
    });
    wc.on('page-title-updated', (_e, title) => {
      this.title = title;
      this.emitNow();
    });
    wc.on('did-fail-load', (_e, code, description, validatedURL, isMainFrame) => {
      if (!isMainFrame || code === -3 /* aborted */) return;
      this.loading = false;
      this.lastError = { code, description, url: validatedURL };
      this.emitNow();
    });
    wc.on('render-process-gone', (_e, details) => {
      this.loading = false;
      this.lastError = { code: 'renderer-gone', description: (details && details.reason) || 'crashed' };
      this.emitNow();
    });
    wc.on('audio-state-changed', () => { this.syncFromWebContents(); this.emitNow(); });
    wc.on('media-started-playing', () => { this.audible = true; this.emitNow(); });
    wc.on('media-paused', () => { this.audible = wc.isCurrentlyAudible(); this.emitNow(); });
    wc.on('found-in-page', (_e, result) => {
      this.find.result = {
        activeMatchOrdinal: result.activeMatchOrdinal || 0,
        matches: result.matches || 0,
      };
      this.emitNow();
    });

    wc.on('context-menu', (_event, params) => this.onContextMenu(params));

    wc.on('page-title-updated', onNav);
    wc.on('destroyed', () => {
      this.disposed = true;
      this.onStateChange();
    });

    wc.setWindowOpenHandler((details) => this.onNewWindow(details, this));

    this.view.webContents.on('enter-html-full-screen', () => this.emitNow());
    this.view.webContents.on('leave-html-full-screen', () => this.emitNow());

    // Keep per-tab zoom if something changes it from the page.
    wc.on('zoom-changed', (_event, direction) => {
      const step = direction === 'in' ? 0.1 : -0.1;
      this.setZoom(Math.round((this.zoom + step) * 100) / 100);
    });
  }

  /* ---------------------------------------------------------------- */

  load(url) {
    if (this.disposed) return;
    const target = url || this.homeUrl;
    this.url = target;
    this.title = '';
    this.loading = true;
    this.lastError = null;
    this.find = { open: this.find.open, text: '', result: null };
    const wc = this.webContents;
    wc.loadURL(target).catch(() => { /* surfaced through did-fail-load */ });
    this.emitNow();
  }

  reload() {
    if (this.disposed) return;
    this.loading = true;
    this.webContents.reload();
    this.emitNow();
  }

  reloadIgnoringCache() {
    if (this.disposed) return;
    this.loading = true;
    this.webContents.reloadIgnoringCache();
    this.emitNow();
  }

  stop() {
    if (this.disposed) return;
    try {
      this.webContents.stop();
      this.loading = false;
      this.emitNow();
    } catch (_) { /* ignore */ }
  }

  goBack() {
    if (this.disposed) return;
    const wc = this.webContents;
    try {
      if (wc.navigationHistory && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (wc.canGoBack()) wc.goBack();
    } catch (_) { /* ignore */ }
  }

  goForward() {
    if (this.disposed) return;
    const wc = this.webContents;
    try {
      if (wc.navigationHistory && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (wc.canGoForward()) wc.goForward();
    } catch (_) { /* ignore */ }
  }

  setZoom(zoom) {
    const next = Math.max(0.25, Math.min(4, Number(zoom) || 1));
    this.zoom = next;
    try { this.webContents.setZoomFactor(next); } catch (_) { /* ignore */ }
    this.emitNow();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    try { this.webContents.setAudioMuted(this.muted); } catch (_) { /* ignore */ }
    this.emitNow();
  }

  /* ------------------------------ find ------------------------------ */

  openFind() {
    this.find = Object.assign({}, this.find, { open: true });
    if (this.find.text) this.findInPage(this.find.text);
    this.emitNow();
  }

  findInPage(text) {
    const query = String(text || '');
    this.find = { open: true, text: query, result: this.find.result };
    if (!query) {
      try { this.webContents.stopFindInPage('clearSelection'); } catch (_) { /* ignore */ }
      this.find.result = null;
      this.emitNow();
      return;
    }
    try {
      this.webContents.findInPage(query, { findNext: false, forward: true });
    } catch (_) { /* ignore */ }
    this.emitNow();
  }

  stepFind(direction) {
    if (!this.find.text) return;
    try {
      this.webContents.findInPage(this.find.text, { findNext: true, forward: direction >= 0 });
    } catch (_) { /* ignore */ }
  }

  closeFind() {
    this.find = { open: false, text: '', result: null };
    try { this.webContents.stopFindInPage('clearSelection'); } catch (_) { /* ignore */ }
    this.emitNow();
  }

  /* ---------------------------- teardown ---------------------------- */

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const wc = this.view && this.view.webContents;
    try { this.view.setVisible(false); } catch (_) { /* ignore */ }
    try {
      wc.stopFindInPage('clearSelection');
      wc.stop();
      wc.close();
    } catch (_) { /* ignore */ }
    this.childWindows.clear();
  }
}

module.exports = { Tab };
