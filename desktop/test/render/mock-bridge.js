/* eslint-disable */
/**
 * In-page stand-in for the preload bridges, used only by the dev render
 * harness. It implements the *same* message contract the main process uses so
 * the real UI documents can be driven and screenshotted without Electron.
 *
 * Injected before any page script runs.
 */
(function () {
  const params = new URLSearchParams(location.search);
  const scenario = params.get('scenario') || 'basic';
  const SURFACE = params.get('surface') === 'bar' ? 'bar' : 'ui';

  const listeners = new Map();
  const on = (channel, cb) => {
    if (!listeners.has(channel)) listeners.set(channel, []);
    listeners.get(channel).push(cb);
    return () => {
      const list = listeners.get(channel) || [];
      const at = list.indexOf(cb);
      if (at >= 0) list.splice(at, 1);
    };
  };
  const emit = (channel, payload) => {
    for (const cb of (listeners.get(channel) || []).slice()) {
      try { cb(payload); } catch (err) { console.error(err); }
    }
  };

  const HOME = 'vitro://newtab';

  function makeTab(id, url, title) {
    return {
      id, url, title: title || '', loading: false, canGoBack: false, canGoForward: false,
      isActive: false, muted: false, audible: false, zoom: 1, history: [url], histIndex: 0,
      find: { open: false, text: '', result: null },
    };
  }

  const TABS = [
    makeTab(1, 'https://news.ycombinator.com/', 'Hacker News'),
    makeTab(2, 'https://github.com/Cooreo/Vitro', 'Cooreo/Vitro'),
    makeTab(3, 'https://kick.com/', 'Kick'),
  ];
  if (scenario === 'empty') TABS.length = 0;
  if (scenario === 'many') {
    for (let i = 4; i <= 11; i++) TABS.push(makeTab(i, `https://example.com/${i}`, `Example ${i}`));
  }
  if (scenario === 'newtab') TABS.length = 1, TABS[0] = makeTab(1, HOME, 'New tab');
  if (scenario === 'loading') {
    TABS[0].loading = true;
    TABS[0].title = 'Loading kick.com';
  }
  TABS.forEach(t => { t.zoom = 1; });
  let activeId = TABS.length ? TABS[TABS.length > 1 && scenario !== 'newtab' ? 1 : 0].id : null;
  if (TABS.length) TABS.forEach(t => { t.isActive = t.id === activeId; });
  const bar = { open: false };
  let nextId = 100;
  let recentlyClosed = [];

  function summary(t) {
    return {
      id: t.id, title: t.title || 'New tab', url: t.url === HOME ? HOME : t.url,
      loading: t.loading, canGoBack: t.histIndex > 0, canGoForward: t.histIndex < t.history.length - 1,
      isActive: t.id === activeId, muted: t.muted, audible: t.audible,
    };
  }

  function state() {
    const tab = TABS.find(t => t.id === activeId) || null;
    if (TABS.length && !tab && TABS[0]) activeId = TABS[0].id;
    return {
      tabs: TABS.map(summary),
      activeId,
      window: { maximized: scenario === 'maximized', fullscreen: false, focused: true },
      nav: tab ? {
        url: tab.url, title: tab.title, canGoBack: tab.histIndex > 0,
        canGoForward: tab.histIndex < tab.history.length - 1, loading: tab.loading,
        secure: /^https:/.test(tab.url), zoom: tab.zoom, find: tab.find,
      } : null,
      bar: { open: bar.open },
      downloads: scenario === 'download'
        ? [{ id: 'd1', filename: 'vitro-screenshot.png', received: 812000, total: 812000, state: 'completed', savePath: '/tmp' }]
        : [],
      dev: true,
    };
  }

  let queued = false;
  function publish() {
    if (SURFACE === 'bar') { emit('bar:state', state()); return; }
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      emit('ui:state', state());
      if (bar.open) emit('bar:state', state());
      // Mirrors the harness surface painting of the page area.
      window.dispatchEvent(new CustomEvent('vitro:mock-state', { detail: state() }));
    });
  }

  function navigate(url) {
    const tab = TABS.find(t => t.id === activeId);
    if (!tab) return;
    tab.history = tab.history.slice(0, tab.histIndex + 1).concat(url);
    tab.histIndex = tab.history.length - 1;
    tab.url = url;
    tab.title = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    tab.loading = true;
    publish();
    setTimeout(() => { tab.loading = false; publish(); }, 900);
  }

  const api = {
    getState: async () => state(),
    resolve: async () => ({ kind: 'search', url: 'https://duckduckgo.com/?q=kick.com', query: 'kick.com' }),
    onState: (cb) => on('ui:state', cb),
    onFocusFind: (cb) => on('ui:focus-find', cb),
    onDownload: (cb) => on('ui:download', cb),
    tabNew: (url) => {
      const tab = makeTab(nextId++, url || HOME, url ? url.replace(/^https?:\/\//, '') : 'New tab');
      TABS.push(tab);
      activeId = tab.id;
      publish();
    },
    tabClose: (id) => {
      const idx = TABS.findIndex(t => t.id === id);
      if (idx < 0) return;
      recentlyClosed.push(TABS[idx].url);
      TABS.splice(idx, 1);
      if (activeId === id) activeId = (TABS[idx] || TABS[idx - 1] || {}).id || null;
      if (!TABS.length) {
        const tab = makeTab(nextId++, HOME, 'New tab');
        TABS.push(tab);
        activeId = tab.id;
      }
      publish();
    },
    tabActivate: (id) => { if (TABS.some(t => t.id === id)) { activeId = id; publish(); } },
    tabReorder: (id, toIndex) => {
      const from = TABS.findIndex(t => t.id === id);
      if (from < 0) return;
      const [tab] = TABS.splice(from, 1);
      TABS.splice(Math.max(0, Math.min(toIndex, TABS.length)), 0, tab);
      publish();
    },
    tabMove: (dir) => {
      const from = TABS.findIndex(t => t.id === activeId);
      const target = from + dir;
      if (from < 0 || target < 0 || target >= TABS.length) return;
      const [tab] = TABS.splice(from, 1);
      TABS.splice(target, 0, tab);
      publish();
    },
    tabReopen: () => {
      const url = recentlyClosed.pop();
      if (!url) return;
      const tab = makeTab(nextId++, url, url.replace(/^https?:\/\//, ''));
      TABS.push(tab);
      activeId = tab.id;
      publish();
    },
    back: () => {
      const tab = TABS.find(t => t.id === activeId);
      if (!tab || tab.histIndex === 0) return;
      tab.histIndex -= 1; tab.url = tab.history[tab.histIndex]; publish();
    },
    forward: () => {
      const tab = TABS.find(t => t.id === activeId);
      if (!tab || tab.histIndex >= tab.history.length - 1) return;
      tab.histIndex += 1; tab.url = tab.history[tab.histIndex]; publish();
    },
    reload: () => { const tab = TABS.find(t => t.id === activeId); if (tab) { tab.loading = true; publish(); setTimeout(() => { tab.loading = false; publish(); }, 900); } },
    stop: () => { const tab = TABS.find(t => t.id === activeId); if (tab) { tab.loading = false; publish(); } },
    home: () => navigate(HOME),
    openBar: () => { bar.open = true; publish(); emit('bar:open', { mode: 'url', value: '' }); },
    find: (q) => { const tab = TABS.find(t => t.id === activeId); if (tab) { tab.find = { open: true, text: q, result: q ? { activeMatchOrdinal: 1, matches: 3 } : null }; publish(); } },
    findStep: () => {},
    findClose: () => { const tab = TABS.find(t => t.id === activeId); if (tab) { tab.find = { open: false, text: '', result: null }; publish(); } },
    zoomStep: (dir) => { const tab = TABS.find(t => t.id === activeId); if (tab) { tab.zoom = Math.max(0.25, Math.min(3, tab.zoom + dir * 0.1)); publish(); } },
    zoomReset: () => { const tab = TABS.find(t => t.id === activeId); if (tab) { tab.zoom = 1; publish(); } },
    minimize: () => { window.__mockCalls = (window.__mockCalls || []).concat('minimize'); },
    maximize: () => { window.__mockCalls = (window.__mockCalls || []).concat('maximize'); publish(); },
    close: () => { window.__mockCalls = (window.__mockCalls || []).concat('close'); },
    fullscreen: () => {},
    openDownload: () => {},
    devtools: () => {},
  };

  const barApi = {
    onOpen: (cb) => on('bar:open', cb),
    onState: (cb) => on('bar:state', cb),
    submit: (value, newTab) => {
      window.__mockSubmitted = { value, newTab: Boolean(newTab) };
      bar.open = false;
      if (newTab) api.tabNew(); else navigate(/^[a-z]+:\/\//.test(value) ? value : 'https://' + value);
    },
    close: () => { bar.open = false; publish(); },
    complete: async (input) => {
      if (input.startsWith('!')) return null;
      if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(input)) return 'https://' + input;
      return null;
    },
    findClose: () => api.findClose(),
  };

  Object.defineProperty(window, 'vitro', { value: api, configurable: true });
  Object.defineProperty(window, 'vitroBar', { value: barApi, configurable: true });
  window.__mock = { state, publish, TABS, setActive: (id) => { activeId = id; publish(); }, openBar: api.openBar };
})();
