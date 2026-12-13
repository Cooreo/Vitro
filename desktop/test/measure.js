'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { wait, click } = require('./input');

// Linux /proc stat fields 14 and 15: user and system ticks across all threads.
function ticks() {
  const samples = new Map();
  for (const { pid } of app.getAppMetrics()) {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    samples.set(pid, Number(fields[11]) + Number(fields[12]));
  }
  return samples;
}

async function idleCPU(win, page) {
  const hz = Number(execFileSync('getconf', ['CLK_TCK']));
  const phase = () => page.executeJavaScript('phase');
  await wait('active animation', async () => win.isFocused() && (await phase()) > 0);
  const initial = await phase();
  const start = ticks();
  const then = performance.now();
  await delay(10000);
  const seconds = (performance.now() - then) / 1000;
  const end = ticks();
  assert.ok(win.isFocused() && (await phase()) > initial + 8);
  let total = 0;
  for (const [pid, count] of end) total += count - (start.get(pid) ?? 0);
  const usage = (100 * total) / hz / seconds;
  console.log(
    `Idle new tab: ${seconds.toFixed(3)} s, ${end.size} Electron processes, ${usage.toFixed(2)}% of one CPU core (animation active)`,
  );
}

async function checkPauses(win, page) {
  // Inspect both the scheduling gate and the phase, so Chromium simply
  // throttling an obscured surface would not by itself pass the test.
  async function paused(reason, condition) {
    await wait(reason, async () => condition() && (await page.executeJavaScript('!enabled')));
    const frozen = await page.executeJavaScript('phase');
    await delay(1000);
    assert.ok(condition());
    assert.equal(await page.executeJavaScript('phase'), frozen);
    return async () => {
      await wait(
        'resume',
        async () => win.isFocused() && (await page.executeJavaScript(`enabled && phase > ${frozen}`)),
      );
      console.log(`PASS blob paused for 1 s while ${reason}, then resumed`);
    };
  }
  const other = new BrowserWindow({ width: 200, height: 100 });
  other.focus();
  const focused = await paused('unfocused', () => !win.isFocused() && !win.isMinimized());
  other.destroy();
  win.focus();
  await focused();
  await click(win.webContents, '[data-action=minimize]');
  const restored = await paused('minimized', () => win.isMinimized());
  win.restore();
  win.focus();
  await restored();
}

async function checkWidth(win, view, width) {
  const wc = view.webContents;
  win.setBounds({ x: 40, y: 40, width, height: 840 });
  try {
    await wait('page resize', async () =>
      win.getBounds().width === width && view.getBounds().width === width &&
      (await wc.executeJavaScript('innerWidth')) === width);
  } catch (error) {
    console.error({width, window: win.getBounds(), content: win.contentView.getBounds(),
      view: view.getBounds(), viewport: await wc.executeJavaScript('innerWidth')});
    throw error;
  }
  const result = await wc.executeJavaScript(`(async () => {
    const box = canvas.getBoundingClientRect();
    const bar = document.querySelector('form').getBoundingClientRect();
    const logo = document.querySelector('h1').getBoundingClientRect();
    if (logo.top < 0 || !logo.height || box.top - logo.bottom < 40) throw Error('Insufficient logo clearance');
    const {width:w, height:h} = canvas;
    const start = phase;
    let n = 0;
    while (phase - start < Math.PI * 2) {
      const pixels = ctx.getImageData(0, 0, w, h).data;
      const alpha = (x, y) => pixels[4 * (y*w + x) + 3];
      if (!alpha(w/2, h/2)) throw Error('Empty blob');
      for (let i = 0; i < w; i++) if (alpha(i, 0) || alpha(i, h-1)) throw Error('Clipped vertically');
      for (let i = 0; i < h; i++) if (alpha(0, i) || alpha(w-1, i)) throw Error('Clipped horizontally');
      n++;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return { n, margin: Math.min(box.left, innerWidth - box.right), bar: bar.width,
      inside: box.top > 0 && box.bottom < innerHeight && bar.left > box.left && bar.right < box.right &&
        bar.top > box.top && bar.bottom < box.bottom && bar.height === 56 };
  })()`);
  assert.ok(result.inside && result.margin > 0 && result.n > 30 && result.bar === 640);
  console.log(
    `PASS ${width}px: ${result.bar}x56 bar, ${result.margin}px canvas side clearance, ${result.n} unclipped samples over one cycle`,
  );
}
module.exports = { idleCPU, checkPauses, checkWidth };
