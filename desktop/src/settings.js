'use strict';
const output = document.querySelector('output');
settings.onChange((values) => {
  const { theme, engine } = values;
  for (const box of document.querySelectorAll('[type=checkbox][name]'))
    box.checked = values[box.name];
  for (const radio of document.querySelectorAll('input[type=radio]'))
    radio.checked = radio.value === theme;
  document.querySelector('#engine').value = engine;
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
    `${row.title} ${row.url} ${row.folders?.join(' ') || ''}`.toLowerCase().includes(term),
  );
  list.textContent = rows.length ? '' : 'No matching links';
  const folders = new Map();
  for (const row of rows.slice(0, limit)) {
    let container = list;
    const branch = [];
    for (const name of row.folders || []) {
      branch.push(name);
      const id = JSON.stringify(branch);
      if (!folders.has(id)) {
        const group = document.createElement('li');
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = name;
        details.open = true;
        const children = document.createElement('ul');
        details.append(summary, children);
        group.append(details);
        container.append(group);
        folders.set(id, children);
      }
      container = folders.get(id);
    }
    const li = document.createElement('li');
    const anchor = document.createElement('a');
    anchor.textContent = row.title;
    anchor.href = row.url;
    anchor.title = row.url;
    anchor.referrerPolicy = 'no-referrer';
    li.append(anchor, document.createTextNode(new URL(row.url).hostname));
    if (row.lastVisitTime != null)
      li.append(
        document.createTextNode(
          ` · ${new Date(row.lastVisitTime).toLocaleString()} · Visits: ${row.visitCount}`,
        ),
      );
    container.append(li);
  }
  more.hidden = rows.length <= limit;
  more.onclick = () => render(limit + 50);
}
async function refreshLibrary() {
  try {
    links = await settings.library();
    counts();
    if (!links.bookmarks.length && links.history.length) category.value = 'history';
    query.oninput = category.onchange = () => render();
    render();
    const shortcuts = document.querySelector('#shortcuts');
    shortcuts.hidden = !links.engines.length;
    const list = shortcuts.querySelector('ul');
    list.replaceChildren();
    for (const row of links.engines) {
      const li = document.createElement('li');
      li.textContent = `!${row.keyword} · ${row.title} · ${new URL(row.url).hostname}`;
      list.append(li);
    }
  } catch {
    output.textContent = 'Could not read imported links.';
  }
}
refreshLibrary();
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

const $ = (selector) => document.querySelector(selector);
const dialog = $('#transfer');
const profile = $('#profile');
const start = $('#start');
const dismiss = $('#dismiss');
const totals = $('#totals');
const labels = { bookmarks: 'Bookmarks', history: 'History', engines: 'Search engines' };
const selected = () => Array.from(dialog.querySelectorAll('input:checked'), (node) => node.value);
let running = false;
dialog.oncancel = (event) => {
  if (running) event.preventDefault();
};
dismiss.onclick = () => dialog.close();
dialog.onchange = () => {
  start.disabled = !selected().length;
};
function showProfiles(profiles) {
  $('#discovery').textContent = profiles.length
    ? 'Choose a browser to bring over bookmarks, history and search shortcuts.'
    : 'No Helium or Opera GX profiles with bookmarks found in the default locations.';
  for (const browser of new Set(profiles.map((p) => p.browser))) {
    const button = document.createElement('button');
    button.textContent = browser;
    button.dataset.browser = browser;
    button.onclick = () => {
      $('#transfer-title').textContent = `Import from ${browser}`;
      profile.replaceChildren();
      profiles.forEach((p, index) => {
        if (p.browser === browser) profile.add(new Option(p.folder.split(/[\\/]/).pop(), index));
      });
      profile.onchange = () => {
        $('#location').textContent = profiles[profile.value].folder;
      };
      profile.onchange();
      for (const box of dialog.querySelectorAll('input')) box.checked = true;
      $('#choices').hidden = start.hidden = start.disabled = false;
      totals.replaceChildren();
      dismiss.textContent = 'Cancel';
      dialog.showModal();
    };
    $('#sources').append(button);
  }
}
settings
  .profiles()
  .then(showProfiles)
  .catch(() => {
    $('#discovery').textContent = 'Could not check browser locations.';
  });
settings.onProgress((key) => {
  totals.textContent = `Reading ${labels[key]}…`;
});
start.onclick = async () => {
  if (running || !selected().length) return;
  running = true;
  const keys = selected();
  start.hidden = dismiss.disabled = $('#choices').hidden = true;
  totals.textContent = 'Checking profile…';
  try {
    const result = await settings.importProfile(Number(profile.value), keys);
    if (!result?.summary)
      throw Error(result?.error || 'Import interrupted. Keep Settings open and try again.');
    totals.replaceChildren();
    $('#transfer-title').textContent = 'Import summary';
    for (const [key, row] of Object.entries(result.summary)) {
      const section = document.createElement('section');
      const name = document.createElement('strong');
      name.textContent = labels[key];
      const stats = document.createElement('div');
      stats.textContent = `${row.count || 0} imported · ${(row.duplicates || 0) + (row.skipped || 0)} skipped · ${row.error ? 1 : 0} failed`;
      section.append(name, stats);
      const notes = [];
      if (row.error) notes.push(row.error);
      if (row.duplicates) notes.push(`${row.duplicates} already present or repeated`);
      if (row.skipped)
        notes.push(
          `${row.skipped} ${key === 'engines' ? 'built-in or unsupported' : 'unsupported records'}`,
        );
      if (notes.length) {
        const note = document.createElement('small');
        note.textContent = notes.join(' · ');
        section.append(note);
      }
      totals.append(section);
    }
    await refreshLibrary();
  } catch (error) {
    $('#transfer-title').textContent = 'Import interrupted';
    totals.textContent = error.message;
  } finally {
    running = dismiss.disabled = false;
    dismiss.textContent = 'Done';
    dismiss.focus();
  }
};

settings.updates().then((info) => {
  if (!info) return;
  $('#updates').hidden = false;
  $('#version').textContent =
    `Vitro ${info.version} · Windows ${info.portable ? 'portable' : 'installer'} · Checks daily`;
  const button = $('#check-update');
  button.onclick = async () => {
    button.disabled = true;
    const status = $('#update-status');
    status.textContent = 'Checking GitHub for a stable update…';
    try {
      const result = await settings.updates(true);
      status.textContent = result?.message || 'Return to Settings and try again.';
    } catch {
      status.textContent = 'Could not check for updates.';
    } finally {
      button.disabled = false;
    }
  };
});
