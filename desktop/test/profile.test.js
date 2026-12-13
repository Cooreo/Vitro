'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sessionFile } = require('../src/profile');
const { blocked } = require('../src/shield');

test('tab profile round trip keeps selected order but refuses unsafe schemes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-session-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = 'vitro://newtab/';
  const tabs = ['https://example.com/', home, 'file:///test'].map((url) => ({
    wc: { getURL: () => url },
  }));
  sessionFile(dir, home).save(tabs, tabs[1]);
  assert.deepEqual(sessionFile(dir, home).load(), {
    urls: ['https://example.com/', home, home],
    selected: 1,
  });
  sessionFile(dir, home).clear();
  assert.equal(sessionFile(dir, home).load().firstRun, true);
});

test('network rules block third-party ad scripts, not visited pages or lookalikes', () => {
  const ad = {
    url: 'https://ad.doubleclick.net/test',
    referrer: 'https://example.com/',
    resourceType: 'script',
  };
  assert.equal(blocked(ad), true);
  assert.equal(blocked({ ...ad, resourceType: 'mainFrame' }), false);
  assert.equal(blocked({ ...ad, url: 'https://not-doubleclick.net/test' }), false);
});

test('preferences default to system and Google, persist valid choices and reject unknown ones', (t) => {
  const { preferencesFile } = require('../src/profile');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-prefs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prefs = preferencesFile(dir);
  const defaults = { tint: true, motion: true, animateHome: true, restore: true };
  assert.deepEqual(prefs.values, { theme: 'system', engine: 'Google', ...defaults });
  for (const key of Object.keys(defaults)) {
    assert.ok(prefs.set(key, false));
    assert.equal(prefs.set(key, 'false'), false);
    assert.equal(preferencesFile(dir).values[key], false);
  }
  assert.ok(prefs.set('theme', 'dark'));
  assert.ok(prefs.set('engine', 'Wikipedia'));
  assert.equal(prefs.set('engine', 'invalid'), false);
  assert.deepEqual(preferencesFile(dir).values, {
    theme: 'dark',
    engine: 'Wikipedia',
    tint: false,
    motion: false,
    animateHome: false,
    restore: false,
  });
});

test('Chromium and Firefox imports use a read-only preview and deduplicate each collection', async (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { scan, library, categories } = require('../src/importer');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-import-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const store = library(folder);
  fs.writeFileSync(
    path.join(folder, 'Bookmarks'),
    JSON.stringify({
      roots: {
        bar: {
          children: [
            { type: 'url', name: 'An example', url: 'https://example.com' },
            { type: 'url', url: 'https://example.com/' },
            { type: 'url', url: 'javascript:alert(1)' },
          ],
        },
      },
    }),
  );
  const history = new DatabaseSync(path.join(folder, 'History'));
  history.exec(
    `CREATE TABLE urls (url,title,last_visit_time,visit_count); INSERT INTO urls VALUES ('https://example.com','site',11644473600000000,1)`,
  );
  history.close();
  for (const browser of ['Helium', 'Chrome', 'Opera']) {
    const batch = await scan({ folder, browser, selected: categories });
    assert.deepEqual(store.merge(batch).bookmarks, {
      count: 1,
      duplicates: 1,
      skipped: 1,
      truncated: false,
    });
    assert.equal(store.merge(batch).history.count, 1);
    assert.equal(store.read().bookmarks.length, 0);
    if (browser === 'Opera') store.merge(batch, true);
  }
  const places = new DatabaseSync(path.join(folder, 'places.sqlite'));
  places.exec(`CREATE TABLE moz_places (id,url,title,last_visit_date);
    INSERT INTO moz_places VALUES (1,'https://example.com','test',123),(2,'https://example.org','new',NULL);
    CREATE TABLE moz_bookmarks(fk,title,type,dateAdded);
    INSERT INTO moz_bookmarks VALUES (2,'firefox',1,123)`);
  places.close();
  const firefox = await scan({ folder, browser: 'Firefox', selected: categories });
  assert.equal(store.merge(firefox, true).history.duplicates, 1);
  assert.equal(store.read().bookmarks[0].title, 'firefox');
  store.clear();
  assert.deepEqual(store.read(), { bookmarks: [], history: [], engines: [] });
});

