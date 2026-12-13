'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const browsers = ['Helium', 'Chrome', 'Firefox', 'Opera'];
const categories = ['bookmarks', 'history'];
const limit = 5000;

function sourcePath(folder, name) {
  const file = path.join(folder, name);
  const info = fs.lstatSync(file);
  if (!info.isFile()) throw Error('Expected a regular file');
  return file;
}

function* chromiumBookmarks(folder) {
  const file = sourcePath(folder, 'Bookmarks');
  if (fs.statSync(file).size > 32 * 1024 * 1024) throw Error('Bookmarks file too large');
  const { roots } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const stack = Object.values(roots).reverse();
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'url') yield { url: node.url, title: node.name };
    if (Array.isArray(node.children)) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
  }
}

function* records(folder, firefox, category) {
  if (!firefox && category === 'bookmarks') return yield* chromiumBookmarks(folder);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(sourcePath(folder, firefox ? 'places.sqlite' : 'History'), {
    readOnly: true,
  });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    const query =
      category === 'bookmarks'
        ? `SELECT p.url, coalesce(b.title, p.title) AS title FROM moz_bookmarks b
         JOIN moz_places p ON b.fk=p.id WHERE b.type=1 ORDER BY b.dateAdded DESC`
        : firefox
          ? 'SELECT url, title FROM moz_places WHERE last_visit_date IS NOT NULL ORDER BY last_visit_date DESC'
          : 'SELECT url, title FROM urls WHERE last_visit_time > 0 ORDER BY last_visit_time DESC';
    yield* db.prepare(query + ' LIMIT ?').iterate(limit + 1);
  } finally {
    db.close();
  }
}

function safeLink(row) {
  if (typeof row.url !== 'string' || row.url.length > 4096) return null;
  const url = URL.parse(row.url);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return { url: url.href, title: String(row.title || url.hostname).slice(0, 240) };
}

function preview({ folder, browser, selected }) {
  if (!browsers.includes(browser)) throw Error('Unknown browser');
  const result = {};
  for (const key of categories) {
    if (!selected.includes(key)) continue;
    const rows = [];
    let skipped = 0,
      truncated = false;
    try {
      for (const row of records(folder, browser === 'Firefox', key)) {
        if (rows.length + skipped >= limit) {
          truncated = true;
          break;
        }
        const link = safeLink(row);
        if (link) rows.push(link);
        else skipped++;
      }
      result[key] = { rows, skipped, truncated };
    } catch (error) {
      result[key] = {
        error:
          error.code === 'ENOENT'
            ? 'Not found in this folder'
            : 'Cannot read file. Close the source browser and try again.',
      };
    }
  }
  return result;
}

// Parse other browsers' files off the UI thread. The renderer gets counts,
// never the user's filesystem paths or the raw database.
function scan(options) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: options });
    const timeout = setTimeout(() => worker.terminate(), 20000);
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      clearTimeout(timeout);
      if (code !== 0) reject(Error('Profile scan interrupted'));
    });
  });
}
if (!isMainThread) parentPort.postMessage(preview(workerData));

function library(directory) {
  const file = path.join(directory, 'imported.json');
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Object.fromEntries(categories.map((key) => [key, data[key].map(safeLink).filter(Boolean)]));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { bookmarks: [], history: [] };
    }
  }
  function merge(incoming, save = false) {
    const data = read();
    const summary = {};
    for (const key of categories) {
      const batch = incoming[key];
      if (!batch) continue;
      if (batch.error) {
        summary[key] = { error: batch.error };
        continue;
      }
      const seen = new Set(data[key].map((row) => row.url));
      const added = [];
      for (const row of batch.rows) {
        if (seen.has(row.url)) continue;
        seen.add(row.url);
        added.push(row);
      }
      data[key] = added.concat(data[key]);
      summary[key] = {
        count: added.length,
        duplicates: batch.rows.length - added.length,
        skipped: batch.skipped,
        truncated: batch.truncated,
      };
    }
    if (save) {
      fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    }
    return summary;
  }
  return { read, merge, clear: () => fs.rmSync(file, { force: true }) };
}
module.exports = { browsers, categories, scan, library };
