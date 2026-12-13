'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function defaultRoots(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'win32') return [env.LOCALAPPDATA, env.APPDATA].filter(Boolean);
  if (platform === 'darwin') return [path.join(home, 'Library', 'Application Support')];
  return [env.XDG_CONFIG_HOME, path.join(home, '.config')].filter(Boolean);
}
async function directories(root) {
  try {
    return (await fs.readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  } catch {
    return [];
  }
}
async function hasBookmarks(folder) {
  try {
    return (await fs.lstat(path.join(folder, 'Bookmarks'))).isFile();
  } catch {
    return false;
  }
}
// Only enumerate browser roots and their profile containers, never the contents of unrelated apps.
async function discover(roots = defaultRoots()) {
  const found = [];
  async function inspect(browser, folder) {
    if (browser === 'Opera GX' && (await hasBookmarks(folder))) found.push({ browser, folder });
    for (const { name } of await directories(folder)) {
      const child = path.join(folder, name);
      if (/^(Default|Profile \d+)$/i.test(name) && (await hasBookmarks(child)))
        found.push({ browser, folder: child });
      if (/^User Data$/i.test(name)) await inspect(browser, child);
      if (browser === 'Opera GX' && /^_side_profiles$/i.test(name)) {
        for (const profile of await directories(child))
          await inspect(browser, path.join(child, profile.name));
      }
    }
  }
  for (const root of new Set(roots)) {
    for (const { name } of await directories(root)) {
      const folder = path.join(root, name);
      if (/^(helium|net\.imput\.helium|app\.helium\.He|imput\.helium)$/i.test(name))
        await inspect('Helium', folder);
      if (/^(Opera GX Stable|opera-gx|com\.operasoftware\.operagx)$/i.test(name))
        await inspect('Opera GX', folder);
      if (/^(Opera Software|imput)$/i.test(name)) {
        for (const entry of await directories(folder)) {
          if (/^Opera GX Stable$/i.test(entry.name))
            await inspect('Opera GX', path.join(folder, entry.name));
          if (/^Helium$/i.test(entry.name)) await inspect('Helium', path.join(folder, entry.name));
        }
      }
    }
  }
  return found.sort(
    (a, b) => a.browser.localeCompare(b.browser) || a.folder.localeCompare(b.folder),
  );
}
module.exports = { defaultRoots, discover };
