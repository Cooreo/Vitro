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

test('bangs are case-insensitive', () => {
  const r = core.resolveInput('!GH electron', core.mergedBangs());
  assert.equal(r.kind, 'bang');
  assert.equal(r.bang, 'gh');
  assert.equal(r.url, 'https://github.com/search?q=electron');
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

test('localhost with a port is treated as a url', () => {
  const r = core.resolveInput('localhost:8080/page', core.mergedBangs());
  assert.equal(r.kind, 'url');
  assert.equal(r.url, 'http://localhost:8080/page');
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

test('custom bang overrides a built-in bang', () => {
  const store = core.makeMemoryStore();
  core.addCustomBang('gh', 'https://ghe.internal/search?q=', store);
  const r = core.resolveInput('!gh electron', core.mergedBangs(store));
  assert.equal(r.url, 'https://ghe.internal/search?q=electron');
});

test('parseInput splits bang tail correctly', () => {
  assert.deepEqual(core.parseInput('!w douglas adams'), { bang: 'w', query: 'douglas adams' });
  assert.deepEqual(core.parseInput('plain text'), { bang: null, query: 'plain text' });
});

test('empty input resolves to nothing useful', () => {
  const r = core.resolveInput('   ', core.mergedBangs());
  assert.equal(r.kind, 'search');
  assert.equal(r.query, '');
});
