'use strict';

/**
 * Tiny local test site for the smoke test. No dependencies.
 *   GET /           -> page titled "Vitro Smoke Page"
 *   GET /second     -> page titled "Second Page", with a popup button and a download link
 *   GET /popup      -> page opened as a popup, titled "Popup Landed"
 *   GET /download   -> attachment
 */

const http = require('node:http');

const PAGE_TITLE = 'Vitro Smoke Page';
const SECOND_TITLE = 'Second Page';

function html(title, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>html{font:16px/1.5 system-ui,sans-serif;padding:40px;color:#111}
button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #ccc;background:#fff}
a{color:#0b62d6}</style></head><body>${body}</body></html>`;
}

function start() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html(PAGE_TITLE, `
        <h1 id="heading">Local smoke page</h1>
        <p>This page is served by the Vitro smoke test.</p>
        <a id="second" href="/second">Go to the second page</a>
      `));
      return;
    }
    if (url.pathname === '/second') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html(SECOND_TITLE, `
        <h1 id="heading">Second page</h1>
        <button id="popup">Open popup</button>
        <a id="download" href="/download" download="vitro-smoke.txt">Download a file</a>
      `));
      return;
    }
    if (url.pathname === '/popup') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html('Popup Landed', '<h1 id="heading">Popup landed in a tab</h1>'));
      return;
    }
    if (url.pathname === '/download') {
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': 'attachment; filename="vitro-smoke.txt"',
      });
      res.end('vitro smoke download\n');
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        port,
        origin: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
        titles: { page: PAGE_TITLE, second: SECOND_TITLE },
      });
    });
  });
}

module.exports = { start, PAGE_TITLE, SECOND_TITLE };
