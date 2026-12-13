'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const core = require(path.join(__dirname, '..', 'js', 'vitro-core.js'));

test('resolves bang with tail', () => {
  const r = core.resolveInput('!yt lo-fi beats', core.mergedBangs());
  assert.equal(r.kind, 'bang');
  assert.equal(r.bang, 'yt');
  assert.equal(r.query, 'lo-fi beats');
  assert.equal(r.url, 'https://www.youtube.com/results?search_query=lo-fi%20beats');
});

test('bare bang goes home', () => {
  const r = core.resolveInput('!gh', core.mergedBangs());
  assert.equal(r.kind, 'bang');
  assert.equal(r.url, 'https://github.com/');
});

test('bang without explicit bang marker resolves when first token is a known bang', () => {
  const r = core.resolveInput('!ddg quantum computing', core.mergedBangs());
  assert.equal(r.kind, 'bang');
  assert.equal(r.bang, 'ddg');
});

test('plain host input becomes https url', () => {
  const r = core.resolveInput('github.com/Cooreo', core.mergedBangs());
  assert.equal(r.kind, 'url');
  assert.equal(r.url, 'https://github.com/Cooreo');
});

test('scheme-prefixed input passes through', () => {
  const r = core.resolveInput('https://example.com', core.mergedBangs());
  assert.equal(r.kind, 'url');
  assert.equal(r.url, 'https://example.com');
});

test('plain words go to DuckDuckGo search', () => {
  const r = core.resolveInput('which is the tallest building in Warsaw', core.mergedBangs());
  assert.equal(r.kind, 'search');
  assert.equal(
    r.url,
    'https://duckduckgo.com/?q=which%20is%20the%20tallest%20building%20in%20Warsaw'
  );
});

test('custom bangs round-trip through an injected store', () => {
  const store = core.makeMemoryStore();
  core.addCustomBang('mysite', 'https://example.com/search?q=', store);
  const r = core.resolveInput('mysite hello', core.mergedBangs(store));
  assert.equal(r.kind, 'bang');
  assert.equal(r.url, 'https://example.com/search?q=hello');
  core.removeCustomBang('mysite', store);
  assert.deepEqual(core.loadCustomBangs(store), {});
});

test('custom bang requires http(s) URL', () => {
  assert.throws(() => core.addCustomBang('bad', 'ftp://x', core.makeMemoryStore()));
});

test('blocklist matches default tracker domains and substrings', () => {
  assert.equal(core.matchesBlocklist('https://doubleclick.net/pagead'), true);
  assert.equal(core.matchesBlocklist('https://static.google-analytics.com/ga.js'), true);
  assert.equal(core.matchesBlocklist('https://analytics.google.com/gtag/js'), true);
  assert.equal(core.matchesBlocklist('https://github.com/Cooreo/Vitro'), false);
  assert.equal(core.matchesBlocklist(''), false);
});

test('blocklist matches hostname suffix (not false-positive on lookalikes)', () => {
  assert.equal(core.matchesBlocklist('https://not-doubleclick.net.evil.com/'), true); // suffix match
  assert.equal(core.matchesBlocklist('https://github.com/'), false);
});

test('parseInput splits bang tail correctly', () => {
  assert.deepEqual(core.parseInput('!w douglas adams'), { bang: 'w', query: 'douglas adams' });
  assert.deepEqual(core.parseInput('plain text'), { bang: null, query: 'plain text' });
});

test('desktop accepts local, secure and internal addresses', () => {
  for (const [text, target] of [
    ['localhost:1234', 'https://localhost:1234/'],
    ['127.0.0.1:8000/test', 'https://127.0.0.1:8000/test'],
    ['http://localhost:5000/', 'http://localhost:5000/'],
    ['example.org/path', 'https://example.org/path'],
    ['vitro://newtab', 'vitro://newtab/']
  ]) assert.equal(core.browserTarget(text), target);
});

test('desktop sends only explicit known bangs through the router', () => {
  const store = core.makeMemoryStore();
  core.addCustomBang('docs', 'https://example.org/?q=', store);
  assert.equal(core.browserTarget('!docs a b', store), 'https://example.org/?q=a%20b');
  assert.equal(core.browserTarget('!gh'), 'https://github.com/');
  for (const query of ['docs a b', 'gh test', '!unknown thing', 'a & b']) {
    assert.equal(core.browserTarget(query, store), 'https://www.google.com/search?q=' + encodeURIComponent(query));
  }
  assert.equal(core.browserTarget('   '), null);
});

test('engine selection only changes text searches', () => {
  assert.equal(core.browserTarget('a b', undefined, 'DuckDuckGo'), 'https://duckduckgo.com/?q=a%20b');
  assert.equal(core.browserTarget('a b', undefined, 'Wikipedia'), 'https://en.wikipedia.org/wiki/Special:Search?search=a%20b');
  for (const key of Object.keys(core.SEARCH_ENGINES)) {
    assert.equal(core.browserTarget('!gh', undefined, key), 'https://github.com/');
    assert.equal(core.browserTarget('example.org', undefined, key), 'https://example.org/');
  }
  assert.equal(core.browserTarget('a', undefined, 'constructor'), 'https://www.google.com/search?q=a');
});
