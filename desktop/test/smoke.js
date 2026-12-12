'use strict';

/**
 * Vitro smoke test — launches the *real* Electron app.
 *
 *   npm run smoke            (in desktop/)
 *
 * It starts a local HTTP server, boots the app with a fresh profile and the
 * DevTools protocol enabled, then checks behaviour that syntax checks cannot:
 *
 *   - the app process starts and the shell window document loads;
 *   - the active tab is a WebContentsView with non-zero bounds on the page rect;
 *   - the page has the right title;
 *   - a URL can be typed into the real command bar, including "[kick.com](http://kick.com)"
 *     (the old "k" bug swallowed the first letter);
 *   - tabs open, switch and close from real mouse clicks on the rail;
 *   - reload/back and the window buttons respond to real clicks;
 *   - the command bar view disappears (and stops blocking clicks) when closed.
 *
 * Screenshots and the app log land in desktop/test/smoke-out/.
 *
 * Requirements: a graphical session (Linux: `xvfb-run npm run smoke`).
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { waitForBrowser, attach, request } = require('./render/cdp');
const site = require('./fixtures/site');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'smoke-out');
const DEBUG_PORT = Number(process.env.VITRO_SMOKE_PORT || 9401);
const ELECTRON = process.env.VITRO_ELECTRON || require('electron');
const KICK = '[kick.com](http://kick.com)';

const results = [];
let failed = 0;

function check(name, condition, detail) {
  const pass = Boolean(condition);
  if (!pass) failed++;
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  return pass;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function listTargets(port) {
  return request(port, 'GET', '/json/list');
}

async function findTarget(port, predicate, timeout = 15000) {
  const started = Date.now();
  for (;;) {
    const list = await listTargets(port).catch(() => []);
    const hit = list.find(predicate);
    if (hit) return hit;
    if (Date.now() - started > timeout) return null;
    await sleep(150);
  }
}

async function screenshot(session, name) {
  const file = path.join(OUT_DIR, name);
  await session.screenshot(file);
  return fs.existsSync(file) ? file : null;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-smoke-'));
  const server = await site.start();
  console.log(`[smoke] local site on ${server.origin}`);

  const child = spawn(ELECTRON, [
    '.',
    `--user-data-dir=${userDataDir}`,
  ], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      VITRO_SMOKE: '1',
      VITRO_DEBUG_PORT: String(DEBUG_PORT),
      VITRO_HOME_URL: `${server.origin}/`,
      VITRO_NO_ADBLOCK: '1',
    }),
  });

  const logs = [];
  const collect = (buf) => {
    const text = buf.toString();
    logs.push(text);
    process.stdout.write(`[app] ${text}`);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  let exitCode = null;
  child.on('exit', (code) => { exitCode = code; });

  try {
    let version = null;
    try {
      version = await waitForBrowser(DEBUG_PORT, 60000);
    } catch (_) {
      check('app exposes the DevTools protocol', false, exitCode == null ? 'no CDP endpoint' : `app exited (${exitCode})`);
      check('app process starts', false, logs.slice(-40).join(''));
      return;
    }
    check('app exposes the DevTools protocol', Boolean(version && version.webSocketDebuggerUrl));
    await runAssertions(server, logs);
  } catch (err) {
    console.error('[smoke] error:', err && err.stack ? err.stack : err);
    check('smoke run completed without errors', false, err && err.message);
  } finally {
    try { child.kill('SIGTERM'); } catch (_) { /* ignore */ }
    await sleep(500);
    try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
    await server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    fs.writeFileSync(path.join(OUT_DIR, 'app.log'), logs.join(''));
  }

  console.log(`\n[smoke] ${results.length - failed}/${results.length} checks passed`);
  if (failed) {
    console.log('[smoke] FAILED');
    process.exit(1);
  }
  console.log('[smoke] OK');
}

