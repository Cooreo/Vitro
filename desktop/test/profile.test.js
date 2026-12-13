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
  assert.deepEqual(prefs.values, { theme: 'system', engine: 'Google' });
  assert.ok(prefs.set('theme', 'dark'));
  assert.ok(prefs.set('engine', 'Wikipedia'));
  assert.equal(prefs.set('engine', 'invalid'), false);
  assert.deepEqual(preferencesFile(dir).values, { theme: 'dark', engine: 'Wikipedia' });
});
