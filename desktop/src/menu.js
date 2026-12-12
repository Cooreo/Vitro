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
