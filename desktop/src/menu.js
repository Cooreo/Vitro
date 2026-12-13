const input = document.querySelector('input');
const output = document.querySelector('output');
function search(next, forward = true) {
  if (!input.value) output.textContent = '';
  browser.send('searchPage', { text: input.value, next, forward });
}
input.oninput = () => search(false);
input.onkeydown = (event) => {
  if (event.key === 'Enter') search(true, !event.shiftKey);
};
browser.onMatches((text) => {
  output.textContent = text;
});
browser.onPanel(({ panel, zoom, downloads }) => {
  for (const node of document.querySelectorAll('body > div')) node.hidden = node.id !== panel;
  document.querySelector('[data-action=reset]').textContent = zoom + '%';
  if (panel === 'find') {
    input.focus();
    input.select();
  }
  if (panel !== 'downloads') return;
  const items = document.querySelector('#items');
  items.textContent = downloads.length ? '' : 'No downloads this session';
  for (const row of downloads) {
    const entry = document.createElement('div');
    entry.className = 'tools';
    const label = document.createElement('div');
    label.textContent =
      row.name +
      ' · ' +
      (row.state === 'progressing'
        ? row.total
          ? Math.round((100 * row.bytes) / row.total) + '%'
          : Math.round(row.bytes / 1024) + ' KB'
        : row.state);
    entry.append(label);
    if (['starting', 'progressing', 'completed'].includes(row.state)) {
      const button = document.createElement('button');
      button.textContent = row.state === 'completed' ? 'Show in folder' : 'Cancel';
      button.onclick = () => browser.send('download', row.id);
      entry.append(button);
    }
    items.append(entry);
  }
});
document.querySelectorAll('[data-action]').forEach((button) => {
  const action = button.dataset.action;
  button.onclick = () => {
    if (action === 'prev' || action === 'match') search(true, action === 'match');
    else browser.send(action);
  };
});
document.onkeydown = (event) => {
  if (event.key === 'Escape') browser.send('page');
};

const glyphs = {
  new: 'M5 12h14M12 5v14',
  reopen: 'M4 11a8 8 0 1 1 2 7M4 5v6h6M12 8v5l3 2',
  close: 'M6 6l12 12M6 18 18 6',
  find: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  downloads: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  library: 'M6 4h12v17l-6-4-6 4z',
  settings:
    'M3 8h4m4 0h10M3 16h10m4 0h4M7 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
};
for (const button of document.querySelectorAll('#menu > button')) {
  button.insertAdjacentHTML(
    'afterbegin',
    `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${glyphs[button.dataset.action]}"/></svg>`,
  );
  const key = button.querySelector('kbd');
  if (key)
    key.textContent = browser.mac
      ? '⌘' + key.textContent.replace('Shift+', '⇧')
      : 'Ctrl+' + key.textContent;
}
