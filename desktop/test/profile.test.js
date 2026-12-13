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
    `CREATE TABLE urls (url,title,last_visit_time); INSERT INTO urls VALUES ('https://example.com','site',10)`,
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
  assert.deepEqual(store.read(), { bookmarks: [], history: [] });
});
