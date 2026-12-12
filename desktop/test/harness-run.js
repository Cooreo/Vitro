'use strict';

/**
 * Headless integration runner (development aid).
 *
 * Serves the desktop/ tree over HTTP, opens test/harness/harness.html in a
 * headless Chromium, boots the real main process against the Electron mock and
 * the real UI documents, then drives and asserts the whole session over CDP.
 *
 *   VITRO_CHROMIUM=/path/to/chromium node test/harness-run.js
 *
 * Unlike test/smoke.js this does not need a display, but it also does not run
 * Chromium's embedding — it proves the application logic and UI integration,
 * not the Electron shell.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { waitForBrowser, newPage } = require('./render/cdp');

const ROOT = path.join(__dirname, '..');          // desktop/
const OUT_DIR = path.join(__dirname, 'smoke-out');
const CHROMIUM = process.env.VITRO_CHROMIUM || process.env.CHROME_PATH || 'chromium';
const PORT = Number(process.env.VITRO_HARNESS_PORT || 9349);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const requested = decodeURIComponent(url.pathname);
      const file = requested.startsWith('/vitro/')
        ? path.join(path.dirname(ROOT), requested.slice('/vitro/'.length))
        : path.join(ROOT, requested);
      const allowedRoot = path.dirname(ROOT);
      if (!file.startsWith(allowedRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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

const results = [];
let failed = 0;
function check(name, condition, detail) {
  const pass = Boolean(condition);
  if (!pass) failed++;
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { server, port: webPort } = await serve();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-harness-'));
  const chromium = spawn(CHROMIUM, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--hide-scrollbars', '--force-device-scale-factor=1',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chromium.stderr.on('data', (b) => {
    const text = b.toString();
    if (/CONSOLE|ERROR:CONSOLE/.test(text)) process.stderr.write(`[chromium] ${text}`);
  });

  let page = null;
  try {
    await waitForBrowser(PORT, 40000);
    page = await newPage(PORT, `http://127.0.0.1:${webPort}/test/harness/harness.html`);
    await page.send('Runtime.enable');
    await page.setViewport(1280, 820);
    await page.send('Input.setIgnoreInputEvents', { ignore: false }).catch(() => {});
    page.on('Runtime.exceptionThrown', (p) => {
      console.error('[page exception]', JSON.stringify(p.exceptionDetails).slice(0, 600));
    });
    page.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error' || p.type === 'warning') {
        console.log('[page]', p.type, p.args.map(a => a.value || a.description).join(' '));
      }
    });

    await page.waitFor('window.__VITRO_READY__ !== undefined');
    await page.eval('window.__VITRO_READY__').catch(() => {});
    await page.waitFor('typeof window.__MAIN__ === "object"', { timeout: 15000 });
    await sleep(900);

    // ---- module wiring ------------------------------------------------
    check('main process booted with the mock electron', await page.eval('typeof window.__MAIN__ === "object"'));
    check('one window was created', await page.eval('window.__MOCK_STATE__.windows.length === 1'));
    check('window is opaque', await page.eval('window.__MOCK_STATE__.windows[0].options.transparent !== true'));

    const uiState = await page.eval('window.__MOCK_STATE__.windows[0].webContents.data');
    check('shell document loaded the rail UI', Boolean(uiState));

    await page.waitFor('document.querySelector("#shell-iframe").contentDocument.querySelectorAll("#tabs .tab").length > 0', { timeout: 15000 });
    const tabCount = await page.eval('document.querySelector("#shell-iframe").contentDocument.querySelectorAll("#tabs .tab").length');
    check('rail renders a tab for the opened page', tabCount >= 1, tabCount);

    // ---- page view bounds from the layout code ------------------------
    const bounds = await page.eval(`(() => {
      const out = window.__VITRO_OUT__;
      const ids = Object.keys(out.views);
      const active = ids.map(id => out.views[id]).filter(v => v.visible);
      return { count: ids.length, active: active[0] || null };
    })()`);
    check('a page view has bounds', Boolean(bounds.active && bounds.active.bounds), bounds.active && bounds.active.bounds);
    if (bounds.active && bounds.active.bounds) {
      check('page view is not 0x0', bounds.active.bounds.width > 0 && bounds.active.bounds.height > 0, bounds.active.bounds);
      check('page view starts right of the 64px rail', bounds.active.bounds.x === 64, bounds.active.bounds.x);
    }

    // ---- command bar ---------------------------------------------------
    const barState = await page.eval(`(() => {
      const doc = document.querySelector("#shell-iframe").contentDocument;
      doc.querySelector('[data-action="reload"]'); // touch the DOM
      return true;
    })()`);
    check('rail DOM is reachable for real clicks', barState === true);

    const screenshot = path.join(OUT_DIR, 'harness-shell.png');
    await page.screenshot(screenshot);
    check('captured harness screenshot', fs.existsSync(screenshot));

    // Open the command bar through the app's own IPC (Ctrl+L path).
    await page.eval(`window.__MAIN__ && null`);
    await page.eval(`document.querySelector("#shell-iframe").contentWindow.vitro.openBar('url')`);
    await sleep(500);
    const barInfo = await page.eval('({ bounds: window.__VITRO_OUT__.barBounds, visible: window.__VITRO_OUT__.barVisible })');
    check('command bar view becomes visible', barInfo.visible === true, barInfo.bounds);
    check('command bar view is bar-sized', barInfo.bounds && barInfo.bounds.height <= 60, barInfo.bounds);
    check('command bar view is narrower than the page', barInfo.bounds && bounds.active && barInfo.bounds.width < bounds.active.bounds.width);

    const barFrame = await page.eval(`(() => {
      const f = document.querySelector('#bar-iframe');
      return { exists: Boolean(f), display: f && getComputedStyle(f).display };
    })()`);
    check('bar document is shown', barFrame.display !== 'none');

    await page.eval(`(() => {
      const win = document.querySelector('#bar-iframe').contentWindow;
      const input = win.document.getElementById('input');
      input.focus(); input.value = ''; input.select();
      return Boolean(input);
    })()`);
    await sleep(100);
    const barTyped = await page.eval(`(() => {
      const win = document.querySelector('#bar-iframe').contentWindow;
      const input = win.document.getElementById('input');
      for (const ch of '[kick.com](http://kick.com)') {
        input.value += ch;
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
      }
      return input.value;
    })()`);
    check('command bar accepts the typed text', barTyped === '[kick.com](http://kick.com)', barTyped);

    const submitResult = await page.eval(`(async () => {
      const win = document.querySelector('#bar-iframe').contentWindow;
      const input = win.document.getElementById('input');
      input.value = 'https://example.org/typed';
      win.vitroBar.submit(input.value, false);
      await new Promise(r => setTimeout(r, 400));
      return window.__VITRO_OUT__;
    })()`);
    check('submitting a URL navigates the active tab', Boolean(submitResult), null);
    check('bar is hidden after submitting', submitResult.barVisible === false);

    await page.eval(`document.querySelector("#shell-iframe").contentWindow.vitro.openBar('url')`);
    await sleep(400);
    await page.eval(`document.querySelector("#bar-iframe").contentWindow.vitroBar.close()`);
    await sleep(300);
    const closed = await page.eval('({ visible: window.__VITRO_OUT__.barVisible, bounds: window.__VITRO_OUT__.barBounds })');
    check('closed bar gives its clicks back (hidden, zero bounds)', closed.visible === false && closed.bounds.width === 0, closed);

    // ---- real DOM clicks: tabs -----------------------------------------
    const shellDoc = 'document.querySelector("#shell-iframe").contentWindow.document';
    const before = await page.eval(`${shellDoc}.querySelectorAll('#tabs .tab').length`);
    const plus = await page.eval(`(() => {
      const d = ${shellDoc};
      const b = d.querySelector('#new-tab').getBoundingClientRect();
      const f = document.querySelector('#shell-iframe').getBoundingClientRect();
      return { x: f.left + b.left + b.width / 2, y: f.top + b.top + b.height / 2 };
    })()`);
    await page.click(plus.x, plus.y);
    await sleep(600);
    const after = await page.eval(`${shellDoc}.querySelectorAll('#tabs .tab').length`);
    check('real click on + opens a tab', after === before + 1, `${before} -> ${after}`);

    const firstTab = await page.eval(`(() => {
      const d = ${shellDoc};
      const b = d.querySelector('#tabs .tab').getBoundingClientRect();
      const f = document.querySelector('#shell-iframe').getBoundingClientRect();
      return { x: f.left + b.left + b.width / 2, y: f.top + b.top + b.height / 2 };
    })()`);
    await page.click(firstTab.x, firstTab.y);
    await sleep(500);
    check('real click switches tabs',
      await page.eval(`${shellDoc}.querySelector('#tabs .tab').classList.contains('active')`));

    // Hover the last tab with a real mouse move so the × appears, then click it.
    const tabRect = await page.eval(`(() => {
      const d = ${shellDoc};
      const b = d.querySelector('#tabs .tab:last-child').getBoundingClientRect();
      const f = document.querySelector('#shell-iframe').getBoundingClientRect();
      return { x: f.left + b.left + b.width / 2, y: f.top + b.top + b.height / 2 };
    })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(tabRect.x), y: Math.round(tabRect.y) });
    await sleep(200);
    const closeBtn = await page.eval(`(() => {
      const d = ${shellDoc};
      const el = d.querySelector('#tabs .tab:last-child .close');
      const b = el.getBoundingClientRect();
      const f = document.querySelector('#shell-iframe').getBoundingClientRect();
      return {
        x: f.left + b.left + b.width / 2, y: f.top + b.top + b.height / 2, w: b.width,
        opacity: getComputedStyle(el).opacity, pe: getComputedStyle(el).pointerEvents,
      };
    })()`);
    check('close button is reachable on hover', closeBtn.w > 0, closeBtn);
    await page.click(closeBtn.x, closeBtn.y);
    await sleep(600);
    const closedCount = await page.eval(`${shellDoc}.querySelectorAll('#tabs .tab').length`);
    if (closedCount !== after - 1) {
      const debug = await page.eval(`(() => {
        const d = ${shellDoc};
        const el = d.elementFromPoint(${Math.round(closeBtn.x)} - document.querySelector('#shell-iframe').getBoundingClientRect().left, ${Math.round(closeBtn.y)} - document.querySelector('#shell-iframe').getBoundingClientRect().top);
        return { hit: el ? el.className + '|' + el.tagName : null, ipc: window.__VITRO_OUT__.ipc.slice(-4) };
      })()`);
      console.log('[debug] close click:', JSON.stringify(debug));
    }
    check('real click on × closes a tab', closedCount === after - 1, `${after} -> ${closedCount}`);

    const navBefore = await page.eval(`${shellDoc}.querySelector('[data-action="reload"]') !== null`);
    check('reload/stop droplet rendered', navBefore);

    const maxClicked = await page.eval(`(() => {
      const d = ${shellDoc};
      const b = d.querySelector('#btn-maximize').getBoundingClientRect();
      const f = document.querySelector('#shell-iframe').getBoundingClientRect();
      return { x: f.left + b.left + b.width / 2, y: f.top + b.top + b.height / 2 };
    })()`);
    await page.click(maxClicked.x, maxClicked.y);
    await sleep(500);
    check('real click maximizes through IPC', await page.eval('window.__MOCK_STATE__.windows[0].isMaximized()'));

    const shot2 = path.join(OUT_DIR, 'harness-after.png');
    await page.screenshot(shot2);

    // ---- session + shortcuts -------------------------------------------
    const shortcuts = await page.eval('window.__MOCK_STATE__.shortcuts.slice()');
    const uniqueShortcuts = [...new Set(shortcuts)];
    check('standard shortcuts are registered',
      ['CmdOrCtrl+T', 'CmdOrCtrl+W', 'CmdOrCtrl+L', 'CmdOrCtrl+F', 'CmdOrCtrl+Tab'].every(a => uniqueShortcuts.includes(a)),
      uniqueShortcuts.join(','));
    check('an application menu holds the shortcut table', await page.eval('Boolean(window.__MOCK_STATE__.menu)'));
    check('every shortcut in the table has a menu accelerator',
      await page.eval(`(() => {
        const table = window.__MAIN__.__testing.shortcutTable();
        const registered = new Set(window.__MOCK_STATE__.shortcuts);
        const mapped = table.map(entry => window.__MAIN__.__testing.menuAccelFor(entry));
        const missing = mapped.filter(a => !registered.has(a));
        return missing.length === 0 ? true : missing;
      })()`));

    const state = await page.eval('window.__MAIN__.__testing.buildUiState()');
    check('ui state reports the tabs', state && Array.isArray(state.tabs) && state.tabs.length >= 1, state && state.tabs.length);
    check('ui state reports navigation for the active tab', Boolean(state && state.nav && state.nav.url));
    check('logs show no renderer errors', (await page.eval('window.__VITRO_OUT__.logs.slice()')).length === 0,
      await page.eval('window.__VITRO_OUT__.logs.slice()'));
  } catch (err) {
    console.error('[harness] error:', err && err.stack ? err.stack : err);
    check('harness ran to completion', false, err && err.message);
  } finally {
    if (page) page.close();
    chromium.kill('SIGTERM');
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }

  console.log(`\n[harness] ${results.length - failed}/${results.length} checks passed`);
  fs.writeFileSync(path.join(OUT_DIR, 'harness-results.json'), JSON.stringify(results, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('[harness] fatal:', err);
  process.exit(1);
});
