/*
 * Vitro shared core — bang router, custom bangs, and query resolution.
 * UMD-ish: attaches to window.VitroShared in browsers and module.exports in Node.
 * Loaded with <script src> in web UI, require() in Node tooling & tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VitroShared = factory();
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  /* ---------------------------------------------------------------- */
  /* !bang  Instant Router                                            */
  /* ---------------------------------------------------------------- */

  // Built-in curated bangs. Values are URL prefixes; the query tail is appended (URL-encoded).
  const DEFAULT_BANGS = {
    yt: 'https://www.youtube.com/results?search_query=',
    gh: 'https://github.com/search?q=',
    w: 'https://en.wikipedia.org/wiki/Special:Search?search=',
    r: 'https://www.reddit.com/search/?q=',
    ddg: 'https://duckduckgo.com/?q=',
    hn: 'https://news.ycombinator.com/search?q=',
    wiki2: 'https://en.wikipedia.org/wiki/Special:Search?search=',
    x: 'https://x.com/search?q=',
  };

  // Built-in quick-launch targets: bang/key => homepage (no query tail needed).
  const QUICK_LAUNCH = {
    yt: 'https://www.youtube.com/',
    gh: 'https://github.com/',
    w: 'https://en.wikipedia.org/',
    r: 'https://www.reddit.com/',
    ddg: 'https://duckduckgo.com/',
    hn: 'https://news.ycombinator.com/',
    x: 'https://x.com/',
  };

  function normalizeBang(raw) {
    if (!raw) return '';
    return String(raw).trim().replace(/^!/, '').toLowerCase().replace(/\s+/g, '');
  }

  function normalizeQuery(raw) {
    if (raw == null) return '';
    return String(raw).trim();
  }

  /**
   * Parse a raw input string. Returns { bang, query } or { bang: null, query }.
   * Accepts "!yt lofi" => { bang: 'yt', query: 'lofi' }
   *          "yt lofi" (with a trailing token) => likewise when bang is a known key.
   */
  function parseInput(raw) {
    const q = normalizeQuery(raw);
    if (!q) return { bang: null, query: '' };
    const bangMatch = /^!([\w.-]+)\s+([\s\S]*)$/.exec(q) || /^!([\w.-]+)$/.exec(q);
    if (bangMatch) return { bang: normalizeBang(bangMatch[1]), query: (bangMatch[2] || '').trim() };
    return { bang: null, query: q };
  }

  // Infer a known bang from the first token (e.g. "yt lo-fi" -> yt + "lo-fi").
  function inferKnownBang(trimmed, map) {
    const firstSpace = trimmed.indexOf(' ');
    if (firstSpace <= 0) return null;
    const candidate = normalizeBang(trimmed.slice(0, firstSpace));
    const tail = trimmed.slice(firstSpace + 1).trim();
    if (candidate && tail && map[candidate]) return { bang: candidate, query: tail };
    return null;
  }

  function isUrlLike(query) {
    const q = normalizeQuery(query).toLowerCase();
    if (!q) return false;
    if (/\s/.test(q)) return false;                                   // urls have no spaces
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(q)) return true;               // scheme://
    if (/^localhost([:/?#]|$)/.test(q)) return true;                   // localhost[:port]
    if (/^\d{1,3}(\.\d{1,3}){3}([:/?#]|$)/.test(q)) return true;       // ipv4
    if (/^(www\.|mail\.|mobile\.|m\.|blog\.|app\.|docs\.)/.test(q)) return true;
    // bare host: must contain a dot and no spaces, and look like a hostname
    if (/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}([:/?#]|$)/.test(q)) return true;
    return false;
  }

  /**
   * Resolve the search/navigation target for a raw query string.
   * bangMap: merged custom bangs + defaults (map bang => URL prefix).
   * Returns { kind: 'bang'|'url'|'search', url: string, bang?: string, query: string }.
   */
  function resolveInput(raw, bangMap) {
    const map = bangMap || Object.assign({}, DEFAULT_BANGS);
    let { bang, query } = parseInput(raw);
    if (!bang) {
      const inferred = inferKnownBang(normalizeQuery(raw), map);
      if (inferred) { bang = inferred.bang; query = inferred.query; }
    }
    if (bang && map[bang] && !query) {
      const home = QUICK_LAUNCH[bang];
      if (home) return { kind: 'bang', bang, query: '', url: home };
    }
    if (bang && map[bang]) {
      const tail = encodeURIComponent(query || '');
      return { kind: 'bang', bang, query, url: (map[bang] + tail) };
    }
    const target = normalizeQuery(raw);
    if (!target) return { kind: 'search', url: 'https://duckduckgo.com/?q=', query: '', bang: null };
    if (isUrlLike(target)) {
      const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(target)
        ? target
        : (/^(localhost|\d{1,3}(\.\d{1,3}){3})([:/?#]|$)/i.test(target) ? 'http://' + target : 'https://' + target);
      return { kind: 'url', url, query: target };
    }
    return {
      kind: 'search',
      url: 'https://duckduckgo.com/?q=' + encodeURIComponent(target),
      query: target,
    };
  }

  /** Quick-launch target for a bang (homepage), or null if unknown. */
  function quickLaunchUrl(bang) {
    return QUICK_LAUNCH[normalizeBang(bang)] || null;
  }

  /* ---------------------------------------------------------------- */
  /* Custom bangs (localStorage-backed, injectable store)              */
  /* ---------------------------------------------------------------- */

  const CUSTOM_BANGS_KEY = 'vitro.bangs';

  function makeMemoryStore() {
    const data = {};
    return {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
      key: (i) => Object.keys(data)[i] || null,
      get length() { return Object.keys(data).length; },
    };
  }

  function getDefaultStore() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (_) { /* access blocked */ }
    return makeMemoryStore();
  }

  function loadCustomBangs(store) {
    const s = store || getDefaultStore();
    try {
      const raw = s.getItem(CUSTOM_BANGS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      const out = {};
      for (const [k, v] of Object.entries(parsed)) {
        const bang = normalizeBang(k);
        const url = typeof v === 'string' ? v.trim() : '';
        if (bang && /^https?:\/\//i.test(url)) out[bang] = url;
      }
      return out;
    } catch (_) {
      return {};
    }
  }

  function addCustomBang(bang, url, store) {
    const s = store || getDefaultStore();
    const b = normalizeBang(bang);
    const u = typeof url === 'string' ? url.trim() : '';
    if (!b) throw new Error('bang key required');
    if (!/^https?:\/\//i.test(u)) throw new Error('bang must be http(s) URL prefix');
    const next = Object.assign({}, loadCustomBangs(s));
    next[b] = u;
    s.setItem(CUSTOM_BANGS_KEY, JSON.stringify(next));
    return b;
  }

  function removeCustomBang(bang, store) {
    const s = store || getDefaultStore();
    const b = normalizeBang(bang);
    const next = Object.assign({}, loadCustomBangs(s));
    delete next[b];
    s.setItem(CUSTOM_BANGS_KEY, JSON.stringify(next));
    return b;
  }

  // Merged builtin+custom lookup used by resolveInput / main process.
  function mergedBangs(store) {
    return Object.assign({}, DEFAULT_BANGS, loadCustomBangs(store));
  }

  /* ---------------------------------------------------------------- */
  /* Small utilities                                                  */
  /* ---------------------------------------------------------------- */

  return {
    DEFAULT_BANGS,
    QUICK_LAUNCH,
    CUSTOM_BANGS_KEY,
    normalizeBang,
    normalizeQuery,
    parseInput,
    isUrlLike,
    resolveInput,
    quickLaunchUrl,
    loadCustomBangs,
    addCustomBang,
    removeCustomBang,
    mergedBangs,
    makeMemoryStore,
    getDefaultStore,
  };
});
