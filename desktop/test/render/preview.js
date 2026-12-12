'use strict';

/**
 * Dev render harness — no Electron required.
 *
 * Serves the desktop/ tree and the shared/ sources over HTTP, opens the *real*
 * Vitro UI documents (ui/index.html, ui/bar.html) with their real preloads,
 * injects test/render/mock-bridge.js (a stand-in that speaks the same message
 * contract as the main process), drives them with real DOM/mouse input and
 * writes screenshots to test/render/out/.
 *
 * This shows what the interface looks like. It is NOT proof the Electron app
 * works — `npm run smoke` (desktop/test/smoke.js) is.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { waitForBrowser, newPage } = require('./cdp');

const DESKTOP = path.join(__dirname, '..', '..');
const REPO = path.join(DESKTOP, '..');
const OUT_DIR = path.join(__dirname, 'out');
const MOCK = path.join(__dirname, 'mock-bridge.js');
const CHROMIUM = process.env.VITRO_CHROMIUM || process.env.CHROME_PATH || 'chromium';
const PORT = Number(process.env.VITRO_CDP_PORT || 9334);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const requested = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
      let base = DESKTOP;
      let rel = requested;
      if (requested.startsWith('/shared/') || requested.startsWith('/vitro/')) {
        base = REPO;
        rel = requested.replace(/^\/vitro\//, '/');
      }
      if (requested.startsWith('/mock/')) {
        base = path.dirname(MOCK);
        rel = requested.replace(/^\/mock/, '');
      }
      const file = path.join(base, rel);
      if (!file.startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Open one of the app documents with the mock bridge preloaded. */
async function openDoc(port, webPort, file, query) {
  const page = await newPage(port, 'about:blank');
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(MOCK, 'utf8') });
  await page.send('Page.navigate', { url: `http://127.0.0.1:${webPort}/${file}?${query}` });
  return page;
}

/** Draw a stand-in page behind the rail so the screenshot reads like the shell. */
async function paintPage(page, { title, url, dark = false, body = '' }) {
  await page.eval(`(() => {
    const color = ${dark} ? '#11151a' : '#f7f8fa';
    document.documentElement.style.background = color;
    document.body.style.background = 'transparent';
    const old = document.getElementById('preview-page');
    if (old) old.remove();
    const wrap = document.createElement('div');
    wrap.id = 'preview-page';
    wrap.style.cssText = 'position:fixed;left:64px;top:0;right:0;bottom:0;z-index:-1;padding:52px 56px;color:' + (${dark} ? '#e8eef5' : '#0f1218');
    wrap.innerHTML = '<div style="font:700 42px/1.12 system-ui,sans-serif;letter-spacing:-0.025em">' + ${JSON.stringify(title)} + '</div>'
      + '<div style="margin-top:14px;font:400 15px/1.5 system-ui,sans-serif;color:#7b8794">' + ${JSON.stringify(body)} + '</div>'
      + '<div style="position:absolute;left:56px;bottom:36px;font:400 13px system-ui;color:#98a2b0">' + ${JSON.stringify(url)} + '</div>';
    document.body.appendChild(wrap);
  })()`);
}

async function shot(page, name) {
  const file = path.join(OUT_DIR, `${name}.png`);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await page.screenshot(file);
  console.log(`[preview] wrote ${path.relative(process.cwd(), file)}`);
  return file;
}

