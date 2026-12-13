'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { DEFAULT_BANGS, SEARCH_ENGINES } = require('../assets/shared/js/vitro-core');
const browsers = ['Helium', 'Opera GX', 'Chrome', 'Firefox', 'Opera'];
const categories = ['bookmarks', 'history', 'engines'];
const files = { bookmarks: 'Bookmarks', history: 'History', engines: 'Web Data' };
const builtins = [...Object.values(DEFAULT_BANGS), ...Object.values(SEARCH_ENGINES)];
class SourceError extends Error {}
function chromiumTime(value) {
  // Subtract before reducing precision: Chromium timestamps exceed MAX_SAFE_INTEGER.
  const micros = BigInt(value) - 11644473600000000n;
  return Number((micros < 0n ? micros - 999n : micros) / 1000n);
}
function sourcePath(folder, name) {
  const file = path.join(folder, name);
  if (!fs.lstatSync(file).isFile()) throw new SourceError('Expected a regular file');
  return file;
}
function* bookmarks(folder, browser) {
  const file = sourcePath(folder, 'Bookmarks');
  if (fs.statSync(file).size > 64 * 1024 * 1024) throw new SourceError('Bookmarks exceeds 64 MiB');
  const { roots, version } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (version != null && version !== 1) throw new SourceError('Unsupported bookmark version');
  if (!roots || typeof roots !== 'object' || Array.isArray(roots))
    throw new SourceError('Invalid bookmark tree');
  const stack = Object.entries(roots)
    .reverse()
    .map(([key, node]) => ({ node, folders: [`Imported from ${browser}`], fallback: key }));
  while (stack.length) {
    const { node, folders, fallback } = stack.pop();
    if (node?.type === 'url') yield { url: node.url, title: node.name, folders };
    else if (Array.isArray(node?.children) && folders.length < 128) {
      const next = [...folders, String(node.name || fallback || 'Untitled folder')];
      for (let i = node.children.length - 1; i >= 0; i--)
        stack.push({ node: node.children[i], folders: next });
    } else throw new SourceError('Invalid or excessively deep bookmark tree');
  }
}
function checkSchema(db, key) {
  // Read-only compatibility bounds; never run Chromium migrations on a snapshot.
  const max = key === 'history' ? 75 : 160;
  const version = db.prepare('PRAGMA user_version').get().user_version;
  const meta = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get();
  if (
    version > max ||
    (meta &&
      db
        .prepare("SELECT value FROM meta WHERE key IN ('version','last_compatible_version')")
        .all()
        .some((row) => Number(row.value) > max))
  )
    throw new SourceError('Newer database schema');
}
function* records({ folder, browser }, key, temp) {
  const firefox = browser === 'Firefox';
  if (!firefox && key === 'bookmarks') return yield* bookmarks(folder, browser);
  const file = firefox ? 'places.sqlite' : files[key];
  const copy = path.join(temp, key);
  fs.copyFileSync(sourcePath(folder, file), copy, fs.constants.COPYFILE_EXCL);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(copy, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    if (!firefox) checkSchema(db, key);
    let query;
    if (firefox)
      query =
        key === 'bookmarks'
          ? `SELECT p.url, coalesce(b.title,p.title) AS title FROM moz_bookmarks b JOIN moz_places p ON b.fk=p.id WHERE b.type=1 ORDER BY b.dateAdded DESC`
          : 'SELECT url,title FROM moz_places WHERE last_visit_date IS NOT NULL ORDER BY last_visit_date DESC';
    else if (key === 'history')
      query =
        'SELECT url,title,last_visit_time,visit_count FROM urls ORDER BY last_visit_time DESC';
    else {
      const columns = db
        .prepare('PRAGMA table_info(keywords)')
        .all()
        .map((c) => c.name);
      const optional = [
        'prepopulate_id',
        'short_name',
        'post_params',
        'search_url_post_params',
        'starter_pack_id',
      ].filter((c) => columns.includes(c));
      query = `SELECT keyword,url${optional.map((c) => ',' + c).join('')} FROM keywords`;
    }
    const statement = db.prepare(query);
    statement.setReadBigInts(true);
    yield* statement.iterate();
  } finally {
    db.close();
  }
}
function safeLink(row) {
  if (typeof row?.url !== 'string' || row.url.length > 4096) return null;
  const url = URL.parse(row.url);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    return null;
  const link = { url: url.href, title: String(row.title || url.hostname).slice(0, 240) };
  if (row.folders) link.folders = row.folders;
  if (row.last_visit_time != null) {
    link.lastVisitTime = chromiumTime(row.last_visit_time);
    link.visitCount = Number(row.visit_count);
    if (
      !Number.isSafeInteger(link.visitCount) ||
      !Number.isFinite(new Date(link.lastVisitTime).getTime())
    )
      return null;
  }
  return link;
}
function engine(row) {
  const keyword = String(row.keyword || '')
    .trim()
    .replace(/^!/, '')
    .toLowerCase();
  if (
    !/^[\w.-]+$/.test(keyword) ||
    keyword in DEFAULT_BANGS ||
    Number(row.prepopulate_id || 0) ||
    Number(row.starter_pack_id || 0) ||
    row.post_params ||
    row.search_url_post_params
  )
    return null;
  const url = String(row.url || '').replaceAll('%s', '{searchTerms}');
  const sample = url.replaceAll('{searchTerms}', 'sample');
  if (
    !url.includes('{searchTerms}') ||
    /[{}]/.test(sample) ||
    !safeLink({ url: sample }) ||
    builtins.includes(url.replace('{searchTerms}', ''))
  )
    return null;
  // Never allow the search text to change the origin.
  if (!/^https?:\/\/[^/?#{}\\]+[/?#]/i.test(url)) return null;
  return { keyword, url, title: String(row.short_name || row.title || keyword).slice(0, 240) };
}
function reason(error) {
  if (error instanceof SourceError) return error.message;
  if (error.code === 'ENOENT') return 'File not found';
  if (['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) return 'File locked or access denied';
  if (error.code === 'ENOSPC') return 'Not enough temporary disk space';
  if (error.errcode === 1) return 'Unsupported table or column layout';
  return 'Corrupt or unreadable file';
}
function preview(options, temp) {
  const result = {};
  for (const key of categories) {
    if (!options.selected.includes(key)) continue;
    if (key === 'engines' && options.browser === 'Firefox') continue;
    parentPort.postMessage({ progress: key });
    const rows = [];
    let skipped = 0,
      truncated = false;
    try {
      for (const row of records(options, key, temp)) {
        if (options.previewOnly && rows.length + skipped >= 5000) {
          truncated = true;
          break;
        }
        const item = key === 'engines' ? engine(row) : safeLink(row);
        if (item) rows.push(item);
        else skipped++;
      }
      result[key] = { rows, skipped, truncated };
    } catch (error) {
      result[key] = { error: reason(error) };
    }
  }
  return result;
}
// The parent owns cleanup so a worker failure cannot strand a database copy.
async function scan(options, onProgress = () => {}) {
  if (!browsers.includes(options.browser)) throw Error('Unknown browser');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-snapshot-'));
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(__filename, { workerData: { options, temp } });
      worker.on('message', (message) => {
        if (message.progress) return onProgress(message.progress);
        for (const [key, batch] of Object.entries(message.result))
          console.info(
            `[import] ${options.browser} ${key}: ${batch.error || `read ${batch.rows.length + batch.skipped}`}`,
          );
        resolve(message.result);
      });
      worker.once('error', reject);
      worker.once('exit', () => reject(Error('Scan interrupted')));
    });
  } finally {
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
if (!isMainThread) parentPort.postMessage({ result: preview(workerData.options, workerData.temp) });

function library(directory) {
  const file = path.join(directory, 'imported.json');
  function read() {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      data = { bookmarks: [], history: [] };
    }
    if (!Object.hasOwn(data, 'engines')) data.engines = [];
    // Never silently discard records from an unreadable or incompatible store.
    for (const key of categories) {
      if (
        !Array.isArray(data[key]) ||
        data[key].some((row) => (key === 'engines' ? !engine(row) : !safeLink(row)))
      )
        throw Error('Invalid import store');
    }
    return data;
  }
  function write(data) {
    fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  function merge(incoming, save = false, reserved = []) {
    const data = read(),
      summary = {};
    for (const key of categories) {
      const batch = incoming[key];
      if (!batch) continue;
      if (batch.error) {
        summary[key] = { error: batch.error };
        continue;
      }
      const id = key === 'engines' ? 'keyword' : 'url';
      const seen = new Set(data[key].map((row) => row[id]));
      if (key === 'engines') for (const name of reserved) seen.add(name);
      const added = [];
      for (const row of batch.rows) {
        if (seen.has(row[id])) continue;
        seen.add(row[id]);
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
    if (save && Object.values(summary).some((row) => row.count)) {
      write(data);
      for (const [key, row] of Object.entries(summary))
        console.info(`[import] ${key}: wrote ${row.count || 0}`);
    }
    return summary;
  }
  function clear() {
    write({ ...read(), bookmarks: [], history: [] });
  }
  return { read, merge, clear };
}
module.exports = { browsers, categories, scan, library, chromiumTime };
