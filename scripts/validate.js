'use strict';

/**
 * Static validation pass: parse JSON, syntax-check JavaScript, confirm the
 * files the desktop shell actually loads exist. Runs in CI.
 *
 * This is a cheap gate, not proof the app works — `npm run smoke` launches the
 * real Electron app for that.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
let failures = 0;

const fail = (msg) => { console.error(`✗ ${msg}`); failures++; };
const ok = (msg) => { console.log(`✓ ${msg}`); };

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`JSON invalid: ${file} (${e.message})`);
    return null;
  }
}

function syntaxCheck(file) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    ok(`syntax: ${path.relative(ROOT, file)}`);
  } catch (e) {
    fail(`syntax error: ${file}\n${e.stderr ? e.stderr.toString() : e.message}`);
  }
}

for (const f of ['package.json', 'desktop/package.json']) {
  const abs = path.join(ROOT, f);
  if (fs.existsSync(abs)) { if (readJson(abs)) ok(`json: ${f}`); } else fail(`missing ${f}`);
}

const JS_FILES = [
  'shared/js/vitro-core.js',
  'desktop/src/main.js',
  'desktop/src/tab.js',
  'desktop/src/store.js',
  'desktop/src/layout.js',
  'desktop/src/constants.js',
  'desktop/src/keys.js',
  'desktop/src/favicons.js',
  'desktop/src/preload-ui.js',
  'desktop/src/preload-bar.js',
  'desktop/src/preload-find.js',
  'desktop/ui/shell.js',
  'desktop/ui/bar.js',
  'desktop/ui/find.js',
  'desktop/scripts/sync-shared.js',
  'desktop/test/render/cdp.js',
  'desktop/test/render/preview.js',
  'desktop/test/render/mock-bridge.js',
  'desktop/test/smoke.js',
  'desktop/test/harness-run.js',
  'desktop/test/harness/harness.js',
  'desktop/test/harness/bootstrap.js',
  'desktop/test/mocks/electron.js',
  'desktop/test/fixtures/site.js',
];
for (const jsf of JS_FILES) {
  const abs = path.join(ROOT, jsf);
  if (fs.existsSync(abs)) syntaxCheck(abs);
  else fail(`missing ${jsf}`);
}

const FILES = [
  'shared/assets/vitro-droplet.svg',
  'shared/tests/bangs.test.js',
  'desktop/ui/index.html',
  'desktop/ui/shell.css',
  'desktop/ui/bar.html',
  'desktop/ui/bar.css',
  'desktop/ui/find.html',
  'desktop/ui/find.css',
  'desktop/ui/newtab.html',
  'desktop/ui/newtab.css',
  'desktop/test/unit/layout.test.js',
  'desktop/test/unit/keys.test.js',
  '.github/workflows/validate.yml',
  '.github/workflows/build-release.yml',
];
for (const asset of FILES) {
  if (fs.existsSync(path.join(ROOT, asset))) ok(`asset: ${asset}`);
  else fail(`missing ${asset}`);
}

// The window must never be transparent: greps the one place that could make it so.
const mainSrc = fs.readFileSync(path.join(ROOT, 'desktop/src/main.js'), 'utf8');
if (/transparent:\s*true/.test(mainSrc)) fail('desktop/src/main.js sets transparent: true');
else ok('window is opaque (no transparent: true)');
if (!/setBounds\(/.test(fs.readFileSync(path.join(ROOT, 'desktop/src/tab.js'), 'utf8'))
  && !/setBounds\(/.test(mainSrc)) {
  fail('page views are never given bounds');
} else {
  ok('page views receive bounds');
}

if (failures) {
  console.error(`\n${failures} validation failure(s)`);
  process.exit(1);
}
console.log('\nAll validations passed.');
