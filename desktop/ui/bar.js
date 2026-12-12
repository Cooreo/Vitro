/* eslint-disable */
'use strict';

(() => {

/* Command bar: type a URL, search or bang; Enter navigates, Esc closes. */

const api = window.vitroBar;
const form = document.getElementById('form');
const input = document.getElementById('input');
const badge = document.getElementById('badge');
const hint = document.getElementById('hint');

let completionToken = 0;

function selectAll() {
  input.focus();
  input.select();
}

api.onOpen(({ value }) => {
  input.value = value || '';
  hint.textContent = '';
  requestAnimationFrame(selectAll);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = input.value.trim();
  if (!value) { api.close(); return; }
  api.submit(value, event.altKey);
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    api.close();
  }
});

input.addEventListener('input', async () => {
  const text = input.value.trim();
  badge.textContent = text.startsWith('!') ? '!' : '⌘';
  const token = ++completionToken;
  if (!text) { hint.textContent = ''; return; }
  try {
    const url = await api.complete(text);
    if (token !== completionToken) return;
    hint.textContent = url || '';
  } catch (_) {
    hint.textContent = '';
  }
});

// The overlay is created hidden; focus the field as soon as it is shown.
window.addEventListener('focus', selectAll);
selectAll();
})();
