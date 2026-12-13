'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, nativeImage, session } = require('electron');
require('../src/main');

const { idleCPU, checkPauses, checkWidth } = require('./measure');
const { wait, click, key } = require('./input');

// Child WebContentsViews have their own compositor surfaces. Join the two
// actual captures at the native view boundary, without rendering any HTML here.
async function screenshot(win, view, name) {
  const { y, width, height } = view.getBounds();
  const chrome = await win.webContents.capturePage({ x: 0, y: 0, width, height: y });
  const page = await view.webContents.capturePage();
  assert.deepEqual(chrome.getSize(), { width, height: y });
  assert.deepEqual(page.getSize(), { width, height });
  const image = nativeImage.createFromBitmap(Buffer.concat([chrome.toBitmap(), page.toBitmap()]), {
    width,
    height: height + y,
  });
  const folder = path.resolve(__dirname, '../../docs/screenshots');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name + '.png'), image.toPNG());
}

async function captureLogo(page) {
  const rect = await page.executeJavaScript(`(async () => {
    const img = document.querySelector('h1 img');
    await img.decode();
    const box = img.getBoundingClientRect();
    return { x: Math.round(box.left), y: Math.round(box.top), width: box.width, height: box.height };
  })()`);
  const crop = { x: rect.x - 24, y: rect.y - 14, width: 168, height: rect.height + 28 };
  const image = await page.capturePage(crop);
  assert.deepEqual(image.getSize(), { width: crop.width, height: crop.height });
  // Sample the actual composited image. The droplet must be visible at its
  // center, then return to the page background before the image box ends.
  const pixels = image.toBitmap();
  const pixel = (x, y) => pixels.readUInt32LE(4 * (y * crop.width + x));
  const background = pixel(0, 0);
  const center = 24 + Math.floor(rect.width / 2);
  assert.notEqual(pixel(center, Math.floor(crop.height / 2)), background, 'missing logo');
  assert.equal(pixel(center, 14 + rect.height - 1), background, 'clipped droplet base');
  fs.writeFileSync(path.resolve(__dirname, '../../docs/screenshots/logo.png'), image.toPNG());
  console.log('PASS visible droplet with clearance at the bottom of its image box');
}

