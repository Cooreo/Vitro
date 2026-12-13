'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, nativeImage } = require('electron');
const { wait, click } = require('./input');
require('../src/main');

// Native macOS titlebar buttons are outside the webContents bitmap.
function checkTrafficLights(win) {
  const { x, y } = win.getBounds();
  const file = app.getPath('userData') + '/titlebar.png';
  execFileSync('/usr/sbin/screencapture', ['-x', `-R${x},${y},86,40`, file]);
  const image = nativeImage.createFromPath(file).resize({ width: 86, height: 40 });
  const pixels = image.toBitmap();
  const counts = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    const [b, g, r] = pixels.subarray(i, i + 3);
    const left = (i / 4) % 86;
    if (left < 30 && r > 190 && g < 145 && b < 145) counts[0]++;
    if (left >= 30 && left < 50 && r > 190 && g > 145 && b < 120) counts[1]++;
    if (left >= 50 && r < 135 && g > 145 && b < 155) counts[2]++;
  }
  console.log('Red/yellow/green pixels in titlebar:', counts);
  assert.ok(
    counts.every((n) => n > 24),
    'Expected three native traffic lights',
  );
}

async function run() {
  await app.whenReady();
  const win = await wait('visible window', () =>
    BrowserWindow.getAllWindows().find((w) => w.isVisible()),
  );
  const wc = win.webContents;
  await delay(800);
  const buttons = await wc.executeJavaScript(`Array.from(document.querySelectorAll('aside button'))
    .filter(el => el.offsetWidth && el.offsetHeight).map(el => el.dataset.action)`);
  if (process.platform === 'darwin') {
    assert.deepEqual(buttons, []);
    console.log('macOS: custom controls hidden; native button position:', win.getWindowButtonPosition());
    checkTrafficLights(win);
  } else {
    assert.deepEqual(buttons, ['minimize', 'maximize', 'quit']);
    console.log(process.platform, 'custom controls:', buttons);
    await click(wc, '[data-action=maximize]');
    await wait('maximize', () => win.isMaximized());
    await delay(350);
    await click(wc, '[data-action=maximize]');
    await wait('unmaximize', () => !win.isMaximized());
    await delay(350);
    await click(wc, '[data-action=minimize]');
    await wait('minimize', () => win.isMinimized());
    win.restore();
    await wait('restore', () => !win.isMinimized());
    await delay(350);
    let requested = false;
    win.once('close', (event) => {
      event.preventDefault();
      requested = true;
    });
    await click(wc, '[data-action=quit]');
    await wait('close request', () => requested);
  }
  console.log('Frame check passed');
}
run().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
