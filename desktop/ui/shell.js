/* eslint-disable */
'use strict';

(() => {
/**
 * Rail renderer.
 *
 * Renders the state the main process sends: droplet tabs, the navigation blob,
 * find bar, window controls. It never keeps its own copy of tab state beyond
 * the last payload (so the UI cannot drift from what is actually loaded).
 */
const api = window.vitro;
if (!api) return;

const $ = (sel) => document.querySelector(sel);
const rail = $('#rail');
const tabsHost = $('#tabs');
const gooHost = $('#goo-shapes');
const spine = $('#goo-spine');

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let state = { tabs: [], activeId: null, nav: null, window: {}, dev: false };
const downloadButton = $('#downloads');
let downloadTimer = null;
const elements = new Map();   // tabId -> { tab, blob, accent }
let toastTimer = null;

/* ------------------------------------------------------------------ */
/* Droplets                                                            */
/* ------------------------------------------------------------------ */

function faviconFor(tab) {
  // Only cached icons served through the app's own vitro-asset:// scheme:
  // the document's CSP forbids remote images, and a rail must never phone home.
  return typeof tab.icon === 'string' && tab.icon.startsWith('vitro-asset://') ? tab.icon : null;
}

function initialsFor(tab) {
  const url = String(tab.url || '');
  if (/^vitro:/.test(url)) return '·';
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const label = (tab.title || host || '?').trim();
    const parts = label.split(/[\s·|–—-]+/).filter(Boolean);
    if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
    return label.slice(0, 2).toUpperCase();
  } catch (_) {
    return (tab.title || '?').slice(0, 2).toUpperCase();
  }
}

function renderGlyph(el, tab) {
  const glyph = el.querySelector('.glyph');
  glyph.textContent = '';
  if (tab.loading) {
    const spinner = document.createElement('span');
    spinner.className = 'spinner';
    glyph.appendChild(spinner);
    return;
  }
  const favicon = faviconFor(tab);
  if (favicon && !el.dataset.iconFailed) {
    const img = document.createElement('img');
    img.className = 'favicon';
    img.alt = '';
    img.addEventListener('error', () => {
      el.dataset.iconFailed = '1';
      renderGlyph(el, tab);
    }, { once: true });
    img.src = favicon;
    glyph.appendChild(img);
    return;
  }
  const initials = document.createElement('span');
  initials.className = 'initials';
  initials.textContent = initialsFor(tab);
  glyph.appendChild(initials);
}

function ensureTab(tab) {
  let entry = elements.get(tab.id);
  if (entry) return entry;

  // A div, not a button: nesting the close button inside a button is invalid
  // HTML and browsers hoist it out of the droplet.
  const el = document.createElement('div');
  el.className = 'tab';
  el.dataset.tabId = String(tab.id);
  el.setAttribute('role', 'tab');
  el.tabIndex = 0;

  const glyph = document.createElement('span');
  glyph.className = 'glyph';
  el.appendChild(glyph);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'close';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Close tab');
  close.addEventListener('click', (event) => {
    event.stopPropagation();
    absorbTab(tab.id);
  });
  el.appendChild(close);

  el.addEventListener('click', () => api.tabActivate(tab.id));
  el.addEventListener('pointerdown', (event) => beginDrag(event, tab.id, el));

  const blob = document.createElement('div');
  blob.className = 'goo-blob';
  const accent = document.createElement('div');
  accent.className = 'goo-blob accent';
  gooHost.appendChild(blob);
  gooHost.appendChild(accent);

  entry = { tab, el, blob, accent };
  elements.set(tab.id, entry);
  tabsHost.appendChild(el);
  return entry;
}

function absorbTab(id) {
  const entry = elements.get(id);
  if (entry && !reduceMotion()) {
    entry.el.classList.add('absorbing');
    // Let the droplet collapse into its neighbour before the tab really closes.
    setTimeout(() => api.tabClose(id), 170);
    return;
  }
  api.tabClose(id);
}

function positionBlobs() {
  const base = tabsHost.getBoundingClientRect();
  const items = [...elements.values()]
    .filter(entry => entry.el.isConnected)
    .map((entry) => {
      const r = entry.el.getBoundingClientRect();
      return { entry, top: r.top - base.top, height: r.height, active: Boolean(entry.tab.isActive) };
    })
    .sort((a, b) => a.top - b.top);

  if (!items.length) {
    spine.style.opacity = '0';
    return;
  }

  const first = items[0];
  const last = items[items.length - 1];
  spine.style.top = `${first.top + first.height / 2}px`;
  spine.style.height = `${Math.max(0, last.top + last.height / 2 - (first.top + first.height / 2))}px`;
  spine.style.opacity = items.length > 1 ? '1' : '0';

  for (const item of items) {
    const { entry, top, height, active } = item;
    entry.blob.style.top = `${top}px`;
    entry.blob.style.height = `${height}px`;
    entry.blob.style.opacity = '1';
    entry.blob.classList.toggle('active', active);
    entry.accent.style.top = `${top + height / 2 - 17}px`;
    entry.accent.style.height = '34px';
    entry.accent.style.opacity = active ? '0.9' : '0';
  }
}

let rafPending = false;
function scheduleBlobLayout() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    positionBlobs();
  });
}

/* ------------------------------------------------------------------ */
/* Tab list                                                            */
/* ------------------------------------------------------------------ */

