/* eslint-disable */
'use strict';

(() => {
/**
 * Command bar behaviour: Ctrl+L stretches the rail droplet into this bar with
 * the current URL selected; Enter navigates, Esc collapses it back.
 */
const api = window.vitroBar;
if (!api) return;

const form = document.getElementById('form');
const input = document.getElementById('input');
const hint = document.getElementById('hint');
const zoom = document.getElementById('zoom');
const gooBack = document.getElementById('goo-back');

let completionToken = 0;

/** Phone-like URL display: keep the host, drop the noisy bits while typing. */
function selectAll() {
  input.focus();
  input.select();
}

function classify(text) {
  const value = text.trim();
  if (!value) return 'url';
  if (value.startsWith('!')) return 'bang';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return 'url';
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([:/?#].*)?$/i.test(value)) return 'url';
  if (/^localhost(:\d+)?/i.test(value)) return 'url';
  return 'search';
}

function grow() {
  // The goo backing shape stretches with the content, like liquid pulled along.
  const target = Math.max(44, Math.min(280, 44 + input.value.length * 6));
  gooBack.style.width = `${target}px`;
}

api.onOpen(({ value }) => {
  input.value = '';
  hint.textContent = '';
  document.body.dataset.mode = 'url';
  requestAnimationFrame(() => {
    input.value = value || '';
    selectAll();
    grow();
    updateCompletion();
  });
});

api.onState((state) => {
  if (!state) return;
  if (state.nav && state.nav.zoom && Math.abs(state.nav.zoom - 1) > 0.001) {
    zoom.hidden = false;
    zoom.textContent = `${Math.round(state.nav.zoom * 100)}%`;
  } else {
    zoom.hidden = true;
  }
  const url = state.nav ? String(state.nav.url || '') : '';
  document.body.dataset.insecure = url && !/^https:/i.test(url) && !/^vitro:/.test(url) ? 'true' : 'false';
});

async function updateCompletion() {
  const text = input.value;
  document.body.dataset.mode = classify(text);
  grow();
  if (!text.trim()) { hint.textContent = ''; return; }
  const token = ++completionToken;
  try {
    const url = await api.complete(text);
    if (token !== completionToken) return;
    hint.textContent = url || '';
  } catch (_) {
    hint.textContent = '';
  }
}

input.addEventListener('input', updateCompletion);

input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    api.close();
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    return;
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = input.value.trim();
  if (!value) { api.close(); return; }
  api.submit(value, event.altKey);
});

window.addEventListener('focus', selectAll);
selectAll();
})();
