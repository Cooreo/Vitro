/* eslint-disable */
'use strict';

(() => {
/**
 * Find bar. The main process drives the state (query + match counts); this
 * document only renders it and forwards keystrokes.
 */
const api = window.vitroFind;
if (!api) return;

const input = document.getElementById('find-input');
const count = document.getElementById('find-count');

function paint(payload) {
  const text = payload && typeof payload.text === 'string' ? payload.text : '';
  const result = payload && payload.result;
  if (document.activeElement !== input) input.value = text;
  if (result && result.matches > 0) {
    count.textContent = `${result.activeMatchOrdinal || 1}/${result.matches}`;
    count.classList.remove('empty');
  } else if (text) {
    count.textContent = '0/0';
    count.classList.add('empty');
  } else {
    count.textContent = '';
    count.classList.remove('empty');
  }
}

api.onOpen((payload) => {
  const text = (payload && payload.text) || '';
  input.value = text || '';
  count.textContent = '';
  requestAnimationFrame(() => { input.focus(); input.select(); });
});

api.onState(({ find }) => paint(find));

input.addEventListener('input', () => {
  api.query(input.value);
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    api.close();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    api.step(event.shiftKey ? -1 : 1);
    return;
  }
  if (event.key === 'F3') {
    event.preventDefault();
    api.step(1);
  }
});

document.getElementById('find-prev').addEventListener('click', () => api.step(-1));
document.getElementById('find-next').addEventListener('click', () => api.step(1));
document.getElementById('find-close').addEventListener('click', () => api.close());

window.addEventListener('focus', () => {
  input.focus();
  input.select();
});

// Clicking into the page should dismiss find, like every other browser.
window.addEventListener('blur', () => {
  api.blur();
});
})();
