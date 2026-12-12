'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { accelFor } = require('../../src/keys');

test('plain letters are not accelerators', () => {
  assert.equal(accelFor({ key: 'k' }, 'linux'), null);
  assert.equal(accelFor({ key: 't' }, 'win32'), null);
});

test('ctrl shortcuts normalise', () => {
  assert.equal(accelFor({ key: 't', control: true }, 'linux'), 'Ctrl+t');
  assert.equal(accelFor({ key: 'L', control: true }, 'win32'), 'Ctrl+l');
  assert.equal(accelFor({ key: 'Tab', control: true }, 'linux'), 'Ctrl+Tab');
  assert.equal(accelFor({ key: 'Tab', control: true, shift: true }, 'linux'), 'Ctrl+Shift+Tab');
});

test('zoom keys collapse to one accelerator', () => {
  assert.equal(accelFor({ key: '=', control: true }, 'linux'), 'Ctrl+=');
  assert.equal(accelFor({ key: '+', control: true, shift: true }, 'linux'), 'Ctrl+Shift+=');
  assert.equal(accelFor({ key: '-', control: true }, 'linux'), 'Ctrl+-');
});

test('function keys work without modifiers', () => {
  assert.equal(accelFor({ key: 'F5' }, 'linux'), 'F5');
  assert.equal(accelFor({ key: 'f11' }, 'linux'), 'F11');
});

test('macOS uses command instead of control', () => {
  assert.equal(accelFor({ key: 't', meta: true }, 'darwin'), 'Ctrl+t');
  assert.equal(accelFor({ key: 't', control: true }, 'darwin'), null);
});

test('named navigation keys map', () => {
  assert.equal(accelFor({ key: 'PageDown', control: true, shift: true }, 'linux'), 'Ctrl+Shift+PgDown');
  assert.equal(accelFor({ key: 'ArrowLeft', alt: true }, 'linux'), 'Alt+Left');
});
