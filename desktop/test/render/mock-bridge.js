/* eslint-disable */
/**
 * Dev render harness stand-in for the preload bridges.
 *
 * Implements the *same* message contract the real preloads use, entirely in the
 * page, so the real UI documents can be screenshotted without Electron. Only
 * loaded by test/render/preview.js.
 */
(function () {
  const params = new URLSearchParams(location.search);
  const scenario = params.get('scenario') || 'basic';
  const SURFACE = params.get('surface') === 'bar' ? 'bar' : 'ui';

  const listeners = new Map();
  const on = (channel, cb) => {
    if (!listeners.has(channel)) listeners.set(channel, []);
    listeners.get(channel).push(cb);
    return () => {};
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
      isActive: false, muted: false, audible: false, zoom: 1,
      history: [url], histIndex: 0, find: { open: false, text: '', result: null },
    };
  }

  const TABS = [
    makeTab(1, 'https://news.ycombinator.com/', 'Hacker News'),
    makeTab(2, 'https://github.com/Cooreo/Vitro', 'Cooreo/Vitro'),
    makeTab(3, 'https://kick.com/', 'Kick'),
  ];
  if (scenario === 'empty') TABS.length = 0;
  if (scenario === 'newtab') { TABS.length = 1; TABS[0] = makeTab(1, HOME, 'New tab'); }
  if (scenario === 'loading') { TABS[0].loading = true; }
  if (scenario === 'many') {
    for (let i = 4; i <= 11; i++) TABS.push(makeTab(i, `https://example.com/${i}`, `Example ${i}`));
  }
  if (scenario === 'find') TABS[1].find = { open: true, text: 'liquid', result: { activeMatchOrdinal: 2, matches: 7 } };

  let activeId = (TABS[1] || TABS[0] || {}).id || null;
  TABS.forEach(t => { t.isActive = t.id === activeId; });
  let nextId = 100;
  const recentlyClosed = [];

  function summary(t) {
    return {
      id: t.id, title: t.title || 'New tab', url: t.url, loading: t.loading,
      canGoBack: t.histIndex > 0, canGoForward: t.histIndex < t.history.length - 1,
      isActive: t.id === activeId, muted: t.muted, audible: t.audible,
    };
  }

  function state() {
    const tab = TABS.find(t => t.id === activeId) || TABS[0] || null;
    return {
      tabs: TABS.map(summary),
      activeId,
      window: { maximized: false, fullscreen: false, focused: true },
      nav: tab ? {
        url: tab.url, title: tab.title, canGoBack: tab.histIndex > 0,
        canGoForward: tab.histIndex < tab.history.length - 1, loading: tab.loading,
        secure: /^https:/.test(tab.url), zoom: tab.zoom, find: tab.find,
      } : null,
      bar: { open: false },
      downloads: [],
      dev: true,
    };
  }

  let queued = false;
  function publish() {
    if (SURFACE === 'bar') { emit('bar:state', state()); return; }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      emit('ui:state', state());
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
    resolve: async () => null,
    onState: (cb) => on('ui:state', cb),
    onFocusFind: (cb) => on('ui:focus-find', cb),
    onDownload: (cb) => on('ui:download', cb),
    tabNew: (url) => {
      const tab = makeTab(nextId++, url || HOME, url ? url.replace(/^https?:\/\//, '') : 'New tab');
      TABS.push(tab);
      activeId = tab.id;
      TABS.forEach(t => { t.isActive = t.id === activeId; });
      publish();
    },
    tabClose: (id) => {
      const idx = TABS.findIndex(t => t.id === id);
      if (idx < 0) return;
      recentlyClosed.push(TABS[idx].url);
      TABS.splice(idx, 1);
      if (activeId === id) activeId = (TABS[idx] || TABS[idx - 1] || {}).id || null;
      if (!TABS.length) { const tab = makeTab(nextId++, HOME, 'New tab'); TABS.push(tab); activeId = tab.id; }
      TABS.forEach(t => { t.isActive = t.id === activeId; });
      publish();
    },
    tabActivate: (id) => { if (TABS.some(t => t.id === id)) { activeId = id; TABS.forEach(t => { t.isActive = t.id === activeId; }); publish(); } },
    tabReorder: (id, toIndex) => {
      const from = TABS.findIndex(t => t.id === id);
      if (from < 0) return;
      const [tab] = TABS.splice(from, 1);
      TABS.splice(Math.max(0, Math.min(toIndex, TABS.length)), 0, tab);
      publish();
    },
    tabMove: () => {},
    tabReopen: () => {
      const url = recentlyClosed.pop();
      if (!url) return;
      const tab = makeTab(nextId++, url, url);
      TABS.push(tab);
      activeId = tab.id;
      publish();
    },
    back: () => { const t = TABS.find(x => x.id === activeId); if (t && t.histIndex > 0) { t.histIndex -= 1; t.url = t.history[t.histIndex]; publish(); } },
    forward: () => { const t = TABS.find(x => x.id === activeId); if (t && t.histIndex < t.history.length - 1) { t.histIndex += 1; t.url = t.history[t.histIndex]; publish(); } },
    reload: () => { const t = TABS.find(x => x.id === activeId); if (t) { t.loading = true; publish(); setTimeout(() => { t.loading = false; publish(); }, 900); } },
    stop: () => { const t = TABS.find(x => x.id === activeId); if (t) { t.loading = false; publish(); } },
    home: () => navigate(HOME),
    openBar: () => { emit('bar:open', { mode: 'url', value: (TABS.find(t => t.id === activeId) || {}).url || '' }); },
    find: (q) => { const t = TABS.find(x => x.id === activeId); if (t) { t.find = { open: true, text: q, result: q ? { activeMatchOrdinal: 1, matches: 3 } : null }; publish(); } },
    findStep: () => {},
    findClose: () => { const t = TABS.find(x => x.id === activeId); if (t) { t.find = { open: false, text: '', result: null }; publish(); } },
    zoomStep: () => {},
    zoomReset: () => {},
    minimize: () => {},
    maximize: () => {},
    close: () => {},
    fullscreen: () => {},
    openDownload: () => {},
    devtools: () => {},
  };

  const barApi = {
    onOpen: (cb) => on('bar:open', cb),
    onState: (cb) => on('bar:state', cb),
    submit: (value, newTab) => { window.__mockSubmitted = { value, newTab }; emit('bar:close'); },
    close: () => emit('bar:close'),
    complete: async (input) => {
      const value = input.trim();
      if (value.startsWith('!')) {
        if (!value.includes(' ')) {
          const map = { '!gh': 'https://github.com/', '!yt': 'https://www.youtube.com/', '!w': 'https://en.wikipedia.org/', '!ddg': 'https://duckduckgo.com/' };
          return map[value] || null;
        }
        return null;
      }
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([:/?#].*)?$/i.test(value)) return `https://${value}`;
      return null;
    },
    findClose: () => api.findClose(),
  };

  const findApi = {
    onOpen: (cb) => on('find:open', cb),
    onState: (cb) => on('find:state', cb),
    query: (text) => { window.__findQuery = text; },
    step: (dir) => { window.__findStep = dir; },
    close: () => { window.__findClosed = true; },
    blur: () => {},
    __emitOpen: (payload) => emit('find:open', payload),
  };
  Object.defineProperty(window, 'vitroFind', { value: findApi, configurable: true });
  Object.defineProperty(window, 'vitro', { value: api, configurable: true });
  Object.defineProperty(window, 'vitroBar', { value: barApi, configurable: true });
  barApi.__emitOpen = (payload) => emit('bar:open', payload);
  window.__mock = {
    state, publish, TABS,
    setActive: (id) => api.tabActivate(id),
    openBar: api.openBar,
    tabNew: api.tabNew,
  };

  publish();
})();
