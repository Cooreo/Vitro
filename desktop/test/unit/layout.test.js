'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { computeLayout, sameBounds, BAR_HEIGHT } = require('../../src/layout');
const { RAIL_WIDTH } = require('../../src/constants');

test('page fills the window to the right of the rail', () => {
  const { rail, page } = computeLayout({ width: 1280, height: 820 });
  assert.deepEqual(rail, { x: 0, y: 0, width: RAIL_WIDTH, height: 820 });
  assert.deepEqual(page, { x: RAIL_WIDTH, y: 0, width: 1280 - RAIL_WIDTH, height: 820 });
});

test('page is never negative width at tiny sizes', () => {
  const { page } = computeLayout({ width: 40, height: 30 });
  assert.equal(page.width, 0);
  assert.equal(page.height, 30);
});

test('closed command bar takes no space and no clicks', () => {
  const { bar } = computeLayout({ width: 1000, height: 700, barOpen: false });
  assert.equal(bar, null);
});

test('open command bar is only as big as the bar', () => {
  const { bar, page } = computeLayout({ width: 1000, height: 700, barOpen: true });
  assert.ok(bar);
  assert.equal(bar.height, BAR_HEIGHT);
  assert.equal(bar.y, 12);
  assert.equal(bar.x, RAIL_WIDTH + 14);
  assert.equal(bar.width, page.width - 28);
  assert.ok(bar.width < page.width);
});

test('command bar never exceeds the page area', () => {
  const { bar } = computeLayout({ width: 200, height: 40, barOpen: true });
  assert.ok(bar.height <= 40);
});

test('closed find bar takes no space', () => {
  const { find } = computeLayout({ width: 1280, height: 820, findOpen: false });
  assert.equal(find, null);
});

test('open find bar is sized to itself, inside the page area', () => {
  const { find, page } = computeLayout({ width: 1280, height: 820, findOpen: true });
  assert.ok(find);
  assert.equal(find.height, 40);
  assert.ok(find.width <= 336);
  assert.ok(find.x >= page.x);
  assert.ok(find.width < page.width);
});

test('find bar clamps to a tiny window', () => {
  const { find } = computeLayout({ width: 200, height: 30, findOpen: true });
  assert.ok(find.height <= 30);
  assert.ok(find.width >= 0);
});

test('sameBounds compares geometry', () => {
  assert.equal(sameBounds({ x: 1, y: 2, width: 3, height: 4 }, { x: 1, y: 2, width: 3, height: 4 }), true);
  assert.equal(sameBounds({ x: 1, y: 2, width: 3, height: 4 }, { x: 1, y: 2, width: 3, height: 5 }), false);
  assert.equal(sameBounds(null, { x: 1, y: 2, width: 3, height: 4 }), false);
});
