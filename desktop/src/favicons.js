'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Favicon cache for the rail.
 *
 * The window document is locked down by CSP (no remote images), so the main
 * process fetches each site's icon once, stores it under `favicons/` in user
 * data, and hands the UI a `vitro-asset://` URL. Cosmetic only: any failure
 * leaves the rail showing a text droplet.
 */
const SOURCE = (host) => `https://icons.duckduckgo.com/ip3/${host}.ico`;
const ALLOWED_SOURCE = /^https:\/\/icons\.duckduckgo\.com\/ip3\/[a-z0-9.-]+\.ico$/i;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

let cacheDir = null;
const resolved = new Map(); // host -> { stamp, url }
const inflight = new Set();

function setCacheDir(dir) {
  cacheDir = dir;
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
}

function hostOf(pageUrl) {
  try {
    const url = new URL(pageUrl);
    if (!/^https?:$/.test(url.protocol)) return null;
    return url.hostname.replace(/^www\./, '') || null;
  } catch (_) {
    return null;
  }
}

function fileNameFor(host) {
  const hash = crypto.createHash('sha1').update(host).digest('hex').slice(0, 10);
  return `${host.replace(/[^a-z0-9.-]/gi, '_')}-${hash}.ico`;
}

/** A `vitro-asset://` URL if the icon is cached and fresh, else null. */
function urlFor(pageUrl) {
  const host = hostOf(pageUrl);
  if (!host || !cacheDir) return null;
  const record = resolved.get(host);
  if (!record) return null;
  if (Date.now() - record.stamp > MAX_AGE_MS) return null;
  return record.url;
}

/**
 * Fetch and cache the icon for a page URL. Safe to call on every navigation:
 * results are memoised per host and concurrent calls are collapsed.
 */
async function ensure(pageUrl, fetchFn) {
  const host = hostOf(pageUrl);
  if (!host || !cacheDir) return null;
  const existing = urlFor(pageUrl);
  if (existing) return existing;
  const file = path.join(cacheDir, fileNameFor(host));
  if (fs.existsSync(file)) {
    const url = `vitro-asset://${path.basename(file)}`;
    resolved.set(host, { stamp: Date.now(), url });
    return url;
  }
  if (inflight.has(host) || typeof fetchFn !== 'function') return null;
  inflight.add(host);
  try {
    const source = SOURCE(host);
    if (!ALLOWED_SOURCE.test(source)) return null;
    const response = await fetchFn(source);
    if (!response || !response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > 512 * 1024) return null;
    fs.writeFileSync(file, buffer);
    const url = `vitro-asset://${path.basename(file)}`;
    resolved.set(host, { stamp: Date.now(), url });
    return url;
  } catch (_) {
    return null;
  } finally {
    inflight.delete(host);
  }
}

module.exports = { setCacheDir, urlFor, ensure, hostOf, fileNameFor, MAX_AGE_MS };