async function run() {
  await app.whenReady();
  const win = await wait('visible window', () =>
    BrowserWindow.getAllWindows().find((w) => w.isVisible()),
  );
  const chrome = win.webContents;
  const views = () =>
    win.contentView.children.filter((view) => view.webContents && view.webContents !== chrome);
  const first = views()[0];
  const page = first.webContents;
  const ready = (wc) =>
    wc.getTitle() === 'New Tab' && !wc.isLoading() && wc.getURL() === 'vitro://newtab/';
  await wait('welcome', () => page.getURL() === 'vitro://welcome/' && !page.isLoading());
  await wait('initial preferences', () =>
    page.executeJavaScript(`document.querySelector('[value=system]').checked`),
  );
  await delay(300);
  await screenshot(win, first, 'welcome');
  await click(page, '[value=dark]');
  await wait('onboarding dark theme', () =>
    page.executeJavaScript(`matchMedia('(prefers-color-scheme: dark)').matches`),
  );
  await click(page, '[value=system]');
  await click(page, '#next');
  await delay(250);
  await click(page, '[value=Wikipedia]');
  await wait('onboarding engine', () =>
    chrome.executeJavaScript(`document.querySelector('input').placeholder.includes('Wikipedia')`),
  );
  await click(page, '[value=Google]');
  await click(page, '#next');
  await delay(250);
  const { dialog } = require('electron');
  const picker = dialog.showOpenDialog;
  const folder = path.join(app.getPath('userData'), 'fixture');
  fs.mkdirSync(folder);
  fs.writeFileSync(
    path.join(folder, 'Bookmarks'),
    JSON.stringify({
      roots: {
        bar: {
          children: [
            { type: 'url', name: 'Example', url: 'https://example.com/' },
            { type: 'url', name: 'Example duplicate', url: 'https://example.com/' },
          ],
        },
      },
    }),
  );
  const { DatabaseSync } = require('node:sqlite');
  const visits = new DatabaseSync(path.join(folder, 'History'));
  visits.exec(`CREATE TABLE urls(url,title,last_visit_time,visit_count);
    INSERT INTO urls VALUES ('https://example.org', 'Example site', 11644473600000000, 1)`);
  visits.close();
  await click(page, '[value=history]');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  await click(page, '#browse');
  await wait('preview available', () =>
    page.executeJavaScript(`!document.querySelector('#confirm').hidden`),
  );
  dialog.showOpenDialog = picker;
  const filePath = path.join(app.getPath('userData'), 'imported.json');
  assert.ok(!fs.existsSync(filePath));
  await delay(100);
  await screenshot(win, first, 'import');
  await click(page, '#confirm');
  await wait('import saved', () => fs.existsSync(filePath));
  const imported = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  assert.equal(imported.bookmarks.length, 1);
  assert.equal(imported.history.length, 1);
  await wait('import completed', () =>
    page.executeJavaScript(`document.querySelector('#summary').textContent.includes('imported')`),
  );
  await click(page, '#next');
  console.log('PASS onboarding, theme, search engine, consent and bookmark import');
  await wait('new tab', () => ready(page));
  await page.executeJavaScript(
    'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
  );
  assert.ok(!(await page.capturePage()).isEmpty());
  console.log(
    `Launch through automated setup and first new tab capture: ${Date.now() - Number(process.env.VITRO_LAUNCH)} ms`,
  );
  const { width, height } = win.getContentBounds();
  assert.ok(width > 0 && height > 92);
  assert.deepEqual(first.getBounds(), { x: 0, y: 92, width, height: height - 92 });
  console.log(`PASS ${page.getTitle()} view ${width}x${height - 92}`);
  const forwardDisabled = () =>
    chrome.executeJavaScript(`document.querySelector('[data-action=forward]').disabled`);
  assert.equal(await forwardDisabled(), true);
  await screenshot(win, first, 'newtab');
  await captureLogo(page);
  await idleCPU(win, page);
  await checkPauses(win, page);
  await checkWidth(win, first, 900);
  await screenshot(win, first, 'narrow');
  await checkWidth(win, first, 1600);
  await screenshot(win, first, 'wide');
  win.setBounds({ x: 40, y: 40, width, height });
  await wait('original width', async () => (await page.executeJavaScript('innerWidth')) === width);

  // Isolate discovery from the runner's profile. Only the directory is synthetic.
  const { fixture } = require('./chromium-fixture');
  process.env.XDG_CONFIG_HOME = path.join(app.getPath('userData'), 'config');
  fixture(path.join(process.env.XDG_CONFIG_HOME, 'helium', 'Default'));
  const gx = fixture(path.join(process.env.XDG_CONFIG_HOME, 'opera-gx'));
  fs.rmSync(path.join(gx, 'Web Data'));
  // Drive the same menu and settings controls as the user, not nativeTheme directly.
  const toolbarColor = () =>
    chrome.executeJavaScript(`getComputedStyle(document.querySelector('nav')).backgroundColor`);
  await click(chrome, '[data-action=menu]');
  const options = await wait('settings menu', () => views()[1]?.webContents);
  await wait(
    'settings action',
    async () =>
      options.isFocused() &&
      (await options.executeJavaScript(
        `document.querySelector('[data-action=settings]').offsetWidth > 0`,
      )),
  );
  await delay(180);
  const menuImage = await options.capturePage();
  fs.writeFileSync(path.resolve(__dirname, '../../docs/screenshots/menu.png'), menuImage.toPNG());
  await click(options, '[data-action=settings]');
  const prefs = await wait('settings page', () => {
    const wc = views()[1]?.webContents;
    return wc?.getURL() === 'vitro://settings/' && !wc.isLoading() && wc;
  });
  await wait('system theme by default', () =>
    prefs.executeJavaScript(`document.querySelector('[value=system]').checked`),
  );
  async function theme(value, color) {
    await click(prefs, `[value=${value}]`);
    await wait(`${value} toolbar`, async () => (await toolbarColor()) === color);
  }
  await theme('light', 'rgb(255, 255, 255)');
  await theme('dark', 'rgb(29, 37, 46)');
  await wait('dark new tab', () =>
    page.executeJavaScript(`getComputedStyle(document.body).backgroundColor === 'rgb(19, 25, 31)'`),
  );
  await screenshot(win, views()[1], 'settings');
  await wait('saved bookmark in settings', () =>
    prefs.executeJavaScript(
      `document.querySelector('#library li a')?.href === 'https://example.com/'`,
    ),
  );
  await wait('auto-detected Helium', () =>
    prefs.executeJavaScript(`!!document.querySelector('[data-browser="Helium"]')`),
  );
  await prefs.executeJavaScript(
    `document.querySelector('#sources').scrollIntoView({block:'center'});true`,
  );
  await click(prefs, '[data-browser="Helium"]');
  await wait('import dialog', () =>
    prefs.executeJavaScript(`document.querySelector('#transfer').open`),
  );
  await delay(250);
  await screenshot(win, views()[1], 'import-dialog');
  await click(prefs, '#start');
  await wait('import summary', () =>
    prefs.executeJavaScript(
      `document.querySelectorAll('#totals section').length===3 && document.querySelector('#dismiss').textContent==='Done'`,
    ),
  );
  await delay(200);
  await screenshot(win, views()[1], 'import-summary');
  const summary = await prefs.executeJavaScript(
    `Array.from(document.querySelectorAll('#totals section div'),n=>n.textContent)`,
  );
  assert.deepEqual(summary, [
    '2 imported · 1 skipped · 0 failed',
    '1 imported · 0 skipped · 0 failed',
    '1 imported · 2 skipped · 0 failed',
  ]);
  await click(prefs, '#dismiss');
  assert.ok(
    await prefs.executeJavaScript(
      `['Imported from Helium','Astronomy','Night sky atlas','Moon phases','Example'].every(t=>document.querySelector('#library ul').textContent.includes(t))`,
    ),
  );
  assert.ok(
    await prefs.executeJavaScript(
      `(()=>{const el=document.querySelector('#category');el.value='history';el.dispatchEvent(new Event('change'));return document.querySelector('#library ul').textContent.includes('Star chart') && document.querySelector('#library ul').textContent.includes('Visits: 7');})()`,
    ),
  );
  assert.equal(
    await chrome.executeJavaScript(`target('!sky night skies')`),
    'https://sky.example/search?q=night%20skies&lang=en',
  );
  console.log(
    'PASS detected Helium fixture, nested bookmarks, visit metadata, existing items and !sky:',
    summary.join('; '),
  );
  await prefs.executeJavaScript(
    `document.querySelector('#sources').scrollIntoView({block:'center'});true`,
  );
  await click(prefs, '[data-browser="Opera GX"]');
  await wait('Opera GX dialog', () =>
    prefs.executeJavaScript(`document.querySelector('#transfer').open`),
  );
  await click(prefs, '#transfer [value=history]');
  await click(prefs, '#start');
  await wait('Opera GX summary', () =>
    prefs.executeJavaScript(`document.querySelector('#dismiss').textContent==='Done'`),
  );
  const gxSummary = await prefs.executeJavaScript(`document.querySelector('#totals').textContent`);
  assert.match(gxSummary, /0 imported · 3 skipped · 0 failed/);
  assert.match(gxSummary, /1 failedFile not found/);
  assert.doesNotMatch(gxSummary, /History/);
  await click(prefs, '#dismiss');
  assert.deepEqual(
    JSON.parse(fs.readFileSync(filePath, 'utf8')).engines.map((row) => row.keyword),
    ['sky'],
  );
  console.log(
    'PASS Opera GX fixture: 3 duplicates skipped, history unchecked, missing Web Data reported; Helium shortcut retained',
  );
  await prefs.executeJavaScript(`window.scrollTo(0,0);true`);
  await delay(100);
  for (const still of [true, false]) {
    await click(prefs, '[name=motion]');
    await wait('motion preference', () =>
      chrome.executeJavaScript(`document.documentElement.classList.contains('still') === ${still}`),
    );
  }
  // Hold the actual stylesheet so the pre-load frame is observable even on fast runners.
  const { net } = require('electron');
  const fetch = net.fetch;
  let releaseCSS;
  net.fetch = async (...args) => {
    if (String(args[0]).endsWith('/newtab.css')) {
      await new Promise((resolve) => {
        releaseCSS = resolve;
      });
    }
    return fetch.apply(net, args);
  };
  key(prefs, 'T', ['control']);
  const darkView = await wait('new dark tab', () => views()[2]);
  try {
    await wait('pending stylesheet', () => !!releaseCSS);
    assert.equal(darkView.getVisible(), false);
    const backing = await chrome.capturePage({ x: 10, y: 120, width: 1, height: 1 });
    assert.deepEqual([...backing.toBitmap()], [31, 25, 19, 255]);
    console.log('PASS opaque #13191f behind dark New Tab before CSS loads');
  } finally {
    net.fetch = fetch;
    releaseCSS?.();
  }
  await wait('dark tab visible', () => darkView.getVisible() && ready(darkView.webContents));
  assert.equal(
    await darkView.webContents.executeJavaScript(
      `getComputedStyle(document.documentElement).backgroundColor`,
    ),
    'rgb(19, 25, 31)',
  );
  key(darkView.webContents, 'W', ['control']);
  await wait('return to preferences', () => prefs.isFocused());
  console.log('PASS menu, saved bookmark, motion switch and dark New Tab background');
  const engineChoice = (name) =>
    prefs.executeJavaScript(`(() => {
    const select = document.querySelector('select');
    select.value = '${name}'; select.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await engineChoice('Wikipedia');
  await wait('engine synced', () =>
    page.executeJavaScript(`document.querySelector('input').placeholder.includes('Wikipedia')`),
  );
  await engineChoice('Google');
  await wait('engine restored', () =>
    page.executeJavaScript(`document.querySelector('input').placeholder.includes('Google')`),
  );
  await theme('light', 'rgb(255, 255, 255)');
  key(prefs, 'W', ['control']);
  await wait('settings closed', () => views().length === 1 && page.isFocused());
  console.log('PASS default system, light/dark toolbar, new-tab theme and engine preference');

  let hits = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/download') {
      res.writeHead(200, { 'Content-Disposition': 'attachment; filename=sample.txt' });
      res.end('Vitro download');
      return;
    }
    if (req.url === '/') hits++;
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    const query = new URL(req.url, 'http://localhost').searchParams.get('q');
    const articles = [
      'Night skies in the mountains',
      'A field guide to night skies',
      'The winter sun',
    ];
    const matches = articles.filter((title) => title.toLowerCase().includes(query));
    const title = query ? 'Local search results' : 'Vitro local test';
    res.end(`<!doctype html><title>${title}</title>
      <style>body{margin:8vh auto;max-width:680px;font:18px/1.6 sans-serif;color:#203448}
      small{color:#536b7b}article{padding:20px 0;border-top:1px solid #dadfe2}</style>
      <small>Vitro / Local HTTP fixture</small><h1>${title}</h1>
      ${query ? `<p>${matches.length} results for <strong>${encodeURI(query).replaceAll('%20', ' ')}</strong></p>` : ''}
      ${(query ? matches : articles).map((text) => `<article>${text}</article>`).join('')}`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  await click(page, 'input');
  key(page, 'k');
  await wait('k typed', () =>
    page.executeJavaScript('document.querySelector("input").value === "k"'),
  );
  key(page, 'Backspace');
  await wait('cleared input', () =>
    page.executeJavaScript('document.querySelector("input").value === ""'),
  );
  await page.insertText(url);
  assert.equal(await page.executeJavaScript('document.querySelector("input").value'), url);
  key(page, 'Enter');
  const loaded = () =>
    page.getTitle() === 'Vitro local test' && page.getURL() === url && !page.isLoading();
  await wait('URL and title', loaded);
  console.log('PASS typing k, URL submission with Enter, HTTP page title');
  await click(chrome, '[data-action=back]');
  await wait('back', () => ready(page));
  await wait('forward available after back', async () => !(await forwardDisabled()));
  await click(chrome, '[data-action=forward]');
  await wait('forward', loaded);
  await wait('forward disabled at history end', forwardDisabled);
  await chrome.executeJavaScript(`document.addEventListener('animationstart', e => {
    if (e.animationName === 'bubble-pop') window.didPop = true;
  }); true`);
  const before = hits;
  await click(chrome, '[data-action=reload]');
  await wait('reload', () => hits > before && loaded());
  await wait('refresh bubble', () =>
    chrome.executeJavaScript(
      `!!window.didPop || matchMedia('(prefers-reduced-motion: reduce)').matches`,
    ),
  );
  console.log('PASS toolbar mouse clicks: back, forward, reload and bubble or reduced motion');
  await wait(
    'theme fallback for unstyled page',
    async () => (await toolbarColor()) === 'rgb(255, 255, 255)',
  );
  async function checkTint(css, expected, ink) {
    await page.executeJavaScript(css);
    await wait(`chrome follows ${expected}`, () =>
      chrome.executeJavaScript(`['header','nav'].every(tag => {
      const style = getComputedStyle(document.querySelector(tag));
      return style.backgroundColor === '${expected}' && style.color === '${ink}';
    })`),
    );
  }
  await checkTint(
    `document.body.style.backgroundColor = '#112233'; location.hash = 'night'`,
    'rgb(17, 34, 51)',
    'rgb(255, 255, 255)',
  );
  await checkTint(
    `document.body.style.backgroundColor = 'transparent';
    document.head.insertAdjacentHTML('beforeend','<meta name="theme-color" content="#f8e8bb">');
    location.hash = 'day'`,
    'rgb(248, 232, 187)',
    'rgb(0, 0, 0)',
  );
  console.log('PASS page background, contrast and theme-color fallback after navigation');
  await page.executeJavaScript(`history.replaceState(null, '', '/')`);
  key(page, 'F5');
  await wait(
    'reload clears page color',
    async () => loaded() && (await toolbarColor()) === 'rgb(255, 255, 255)',
  );
  await click(page, 'h1');
  await wait('web page focused', () => page.isFocused());
  key(page, 'F', ['control']);
  const finder = await wait('find panel', () => views()[1]?.webContents);
  await wait(
    'find focused',
    async () =>
      finder.isFocused() &&
      (await finder.executeJavaScript('document.activeElement.tagName === "INPUT"')),
  );
  page.once('found-in-page', (_, result) => console.log('Find result:', result));
  await finder.insertText('night skies');
  await delay(250);
  console.log(
    'Find field:',
    await finder.executeJavaScript(
      `document.querySelector("input").value + " " + document.querySelector("output").value`,
    ),
  );
  await wait('two matches', () =>
    finder.executeJavaScript('document.querySelector("output").value.endsWith("/2")'),
  );
  key(finder, 'Escape');
  await wait('find closed', () => page.isFocused() && views().length === 1);
  await click(chrome, '[data-action=menu]');
  const menu = await wait('menu view', () => views()[1]?.webContents);
  await wait('menu focused', () => menu.isFocused());
  await click(menu, '[data-action=larger]');
  await wait('zoom in', () => page.getZoomFactor() > 1);
  await click(menu, '[data-action=reset]');
  await wait('reset zoom', () => Math.abs(page.getZoomFactor() - 1) < 0.001);
  key(menu, 'Escape');
  await wait('menu closed', () => views().length === 1 && page.isFocused());
  const file = path.join(app.getPath('userData'), 'sample.txt');
  session.defaultSession.once('will-download', (_, item) => item.setSavePath(file));
  page.downloadURL(url + 'download');
  await wait('download', () => require('../src/downloads').list()[0]?.state === 'completed');
  assert.equal(fs.readFileSync(file, 'utf8'), 'Vitro download');
  key(page, 'J', ['control']);
  const downloads = await wait('downloads', () => views()[1]?.webContents);
  await wait(
    'download in list',
    async () =>
      downloads.isFocused() &&
      (await downloads.executeJavaScript('document.body.innerText.includes("sample.txt")')),
  );
  key(downloads, 'Escape');
  await wait('downloads closed', () => page.isFocused() && views().length === 1);
  console.log('PASS Ctrl+F matches, menu zoom/reset, downloaded file and Ctrl+J');
  key(page, 'L', ['control']);
  await wait('Ctrl+L selects URL', () =>
    chrome.executeJavaScript(`(() => {
    const field = document.querySelector('input');
    return document.activeElement === field && field.selectionStart === 0 &&
      field.selectionEnd === field.value.length && field.value === ${JSON.stringify(url)};
  })()`),
  );
  await chrome.insertText('discard this');
  key(chrome, 'Escape');
  await wait(
    'Escape restores URL',
    async () =>
      page.isFocused() &&
      (await chrome.executeJavaScript('document.querySelector("input").value')) === url,
  );
  await chrome.executeJavaScript(`{
    window.tabAnimated = false;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function(...args) {
      if (this.matches('[role=tab]')) window.tabAnimated = true;
      return animate.apply(this,args);
    };
    true;
  }`);
  key(page, 'T', ['control']);
  await wait('Ctrl+T', () => views().length === 2 && ready(views()[1].webContents));
  assert.ok(
    await chrome.executeJavaScript(
      `window.tabAnimated || matchMedia('(prefers-reduced-motion: reduce)').matches`,
    ),
  );
  console.log('PASS new tab animation or reduced motion');
  const second = views()[1].webContents;
  await second.executeJavaScript(`{
    window.drawCount = 0;
    const proto = CanvasRenderingContext2D.prototype;
    const clear = proto.clearRect;
    proto.clearRect = function(...args) { window.drawCount++; return clear.apply(this, args); };
    true;
  }`);
  const draws = () => second.executeJavaScript('window.drawCount');
  await wait('blob drawing', async () => (await draws()) > 2);
  await click(second, 'input');
  await second.insertText('!gh electron');
  await wait('bang visible', () =>
    second.executeJavaScript('document.querySelector("input").value === "!gh electron"'),
  );
  await wait('second animation phase', async () => (await draws()) > 42);
  await screenshot(win, views()[1], 'search');
  key(second, 'Tab', ['control']);
  await wait('Ctrl+Tab', () => page.isFocused());
  await delay(200);
  const frozen = await draws();
  await delay(300);
  assert.equal(await draws(), frozen, 'hidden canvas should not draw');
  await screenshot(win, first, 'tabs');
  await click(chrome, '[role=tab]:nth-child(2)');
  await wait('blob resumes', async () => (await draws()) > frozen);
  key(second, 'W', ['control']);
  await wait('Ctrl+W', () => second.isDestroyed() && views().length === 1 && page.isFocused());
  key(page, 'T', ['control', 'shift']);
  await wait('reopen', () => views().length === 2 && ready(views()[1].webContents));
  console.log('PASS Ctrl+L, Escape, Ctrl+T, Ctrl+Tab, tab click, Ctrl+W, Ctrl+Shift+T');
  console.log('PASS canvas draws while active, stops when hidden and resumes on switch');
  const reopened = views()[1].webContents;
  let request;
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['https://www.google.com/*'] },
    (details, callback) => {
      request = details.url;
      callback({ redirectURL: url + 'search' + new URL(request).search });
    },
  );
  await click(reopened, 'input');
  await reopened.insertText('night skies');
  await click(reopened, 'button');
  await wait('Google request', () => request);
  assert.equal(request, 'https://www.google.com/search?q=night%20skies');
  console.log(`PASS intercepted ${request}`);
  await wait(
    'fixture result',
    () => reopened.getTitle() === 'Local search results' && !reopened.isLoading(),
  );
  assert.equal(await reopened.executeJavaScript('document.querySelectorAll("article").length'), 2);
  await reopened.executeJavaScript(
    'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
  );
  await screenshot(win, views()[1], 'results');
  console.log('PASS redirected to local search fixture, 2 results');
  server.close();
  console.log('Electron smoke passed');
}
run().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
