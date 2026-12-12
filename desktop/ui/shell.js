/* eslint-disable */
'use strict';

(() => {

/* Step 1 renderer: render tab state, wire window + navigation buttons. */

const api = window.vitro;

const ICONS = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  forward: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  reload: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4h-4"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  minimize: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  maximize: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
};

let state = { tabs: [], activeId: null, nav: null, window: {} };

const $ = (sel) => document.querySelector(sel);

function button(label, iconKey, onClick, disabled) {
  const el = document.createElement('button');
  el.className = 'icon-button';
  el.type = 'button';
  el.title = label;
  el.setAttribute('aria-label', label);
  el.innerHTML = ICONS[iconKey];
  if (disabled) el.disabled = true;
  el.addEventListener('click', onClick);
  return el;
}

function renderTabs() {
  const host = $('#tabs');
  host.textContent = '';
  for (const tab of state.tabs) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `tab${tab.isActive ? ' active' : ''}${tab.loading ? ' loading' : ''}`;
    el.dataset.tabId = String(tab.id);
    el.title = tab.title || tab.url || 'New tab';
    el.setAttribute('aria-label', tab.title || 'Tab');
    el.setAttribute('aria-selected', tab.isActive ? 'true' : 'false');

    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = (tab.title || tab.url || 'New tab').slice(0, 2).toUpperCase();
    el.appendChild(label);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.textContent = '×';
    close.title = 'Close tab';
    close.setAttribute('aria-label', `Close ${tab.title || 'tab'}`);
    close.addEventListener('click', (ev) => {
      ev.stopPropagation();
      api.tabClose(tab.id);
    });
    el.appendChild(close);

    el.addEventListener('click', () => api.tabActivate(tab.id));
    el.addEventListener('pointerdown', (ev) => beginDrag(ev, tab.id, el));
    host.appendChild(el);
  }
}

function renderBottom() {
  const nav = state.nav || {};
  const host = $('#rail-bottom');
  host.textContent = '';
  host.appendChild(button('Back', 'back', () => api.back(), !nav.canGoBack));
  host.appendChild(button('Forward', 'forward', () => api.forward(), !nav.canGoForward));
  host.appendChild(button(nav.loading ? 'Stop' : 'Reload', nav.loading ? 'stop' : 'reload',
    () => (nav.loading ? api.stop() : api.reload())));
  host.appendChild(button('New tab', 'plus', () => api.tabNew()));
  host.appendChild(button('Minimize', 'minimize', () => api.minimize()));
  host.appendChild(button('Maximize', 'maximize', () => api.maximize()));
}

/* Drag a droplet up/down to reorder tabs. A short threshold keeps plain
   clicks working; the drop index is computed from the pointer position. */
let drag = null;

function beginDrag(event, tabId, el) {
  if (event.button !== 0) return;
  drag = {
    id: tabId,
    el,
    startY: event.clientY,
    active: false,
    pointerId: event.pointerId,
  };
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
  const tabs = [...document.querySelectorAll('#tabs .tab')];
  const index = tabs.findIndex(t => t.dataset.tabId === String(drag.id));
  const others = tabs.filter(t => t !== drag.el);
  const target = others.findIndex((t) => {
    const r = t.getBoundingClientRect();
    return event.clientY < r.top + r.height / 2;
  });
  const toIndex = target === -1 ? others.length : target;
  if (toIndex !== index) api.tabReorder(drag.id, toIndex);
}

function endDrag() {
  if (!drag) return;
  drag.el.classList.remove('dragging');
  drag.el.removeEventListener('pointermove', onDragMove);
  drag.el.removeEventListener('pointerup', endDrag);
  drag.el.removeEventListener('pointercancel', endDrag);
  drag = null;
}

function render() {
  document.body.classList.toggle('maximized', Boolean(state.window && state.window.maximized));
  renderTabs();
  renderBottom();
}

api.onState((next) => {
  state = next;
  render();
});

api.getState().then((initial) => {
  if (initial) {
    state = initial;
    render();
  }
});

// Window buttons keyboard shortcuts are handled in main; keep the page from
// doing anything with stray drags on the rail.
document.addEventListener('dragstart', (e) => e.preventDefault());
})();
