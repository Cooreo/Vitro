'use strict';
const { send } = browser;
const paths = {
  minimize:'M5 12h14', maximize:'M5 5h14v14H5z', quit:'M5 5l14 14M5 19L19 5',
  back:'M20 12H4m7-7-7 7 7 7', forward:'M4 12h16m-7-7 7 7-7 7',
  reload:'M20 10A8 8 0 1 0 19 16M20 4v6h-6', stop:'M6 6l12 12M6 18 18 6',
  menu:'M4 6h16M4 12h16M4 18h16', lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20'
};
function icon(name) {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
document.body.classList.toggle('mac', browser.mac);
const input = document.querySelector('input');
const buttons = {};
for (const button of document.querySelectorAll('button')) {
  buttons[button.dataset.action] = button;
  button.innerHTML = icon(button.dataset.action);
  button.onclick = () => send(button.dataset.action);
}
let current = '';
browser.onState(state => {
  current = state.url;
  if (document.activeElement !== input) input.value = current;
  document.querySelector('span').innerHTML = icon(current.startsWith('https:') ? 'lock' : 'globe');
  buttons.back.disabled = !state.back;
  buttons.forward.disabled = !state.forward;
  const action = state.loading ? 'stop' : 'reload';
  buttons.reload.dataset.action = action;
  buttons.reload.innerHTML = icon(action);
  buttons.reload.title = state.loading ? 'Stop' : 'Reload';
  buttons.maximize.title = state.maximized ? 'Restore' : 'Maximize';
});
input.onclick = () => input.select();
input.onblur = () => { input.value = current; };
browser.onAddress(() => { input.focus(); input.select(); });
input.onkeydown = event => {
  if (event.key === 'Escape') { input.blur(); send('page'); }
};
input.form.onsubmit = event => {
  event.preventDefault();
  const url = VitroShared.browserTarget(input.value);
  input.blur();
  if (url) send('navigate', url);
};
