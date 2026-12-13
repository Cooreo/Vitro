'use strict';
const output = document.querySelector('output');
settings.onChange((values) => {
  const { theme, engine } = values;
  for (const box of document.querySelectorAll('[type=checkbox]')) box.checked = values[box.name];
  for (const radio of document.querySelectorAll('input[type=radio]'))
    radio.checked = radio.value === theme;
  document.querySelector('select').value = engine;
});
document.addEventListener('change', async ({ target }) => {
  if (!target.name) return;
  const ok = await settings.set(
    target.name,
    target.type === 'checkbox' ? target.checked : target.value,
  );
  output.textContent = ok ? 'Saved' : 'Could not save settings';
});

const library = document.querySelector('#library');
const query = library.querySelector('input');
const category = library.querySelector('select');
const more = library.querySelector('#more');
let links;
function showLibrary() {
  library.scrollIntoView({ block: 'start' });
  query.focus({ preventScroll: true });
}
settings.onLibrary(showLibrary);
function counts() {
  const { bookmarks, history } = links;
  library.querySelector('#counts').textContent =
    bookmarks.length || history.length
      ? `Bookmarks: ${bookmarks.length} · History: ${history.length} · Links only, not signed-in accounts.`
      : 'No links imported yet. Use setup to choose bookmarks or history.';
  library.querySelector('#clear').hidden = !bookmarks.length && !history.length;
}
function render(limit = 50) {
  const list = library.querySelector('ul');
  const term = query.value.trim().toLowerCase();
  const rows = links[category.value].filter((row) =>
    `${row.title} ${row.url}`.toLowerCase().includes(term),
  );
  list.textContent = rows.length ? '' : 'No matching links';
  for (const row of rows.slice(0, limit)) {
    const li = document.createElement('li');
    const anchor = document.createElement('a');
    anchor.textContent = row.title;
    anchor.href = row.url;
    anchor.title = row.url;
    anchor.referrerPolicy = 'no-referrer';
    li.append(anchor, document.createTextNode(new URL(row.url).hostname));
    list.append(li);
  }
  more.hidden = rows.length <= limit;
  more.onclick = () => render(limit + 50);
}
settings
  .library()
  .then((data) => {
    links = data;
    counts();
    if (!data.bookmarks.length) category.value = 'history';
    query.oninput = category.onchange = () => render();
    render();
  })
  .catch(() => {
    output.textContent = 'Could not read imported links.';
  });
library.querySelector('#clear').onclick = async () => {
  if (!confirm('Remove all imported links from Vitro? Your original browser is unaffected.'))
    return;
  try {
    links = await settings.library(true);
    counts();
    render();
  } catch {
    output.textContent = 'Could not clear imported links.';
  }
};