const { fixture } = require('./chromium-fixture');
const { discover, defaultRoots } = require('../src/discovery');
const { chromiumTime, scan, library, categories } = require('../src/importer');
function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-profile-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('Chromium microseconds convert to UTC Unix milliseconds without early rounding', () => {
  assert.equal(new Date(chromiumTime(0n)).toISOString(), '1601-01-01T00:00:00.000Z');
  assert.equal(chromiumTime(11644473600000000n), 0);
  assert.equal(chromiumTime(11644473599999999n), -1);
  assert.equal(
    new Date(chromiumTime(13348540800123999n)).toISOString(),
    '2024-01-01T00:00:00.123Z',
  );
});
test('discover existing profiles only across both Windows roots, macOS and Linux', async (t) => {
  const home = temporary(t);
  const roots = defaultRoots('win32', {
    LOCALAPPDATA: path.join(home, 'Local'),
    APPDATA: path.join(home, 'Roaming'),
  });
  const apple = defaultRoots('darwin', {}, home),
    linux = defaultRoots('linux', {}, home);
  const paths = [
    path.join(roots[0], 'Helium', 'User Data', 'Default'),
    path.join(roots[1], 'Helium', 'Profile 2'),
    path.join(apple[0], 'net.imput.helium', 'Default'),
    path.join(linux[0], 'helium', 'Default'),
    ...roots.map((root) => path.join(root, 'Opera Software', 'Opera GX Stable')),
    path.join(apple[0], 'com.operasoftware.OperaGX', 'Default'),
    path.join(linux[0], 'opera-gx', 'Profile 3'),
  ];
  paths.forEach(fixture);
  fs.mkdirSync(path.join(roots[0], 'Helium', 'Profile 9'));
  const found = await discover([...roots, ...apple, ...linux]);
  assert.deepEqual(found.map((p) => p.folder).sort(), paths.sort());
  assert.equal(found.filter((p) => p.browser === 'Helium').length, 4);
});
for (const browser of ['Helium', 'Opera GX'])
  test(`${browser} retains folders, visit metadata and custom templates without modifying source`, async (t) => {
    const dir = temporary(t),
      folder = fixture(path.join(dir, 'Default'));
    const snapshot = () =>
      fs.readdirSync(folder).map((name) => [name, fs.readFileSync(path.join(folder, name))]);
    const before = snapshot();
    const store = library(dir);
    fs.writeFileSync(
      path.join(dir, 'imported.json'),
      JSON.stringify({
        bookmarks: [{ title: 'Original', url: 'https://moon.example/' }],
        history: [],
      }),
    );
    const batch = await scan({ browser, folder, selected: categories });
    const result = store.merge(batch, true);
    assert.equal(result.bookmarks.duplicates, 2);
    assert.equal(result.engines.skipped, 2);
    const data = store.read();
    assert.deepEqual(data.bookmarks[0].folders, [
      `Imported from ${browser}`,
      'Bookmarks bar',
      'Astronomy',
    ]);
    assert.equal(data.bookmarks[1].title, 'Original');
    assert.equal(data.history[0].lastVisitTime, 1704067200123);
    assert.equal(data.history[0].visitCount, 7);
    assert.equal(data.engines[0].keyword, 'sky');
    assert.equal(data.engines[0].url, 'https://sky.example/search?q={searchTerms}&lang=en');
    assert.equal(store.merge(batch, true).engines.duplicates, 1);
    assert.deepEqual(store.read(), data);
    assert.deepEqual(snapshot(), before);
  });