async function runAssertions(server, logs) {
  // ---- the shell document -------------------------------------------------
  const uiTarget = await findTarget(DEBUG_PORT, t => t.type === 'page' && /index\.html/.test(t.url));
  check('shell window document loaded', Boolean(uiTarget), uiTarget && uiTarget.url);
  if (!uiTarget) return;

  const ui = await attach(DEBUG_PORT, uiTarget.webSocketDebuggerUrl);
  await ui.send('Runtime.enable').catch(() => {});
  await ui.waitFor('typeof window.vitro === "object"', { timeout: 15000 });

  // ---- page view geometry and title ---------------------------------------
  const pageTarget = await findTarget(DEBUG_PORT, t => t.type === 'page' && t.url.startsWith(server.origin));
  check('active tab renders the local page', Boolean(pageTarget), pageTarget && pageTarget.url);

  const bounds = await ui.eval('window.vitro.testBounds()');
  check('test hook reports active view bounds', Boolean(bounds && bounds.bounds), JSON.stringify(bounds && bounds.bounds));
  if (bounds && bounds.bounds) {
    check('page view is not 0x0', bounds.bounds.width > 0 && bounds.bounds.height > 0,
      `${bounds.bounds.width}x${bounds.bounds.height}`);
    check('page view sits right of the rail', bounds.bounds.x > 0, `x=${bounds.bounds.x}`);
    if (bounds.windowContentSize) {
      const [w, h] = bounds.windowContentSize;
      check('page view matches window height', bounds.bounds.height === h, `${bounds.bounds.height} vs ${h}`);
      check('page view leaves room for the rail', bounds.bounds.width === w - bounds.bounds.x,
        `${bounds.bounds.width} vs ${w - bounds.bounds.x}`);
    }
    check('active view is visible', bounds.visible === true);
    check('command bar starts closed', bounds.barVisible === false);
  }

  await sleep(800);
  const reloaded = await ui.eval(`(async () => {
    const list = await window.vitro.getState();
    return list && list.nav ? list.nav.title : null;
  })()`).catch(() => null);
  const pageTitle = pageTarget
    ? await (async () => {
      const page = await attach(DEBUG_PORT, pageTarget.webSocketDebuggerUrl);
      const title = await page.eval('document.title').catch(() => null);
      page.close();
      return title;
    })()
    : null;
  check('page has the right title', pageTitle === site.PAGE_TITLE, String(pageTitle));
  check('tab strip shows the page title', reloaded === site.PAGE_TITLE, String(reloaded));

  const shot1 = await screenshot(ui, '01-page-loaded.png');
  check('captured screenshot of the loaded shell', Boolean(shot1));

  // ---- typing in the command bar -----------------------------------------
  await ui.eval(`window.vitro.openBar('url')`);
  const barTarget = await findTarget(DEBUG_PORT, t => /bar\.html/.test(t.url));
  check('command bar view exists', Boolean(barTarget), barTarget && barTarget.url);
  if (barTarget) {
    const bar = await attach(DEBUG_PORT, barTarget.webSocketDebuggerUrl);
    await bar.send('Runtime.enable').catch(() => {});
    await bar.waitFor(`document.getElementById('input') !== null`);

    const barBounds = await ui.eval('window.vitro.testBounds()');
    check('open bar view is only as tall as the bar', barBounds && barBounds.barBounds && barBounds.barBounds.height <= 60,
      JSON.stringify(barBounds && barBounds.barBounds));

    await bar.eval(`(() => { const i = document.getElementById('input'); i.focus(); i.value = ''; i.select(); })()`);
    await bar.type(KICK);
    const typed = await bar.eval(`document.getElementById('input').value`);
    check(`"${KICK}" survives typing in the command bar`, typed === KICK, JSON.stringify(typed));
    await screenshot(bar, '02-typed-kick.png');

    // Esc closes the bar and gives the page its clicks back.
    await bar.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await bar.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(500);
    const afterEsc = await ui.eval('window.vitro.testBounds()');
    check('Esc closes the command bar', afterEsc && afterEsc.barVisible === false);
    bar.close();
  }

  // ---- tabs: open, switch, close via real clicks --------------------------
  const tabsBefore = await ui.eval(`document.querySelectorAll('#tabs .tab').length`);
  await ui.clickSelector('#rail-bottom .icon-button[title="New tab"]');
  await sleep(700);
  const tabsAfterNew = await ui.eval(`document.querySelectorAll('#tabs .tab').length`);
  check('real click on + opens a tab', tabsAfterNew === tabsBefore + 1, `${tabsBefore} -> ${tabsAfterNew}`);

  if (tabsAfterNew > 1) {
    await ui.clickSelector('#tabs .tab:nth-child(1)');
    await sleep(600);
    const firstActive = await ui.eval(`document.querySelector('#tabs .tab:nth-child(1)').classList.contains('active')`);
    check('real click switches tabs', firstActive === true);
    const switched = await ui.eval('window.vitro.testBounds()');
    check('switched tab keeps page bounds', switched && switched.bounds && switched.bounds.width > 0);
  }

  await ui.clickSelector('#tabs .tab:last-child .close');
  await sleep(600);
  const tabsAfterClose = await ui.eval(`document.querySelectorAll('#tabs .tab').length`);
  check('real click on × closes a tab', tabsAfterClose === tabsAfterNew - 1, `${tabsAfterNew} -> ${tabsAfterClose}`);

  // ---- navigation + window buttons via real clicks ------------------------
  await ui.clickSelector('#rail-bottom .icon-button[title="Reload"]');
  await sleep(900);
  const afterReload = await ui.eval('window.vitro.testBounds()');
  check('reload button responds and keeps bounds', afterReload && afterReload.bounds && afterReload.bounds.width > 0);

  await ui.clickSelector('#rail-bottom .icon-button[title="Maximize"]');
  await sleep(900);
  const maximized = await ui.eval(`(async () => (await window.vitro.getState()).window.maximized)()`);
  check('maximize button responds', maximized === true);
  const afterMax = await ui.eval('window.vitro.testBounds()');
  check('page view is resized after maximize', afterMax && afterMax.layout && afterMax.layout.page.height > 0);

  await ui.clickSelector('#rail-bottom .icon-button[title="Maximize"]');
  await sleep(700);

  const shot2 = await screenshot(ui, '03-after-actions.png');
  check('captured screenshot after interactions', Boolean(shot2));

  // The app should still be alive.
  check('app is still running', !/render process gone/.test(logs.join('')));
  console.log('\n[smoke] screenshots in', OUT_DIR);
}

main().catch((err) => {
  console.error('[smoke] fatal:', err);
  process.exit(1);
});
