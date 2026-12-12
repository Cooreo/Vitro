'use strict';

/**
 * Minimal Chrome DevTools Protocol client (no dependencies).
 *
 * Used by the dev-time render harness to drive the real Vitro UI documents in
 * headless Chromium: evaluate JS, click, type and capture screenshots.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function request(port, method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 400) return reject(new Error(`${method} ${urlPath} -> ${res.statusCode}: ${data.slice(0, 200)}`));
        try { resolve(JSON.parse(data)); } catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitForBrowser(port, timeoutMs = 30000) {
  const started = Date.now();
  for (;;) {
    try {
      return await request(port, 'GET', '/json/version');
    } catch (_) {
      if (Date.now() - started > timeoutMs) throw new Error(`CDP endpoint on ${port} never came up`);
      await new Promise(r => setTimeout(r, 250));
    }
  }
}

class Session {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
        return;
      }
      const list = this.handlers.get(msg.method);
      if (list) for (const fn of list) fn(msg.params);
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(payload);
    });
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }

  async eval(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const desc = result.exceptionDetails.exception && result.exceptionDetails.exception.description;
      throw new Error(desc || result.exceptionDetails.text);
    }
    return result.result.value;
  }

  async waitFor(expression, { timeout = 8000, interval = 60 } = {}) {
    const started = Date.now();
    for (;;) {
      let value;
      try { value = await this.eval(expression); } catch (_) { value = undefined; }
      if (value) return value;
      if (Date.now() - started > timeout) throw new Error(`timed out waiting for: ${expression}`);
      await new Promise(r => setTimeout(r, interval));
    }
  }

  /** Real mouse input at viewport coordinates. */
  async click(x, y) {
    const base = { x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 };
    await this.send('Input.dispatchMouseEvent', Object.assign({ type: 'mouseMoved' }, base));
    await this.send('Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed' }, base));
    await this.send('Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased' }, base));
  }

  /** Real click on the centre of a CSS selector. */
  async clickSelector(selector) {
    const box = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!box) throw new Error(`no element for ${selector}`);
    await this.click(box.x, box.y);
    return box;
  }

  async type(text) {
    for (const ch of text) {
      await this.send('Input.dispatchKeyEvent', { type: 'char', text: ch });
    }
  }

  async key(key, { code = key, modifiers = 0 } = {}) {
    const windowsVirtualKeyCode = key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0;
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key, code, windowsVirtualKeyCode, nativeVirtualKeyCode: windowsVirtualKeyCode, modifiers,
    });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers });
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  }

  /** Load a document with the given scripts injected before any page script. */
  async open(url, scripts = []) {
    for (const script of scripts) {
      await this.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
    }
    await this.send('Page.navigate', { url });
    return this;
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    });
  }

  close() {
    try { this.ws.close(); } catch (_) { /* ignore */ }
  }
}

async function attach(port, wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error(`cannot open ${wsUrl}`)), { once: true });
  });
  return new Session(ws);
}

async function newPage(port, target) {
  const created = await request(port, 'PUT', `/json/new?${encodeURIComponent(target || 'about:blank')}`);
  const session = await attach(port, created.webSocketDebuggerUrl);
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  return session;
}

module.exports = { waitForBrowser, newPage, attach, request };