test('corrupt, missing and newer source files are isolated by category', async (t) => {
  const folder = fixture(temporary(t));
  const options = { folder, browser: 'Helium', selected: categories };
  fs.rmSync(path.join(folder, 'Web Data'));
  fs.writeFileSync(path.join(folder, 'History'), 'broken');
  const partial = await scan(options);
  assert.equal(partial.bookmarks.rows.length, 3);
  assert.match(partial.engines.error, /not found/);
  assert.match(partial.history.error, /Corrupt/);
  const folder2 = fixture(temporary(t));
  const db = new (require('node:sqlite').DatabaseSync)(path.join(folder2, 'History'));
  db.exec("CREATE TABLE meta(key,value); INSERT INTO meta VALUES ('version',9999)");
  db.close();
  const newer = await scan({ ...options, folder: folder2 });
  assert.match(newer.history.error, /Newer/);
  assert.equal(newer.engines.rows.length, 1);
  assert.equal(library(folder2).merge(newer, true, ['sky']).engines.count, 0);
});

const { selectRelease, download } = require('../src/updates');
const digest =
  'sha256:' + require('node:crypto').createHash('sha256').update('fixture').digest('hex');
function release(version, flavor = 'Setup') {
  return {
    tag_name: 'v' + version,
    assets: [{ state: 'uploaded', size: 7, digest, name: `Vitro-${flavor}-${version}-x64.exe` }],
  };
}
test('Windows releases require exact flavor, newer stable version and a SHA-256 digest', () => {
  const releases = [
    release('0.10.0'),
    release('0.11.0', 'Portable'),
    release('0.9.0'),
    { ...release('1.0.0'), draft: true },
    { ...release('1.1.0'), prerelease: true },
    { tag_name: 'v2.0.0', assets: [] },
  ];
  assert.equal(selectRelease(releases, '0.3.0', false).version, '0.10.0');
  assert.equal(selectRelease(releases, '0.3.0', true).version, '0.11.0');
  assert.equal(selectRelease(releases, '0.10.0', false), undefined);
  releases[0].assets[0].digest = null;
  assert.throws(() => selectRelease(releases, '0.3.0', false), /Unverifiable/);
});
test('Windows update downloads reject corrupt, incomplete and oversized data before exposing a file', async (t) => {
  const dir = temporary(t);
  const update = selectRelease([release('0.4.0')], '0.3.0', false);
  const request = (body) => async (url) => ({ ok: true, url, body: new Response(body).body });
  for (const body of ['forgery', 'bad', 'oversized']) {
    await assert.rejects(download(update, dir, request(body)));
    assert.deepEqual(fs.readdirSync(dir), []);
  }
  const file = await download(update, dir, request('fixture'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'fixture');
});

test('automatic Windows checks persist the daily limit; manual checks and consent are independent', async (t) => {
  const { windowsUpdates } = require('../src/updates');
  const folder = temporary(t);
  const events = [];
  const win = { isFocused: () => true, isDestroyed: () => false };
  const app = { getVersion: () => '0.3.0', getPath: () => folder, quit: () => events.push('quit') };
  const answers = [1, 0, 1];
  const dialog = { showMessageBox: async () => ({ response: answers.shift() }) };
  const shell = {
    showItemInFolder: () => events.push('reveal'),
    openPath: async () => {
      events.push('open');
      return '';
    },
  };
  t.mock.method(global, 'fetch', async (url) => {
    if (url.startsWith('https://api.github.com/')) {
      events.push('check');
      return Response.json([release('0.4.0'), release('0.4.0', 'Portable')]);
    }
    events.push('download');
    return { ok: true, url, body: new Response('fixture').body };
  });
  const create = () => windowsUpdates(win, { app, dialog, shell });
  await create().check();
  await create().check();
  assert.deepEqual(events, ['check']);
  await create().check(true);
  assert.deepEqual(events, ['check', 'check', 'download', 'reveal']);
});
