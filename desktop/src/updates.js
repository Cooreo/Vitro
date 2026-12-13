'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');
const repository = 'Cooreo/Vitro';
const day = 86400000;

function newer(a, b) {
  const previous = b.split('.').map(Number);
  const parts = a.split('.').map(Number);
  const i = parts.findIndex((n, index) => n !== previous[index]);
  return i >= 0 && parts[i] > previous[i];
}
function selectRelease(releases, current, portable) {
  if (!Array.isArray(releases)) throw Error('Invalid release feed');
  let best;
  for (const release of releases) {
    const tag = release?.tag_name;
    if (
      release?.draft ||
      release?.prerelease ||
      typeof tag !== 'string' ||
      !/^v?\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(tag)
    )
      continue;
    const version = tag.replace(/^v/, '');
    if (!newer(version, best?.version || current)) continue;
    const name = `Vitro-${portable ? 'Portable' : 'Setup'}-${version}-x64.exe`;
    const asset = release.assets?.find((item) => item.name === name && item.state === 'uploaded');
    if (!asset) continue;
    best = {
      version,
      name,
      size: asset.size,
      digest: asset.digest,
      url: `https://github.com/${repository}/releases/download/${tag}/${name}`,
    };
  }
  if (
    best &&
    (!/^sha256:[a-f0-9]{64}$/.test(best.digest) ||
      !Number.isSafeInteger(best.size) ||
      best.size < 1 ||
      best.size > 512 * 1024 * 1024)
  )
    throw Error('Unverifiable release');
  return best;
}

async function download(update, directory, request = fetch) {
  const folder = await fs.mkdtemp(path.join(directory, 'Vitro-update-'));
  const file = path.join(folder, update.name);
  try {
    const response = await request(update.url, { signal: AbortSignal.timeout(300000) });
    if (!response.ok || !response.body || !response.url.startsWith('https://'))
      throw Error('Download unavailable');
    const hash = createHash('sha256');
    let size = 0;
    await pipeline(
      response.body,
      async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > update.size) throw Error('Oversized file');
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(file + '.part', { flags: 'wx' }),
    );
    if (size !== update.size || 'sha256:' + hash.digest('hex') !== update.digest)
      throw Error('Integrity check failed');
    await fs.rename(file + '.part', file);
    return file;
  } catch (error) {
    await fs.rm(folder, { recursive: true, force: true });
    throw error;
  }
}

function windowsUpdates(win, { app, dialog, shell }) {
  const version = app.getVersion();
  const portable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
  const stamp = path.join(app.getPath('userData'), 'update-check.json');
  let busy = false;
  let retryAfter = 0;
  async function check(manual = false) {
    if (busy) return 'An update check or download is already running.';
    if (win.isDestroyed() || (!manual && (!win.isFocused() || Date.now() < retryAfter))) return;
    busy = true;
    let downloading = false;
    try {
      const now = Date.now();
      if (!manual) {
        const last = Number(await fs.readFile(stamp, 'utf8').catch(() => 0));
        if (now >= last && now - last < day) return;
      }
      retryAfter = now + 3600000;
      const response = await fetch(
        `https://api.github.com/repos/${repository}/releases?per_page=100`,
        {
          headers: { 'User-Agent': `Vitro-Windows/${version}` },
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        },
      );
      if (!response.ok) throw Error('Cannot read release feed');
      const update = selectRelease(await response.json(), version, portable);
      if (win.isDestroyed() || (!manual && !win.isFocused())) return;
      await fs.writeFile(stamp, String(now)).catch(() => {});
      if (!update) return 'No newer stable Windows build available.';
      const choice = await dialog.showMessageBox(win, {
        type: 'info',
        message: `Vitro ${update.version} is available`,
        detail: `Download the ${portable ? 'portable build' : 'installer'} from GitHub and check its SHA-256 digest?`,
        buttons: ['Download', 'Later'],
        cancelId: 1,
        defaultId: 1,
      });
      if (choice.response !== 0) return `Vitro ${update.version} is available.`;
      downloading = true;
      const file = await download(update, app.getPath('downloads'));
      if (win.isDestroyed()) return;
      if (portable) {
        shell.showItemInFolder(file);
        return 'Verified portable build saved. Close Vitro and use the new executable.';
      }
      const action = await dialog.showMessageBox(win, {
        type: 'info',
        message: `Vitro ${update.version} downloaded`,
        detail:
          'The GitHub checksum matches. This installer is not publisher-signed. Save your work before closing Vitro.',
        buttons: ['Open installer and quit', 'Show in folder'],
        cancelId: 1,
        defaultId: 1,
      });
      if (action.response === 0 && !(await shell.openPath(file))) app.quit();
      else shell.showItemInFolder(file);
      return 'Verified installer saved to Downloads.';
    } catch {
      const message = 'Could not check or verify the update. Nothing was installed.';
      if (!manual && !win.isDestroyed() && win.isFocused() && downloading)
        await dialog.showMessageBox(win, { message });
      return message;
    } finally {
      busy = false;
    }
  }
  return { check, version, portable };
}
module.exports = { windowsUpdates, selectRelease, download };
