'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, nativeImage, session } = require('electron');
require('../src/main');

async function wait(label, predicate) {
  const end = Date.now() + 7000;
  do {
    const value = await predicate();
    if (value) return value;
    await delay(20);
  } while (Date.now() < end);
  throw Error(`Timeout: ${label}`);
}
function key(wc, keyCode, modifiers = []) {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (keyCode === 'Enter' || keyCode === 'k') {
    wc.sendInputEvent({ type: 'char', keyCode: keyCode === 'Enter' ? '\r' : keyCode });
  }
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}
async function click(wc, selector) {
  const point = await wait(`clickable ${selector}`, () =>
    wc.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return false;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
  })()`),
  );
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
    wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  }
}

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
  await wait('new tab', () => ready(page));
  await page.executeJavaScript(
    'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
  );
  assert.ok(!(await page.capturePage()).isEmpty());
  console.log(
    `Launch to visible new tab (including first capture): ${Date.now() - Number(process.env.VITRO_LAUNCH)} ms`,
  );
  const { width, height } = win.getContentBounds();
  assert.ok(width > 0 && height > 92);
  assert.deepEqual(first.getBounds(), { x: 0, y: 92, width, height: height - 92 });
  await screenshot(win, first, 'newtab');

  let hits = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/') hits++;
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    res.end('<title>Vitro local test</title><h1>Vitro local test</h1>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  await click(page, 'input');
  key(page, 'k');
  await wait('k typed', () => page.executeJavaScript('document.querySelector("input").value === "k"'));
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
  await click(chrome, '[data-action=back]');
  await wait('back', () => ready(page));
  await click(chrome, '[data-action=forward]');
  await wait('forward', loaded);
  const before = hits;
  await click(chrome, '[data-action=reload]');
  await wait('reload', () => hits > before && loaded());
  await click(page, 'h1');
  await wait('web page focused', () => page.isFocused());
  key(page, 'L', ['control']);
  await wait('Ctrl+L selects URL', () => chrome.executeJavaScript(`(() => {
    const field = document.querySelector('input');
    return document.activeElement === field && field.selectionStart === 0 &&
      field.selectionEnd === field.value.length && field.value === ${JSON.stringify(url)};
  })()`));
  await chrome.insertText('discard this');
  key(chrome, 'Escape');
  await wait('Escape restores URL', async () => page.isFocused() &&
    (await chrome.executeJavaScript('document.querySelector("input").value')) === url);
  key(page, 'T', ['control']);
  await wait('Ctrl+T', () => views().length === 2 && ready(views()[1].webContents));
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
  await wait('bang visible', () => second.executeJavaScript('document.querySelector("input").value === "!gh electron"'));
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
  const reopened = views()[1].webContents;
  let request;
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['https://www.google.com/*'] },
    (details, callback) => {
      request = details.url;
      callback({ cancel: true });
    },
  );
  await click(reopened, 'input');
  await reopened.insertText('two words');
  await click(reopened, 'button');
  await wait('Google request', () => request);
  assert.equal(request, 'https://www.google.com/search?q=two%20words');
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