function renderTabs() {
  const seen = new Set();
  for (const tab of state.tabs) {
    seen.add(tab.id);
    const entry = ensureTab(tab);
    entry.tab = tab;
    entry.el.classList.toggle('active', tab.id === state.activeId);
    entry.el.classList.toggle('loading', Boolean(tab.loading));
    entry.el.setAttribute('aria-selected', tab.id === state.activeId ? 'true' : 'false');
    entry.el.title = tab.title || tab.url || 'Tab';
    entry.el.draggable = false;
    renderGlyph(entry.el, entry.tab);
  }
  for (const [id, entry] of [...elements.entries()]) {
    if (seen.has(id)) continue;
    entry.el.remove();
    entry.blob.remove();
    entry.accent.remove();
    elements.delete(id);
  }
  scheduleBlobLayout();
}

/* Drag a droplet vertically to reorder. A small threshold preserves clicks. */
let drag = null;

function beginDrag(event, tabId, el) {
  if (event.button !== 0) return;
  // Never capture the pointer from the close button: pointer capture would
  // retarget its click to the tab itself and swallow the close.
  if (event.target && event.target.closest && event.target.closest('.close')) return;
  drag = { id: tabId, el, startY: event.clientY, active: false, pointerId: event.pointerId };
  el.setPointerCapture(event.pointerId);
  el.addEventListener('pointermove', onDragMove);
  el.addEventListener('pointerup', endDrag);
  el.addEventListener('pointercancel', endDrag);
}

function onDragMove(event) {
  if (!drag) return;
  if (!drag.active && Math.abs(event.clientY - drag.startY) < 6) return;
  drag.active = true;
  drag.el.classList.add('dragging');
  const ids = state.tabs.map(t => t.id);
  const others = [...tabsHost.querySelectorAll('.tab')].filter(el => el.dataset.tabId !== String(drag.id));
  const target = others.findIndex((el) => {
    const r = el.getBoundingClientRect();
    return event.clientY < r.top + r.height / 2;
  });
  const toIndex = target === -1 ? others.length : target;
  const fromIndex = ids.indexOf(drag.id);
  if (toIndex !== fromIndex) api.tabReorder(drag.id, toIndex);
}

function endDrag() {
  if (!drag) return;
  drag.el.classList.remove('dragging');
  drag.el.removeEventListener('pointermove', onDragMove);
  drag.el.removeEventListener('pointerup', endDrag);
  drag.el.removeEventListener('pointercancel', endDrag);
  drag = null;
}

/* ------------------------------------------------------------------ */
/* Navigation + window                                                 */
/* ------------------------------------------------------------------ */

function renderNav() {
  const nav = state.nav || {};
  const back = $('[data-action="back"]');
  const forward = $('[data-action="forward"]');
  const reload = $('[data-action="reload"]');
  if (back) back.disabled = !nav.canGoBack;
  if (forward) forward.disabled = !nav.canGoForward;
  if (reload) reload.title = nav.loading ? 'Stop loading' : 'Reload (Ctrl+R)';
  rail.dataset.loading = nav.loading ? 'true' : 'false';
  rail.dataset.maximized = state.window && state.window.maximized ? 'true' : 'false';
}

function renderDownloads() {
  const list = Array.isArray(state.downloads) ? state.downloads : [];
  const latest = list[list.length - 1];
  if (!latest) { downloadButton.hidden = true; return; }
  downloadButton.hidden = false;
  const done = latest.state === 'completed' || latest.state === 'interrupted';
  downloadButton.classList.toggle('done', done);
  const progress = !done && latest.total > 0 ? Math.min(1, latest.received / latest.total) : 0;
  downloadButton.style.setProperty('--progress', String(done ? 0 : Math.max(0.15, progress)));
  downloadButton.title = done
    ? `Downloaded ${latest.filename} — click to show`
    : `Downloading ${latest.filename}`;
  downloadButton.dataset.path = latest.savePath || '';

  clearTimeout(downloadTimer);
  if (done) downloadTimer = setTimeout(() => { downloadButton.classList.remove('done'); }, 4000);
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

function render() {
  renderTabs();
  renderNav();
  renderDownloads();
}

$('#new-tab').addEventListener('click', () => api.tabNew());

for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('click', () => {
    const action = button.dataset.action;
    const nav = state.nav || {};
    if (action === 'back') api.back();
    else if (action === 'forward') api.forward();
    else if (action === 'reload') {
      if (nav.loading) api.stop(); else api.reload();
    }
  });
}

$('#btn-minimize').addEventListener('click', () => api.minimize());
$('#btn-maximize').addEventListener('click', () => api.maximize());
$('#btn-close').addEventListener('click', () => api.close());

// Double-clicking the empty rail drags nothing but should toggle maximise,
// matching what a title bar does.
$('.brand').addEventListener('dblclick', () => api.maximize());

downloadButton.addEventListener('click', () => api.openDownload(downloadButton.dataset.path || ''));

window.addEventListener('resize', scheduleBlobLayout);
new ResizeObserver(scheduleBlobLayout).observe(tabsHost);

api.onState((next) => {
  state = next;
  render();
});

api.onDownload((record) => {
  if (!record) return;
  renderDownloads();
});

api.getState().then((initial) => {
  if (!initial) return;
  state = initial;
  render();
});

document.addEventListener('dragstart', (event) => event.preventDefault());
})();
