'use strict';

/**
 * Copies shared/ web assets (CSS, JS, SVG, HTML) into desktop/assets/shared
 * so the packaged Electron app is self-contained.
 * Runs via npm prestart/prepack/dist.
 */

const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', '..', 'shared');
const DEST = path.join(__dirname, '..', 'assets', 'shared');

const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'tests']);
const EXCLUDE_FILES = new Set(['.DS_Store', 'Thumbs.db']);

function copyRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isDirectory() && EXCLUDE_DIRS.has(entry.name)) continue;
    if (entry.isFile() && EXCLUDE_FILES.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

try {
  fs.rmSync(DEST, { recursive: true, force: true });
  copyRecursive(SRC, DEST);
  console.log(`[vitro] synced shared assets -> ${path.relative(process.cwd(), DEST)}`);
} catch (e) {
  console.error('[vitro] sync-shared failed:', e.message);
  process.exit(1);
}