async function main() {
  const { server, port: webPort } = await serve();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-preview-'));
  const chromium = spawn(CHROMIUM, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--force-device-scale-factor=1',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chromium.stderr.on('data', (b) => {
    const text = b.toString();
    if (/CONSOLE/.test(text)) process.stderr.write(`[chromium] ${text}`);
  });

  const pages = [];
  try {
    await waitForBrowser(PORT, 40000);

    // ---- 1. Shell with three tabs -------------------------------------
    const shell = await openDoc(PORT, webPort, 'ui/index.html', 'scenario=basic&surface=ui');
    pages.push(shell);
    await shell.setViewport(1280, 820);
    await shell.waitFor(`document.querySelectorAll('#tabs .tab').length === 3`, { timeout: 10000 });
    await paintPage(shell, {
      title: 'Cooreo / Vitro',
      url: 'github.com/Cooreo/Vitro',
      body: 'A minimal, fast desktop browser with a liquid blob interface.',
    });
    await sleep(400);
    await shot(shell, '01-shell');

    // ---- 2. Hover the navigation blob (pearls split out) --------------
    await shell.eval(`document.querySelector('#nav-blob').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    const navBox = await shell.eval(`(() => {
      const nav = document.querySelector('#nav-blob');
      const r = nav.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await shell.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(navBox.x), y: Math.round(navBox.y) });
    await sleep(450);
    await shot(shell, '02-nav-split');

    // ---- 3. Loading droplet wobble ------------------------------------
    await shell.eval(`window.__mock.TABS[0].loading = true; window.__mock.publish()`);
    await sleep(300);
    await shot(shell, '03-loading');
    await shell.eval(`window.__mock.TABS[0].loading = false; window.__mock.publish()`);

    // ---- 4. Many tabs (fusion + scroll) --------------------------------
    await shell.eval(`(() => {
      for (let i = 0; i < 7; i++) window.__mock.tabNew('https://example.com/' + i);
      window.__mock.setActive(window.__mock.TABS[0].id);
    })()`);
    await sleep(450);
    await shot(shell, '04-many-tabs');

    // ---- 5. Narrow window, still desktop layout ------------------------
    await shell.setViewport(900, 620);
    await paintPage(shell, { title: 'Narrow', url: 'kick.com' });
    await sleep(300);
    await shot(shell, '05-narrow');

    // ---- 6. Find bar (its own overlay document) ------------------------
    const find = await openDoc(PORT, webPort, 'ui/find.html', 'surface=find');
    pages.push(find);
    await find.setViewport(336, 40);
    await find.waitFor(`document.getElementById('find-input') !== null`);
    await find.eval(`window.vitroFind.__emitOpen({ text: 'liquid' })`);
    await find.eval(`document.getElementById('find-count').textContent = '2/7'`);
    await sleep(250);
    await shot(find, '06-find');

    // ---- 7. Command bar -------------------------------------------------
    const bar = await openDoc(PORT, webPort, 'ui/bar.html', 'surface=bar');
    pages.push(bar);
    await bar.setViewport(1188, 56);
    await bar.waitFor(`document.getElementById('input') !== null`);
    await bar.eval(`window.vitroBar.__emitOpen({ mode: 'url', value: '' })`);
    await sleep(200);
    await shot(bar, '07-bar-empty');

    await bar.eval(`(() => {
      const input = document.getElementById('input');
      input.focus();
      for (const ch of 'kick.com') {
        input.value += ch;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await sleep(350);
    await shot(bar, '08-bar-url');

    await bar.eval(`(() => {
      const input = document.getElementById('input');
      input.value = '';
      for (const ch of '!gh electron webcontentsview') {
        input.value += ch;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await sleep(300);
    await shot(bar, '09-bar-bang');

    // ---- 7b. Rail close-up (2x) ------------------------------------------
    await shell.setViewport(360, 520);
    await shell.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 520, deviceScaleFactor: 2, mobile: false });
    await sleep(350);
    await shot(shell, '11-rail-closeup');

    // ---- 8. New tab page ------------------------------------------------
    const newtab = await openDoc(PORT, webPort, 'ui/newtab.html', '');
    pages.push(newtab);
    await newtab.setViewport(1216, 820);
    await sleep(300);
    await shot(newtab, '10-newtab');
  } finally {
    for (const p of pages) { try { p.close(); } catch (_) { /* ignore */ } }
    chromium.kill('SIGTERM');
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('[preview] failed:', err);
  process.exit(1);
});
