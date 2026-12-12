'use strict';

/**
 * Dev render harness — no Electron required.
 *
 * Starts a headless Chromium (located via $VITRO_CHROMIUM or `chromium` on
 * PATH), opens the *real* Vitro UI documents, drives them through the DOM, and
 * writes screenshots to desktop/test/render/out/.
 *
 * This is a development aid: it does not prove Electron behaviour, only that
 * the CSS/JS render as intended.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { waitForBrowser, newPage } = require('./cdp');

const UI_DIR = path.join(__dirname, '..', '..', 'ui');
const OUT_DIR = path.join(__dirname, 'out');
const MOCK = path.join(__dirname, 'mock-bridge.js');

const CHROMIUM = process.env.VITRO_CHROMIUM || process.env.CHROME_PATH || 'chromium';
const PORT = Number(process.env.VITRO_CDP_PORT || 9334);

function fileUrl(file, query = '') {
  const url = `file://${file.replace(/\\/g, '/')}`;
  return query ? `${url}?${query}` : url;
}

async function launchChromium(userDataDir) {
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];
  const child = spawn(CHROMIUM, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  child.stderr.on('data', (buf) => log.push(buf.toString()));
  child.stdout.on('data', (buf) => log.push(buf.toString()));
  child.on('exit', (code) => { if (code) console.error(`[preview] chromium exited ${code}\n${log.join('')}`); });
  await waitForBrowser(PORT, 40000);
  return child;
}

/** Fake the page area next to the rail so screenshots look like the real shell. */
async function paintPageBackdrop(session, { title, url, dark = false }) {
  await session.eval(`(() => {
    const color = ${dark} ? '#101317' : '#f6f7f9';
    document.documentElement.style.background = color;
    document.body.style.background = 'transparent';
    const old = document.getElementById('preview-page');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'preview-page';
    el.style.cssText = 'position:fixed;left:64px;top:0;right:0;bottom:0;z-index:-1;padding:56px 64px;font:700 46px/1.1 system-ui,sans-serif;color:' + (${dark} ? '#e8eef5' : '#0f1218') + ';letter-spacing:-0.025em';
    el.textContent = ${JSON.stringify(title)};
    document.body.appendChild(el);
    const sub = document.createElement('div');
    sub.style.cssText = 'position:fixed;left:64px;bottom:48px;z-index:-1;font:400 15px system-ui;color:#7b8794';
    sub.textContent = ${JSON.stringify(url)};
    document.body.appendChild(sub);
  })()`);
}

async function shot(session, name) {
  const file = path.join(OUT_DIR, `${name}.png`);
  await session.screenshot(file);
  console.log(`[preview] wrote ${path.relative(process.cwd(), file)}`);
  return file;
}

const MOCK_SOURCE = fs.readFileSync(MOCK, 'utf8');

async function openDocument(port, file, query, scripts = []) {
  const session = await newPage(port, 'about:blank');
  for (const script of scripts) {
    await session.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
  }
  await session.send('Page.navigate', { url: fileUrl(file, query) });
  return session;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const userDataDir = path.join(os.tmpdir(), `vitro-preview-${Date.now()}`);
  const chromium = await launchChromium(userDataDir);
  const pages = [];

  try {
    const W = 1280;
    const H = 820;

    // 1. Shell, three tabs, second one active.
    const shell = await openDocument(PORT, path.join(UI_DIR, 'index.html'), 'scenario=basic', [MOCK_SOURCE]);
    pages.push(shell);
    await shell.setViewport(W, H);
    await shell.waitFor(`window.vitro !== undefined`);
    await paintPageBackdrop(shell, { title: 'Vitro', url: 'https://github.com/Cooreo/Vitro' });
    await shell.waitFor(`document.querySelectorAll('#tabs .tab').length === 3`);
    await shot(shell, 'preview-shell-basic');

    // 2. Real click on the third tab.
    await shell.clickSelector('#tabs .tab:nth-child(3)');
    await shell.waitFor(`document.querySelector('#tabs .tab:nth-child(3)').classList.contains('active')`);
    await paintPageBackdrop(shell, { title: 'Kick', url: 'https://kick.com/' });
    await shot(shell, 'preview-shell-switched');

    // 3. New tab via the real + button, third rail-bottom button.
    await shell.clickSelector('#rail-bottom .icon-button:nth-child(4)');
    await shell.waitFor(`document.querySelectorAll('#tabs .tab').length === 4`);
    await shot(shell, 'preview-shell-newtab');

    // 4. Narrower window: 760 wide, still desktop layout.
    await shell.setViewport(760, 560);
    await paintPageBackdrop(shell, { title: 'Vitro', url: 'https://vitro' });
    await new Promise(r => setTimeout(r, 250));
    await shot(shell, 'preview-shell-narrow');

    // 5. Command bar document.
    const bar = await openDocument(PORT, path.join(UI_DIR, 'bar.html'), 'surface=bar', [MOCK_SOURCE]);
    pages.push(bar);
    await bar.setViewport(1100, 56);
    await bar.waitFor(`document.getElementById('input') !== null`);
    await new Promise(r => setTimeout(r, 300));
    await shot(bar, 'preview-bar-empty');
    await bar.eval(`(() => {
      const api = window.vitroBar;
      const input = document.getElementById('input');
      input.value = 'kick.com';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await bar.eval(`window.vitroBar.onOpen(() => {})`);
    await bar.eval(`(() => { const input = document.getElementById('input'); input.value='kick.com'; input.focus(); })()`);
    await new Promise(r => setTimeout(r, 200));
    await shot(bar, 'preview-bar-typed');
  } finally {
    for (const p of pages) p.close();
    chromium.kill('SIGTERM');
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('[preview] failed:', err);
  process.exit(1);
});
