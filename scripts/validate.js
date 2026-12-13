'use strict';

/**
 * Static validation pass: parse JSON files, syntax-check JS files,
 * verify shared asset presence. Runs on every CI build.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
let failures = 0;

function fail(msg) {
  console.error(`✗ ${msg}`);
  failures++;
}

function ok(msg) {
  console.log(`✓ ${msg}`);
}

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
  if (fs.existsSync(abs)) {
    const j = readJson(abs);
    if (j) ok(`json: ${f}`);
  } else {
    fail(`missing ${f}`);
  }
}

for (const jsf of [
  'shared/js/vitro-core.js',
  'desktop/src/chrome.js',
  'desktop/src/menu.js',
  'desktop/src/settings.js',
  'desktop/src/welcome.js',
  'desktop/src/updates.js',
  'desktop/src/importer.js',
  'desktop/src/discovery.js',
  'desktop/src/downloads.js',
  'desktop/src/profile.js',
  'desktop/src/shield.js',
  'android/app/src/main/assets/mobile.js',
  'desktop/src/page.js',
  'desktop/src/newtab.js',
  'desktop/test/launch.js',
  'desktop/test/smoke.js',
  'desktop/src/main.js',
  'desktop/src/preload.js',
  'desktop/scripts/sync-shared.js',
]) {
  const abs = path.join(ROOT, jsf);
  if (fs.existsSync(abs)) syntaxCheck(abs);
  else fail(`missing ${jsf}`);
}

for (const asset of [
  'shared/assets/vitro-droplet.svg',
  'desktop/src/chrome.css',
  'desktop/src/chrome.html',
  'desktop/src/menu.html',
  'desktop/src/settings.html',
  'desktop/src/welcome.html',
  'desktop/src/welcome.css',
  'desktop/src/newtab.css',
  'desktop/src/newtab.html',
  'android/app/build.gradle',
  'android/app/src/main/java/com/vitro/shell/Updates.kt',
  'android/settings.gradle',
  'android/build.gradle',
  'android/gradle.properties',
  'android/app/src/main/AndroidManifest.xml',
  'android/app/src/main/java/com/vitro/shell/MainActivity.kt',
  '.github/workflows/validate.yml',
  '.github/workflows/auto-merge.yml',
  '.github/workflows/build-release.yml',
]) {
  if (fs.existsSync(path.join(ROOT, asset))) ok(`asset: ${asset}`);
  else fail(`missing ${asset}`);
}

// Kotlin: check for the gradle build scripts
const kt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/vitro/shell/MainActivity.kt'), 'utf8');
for (const token of ['class MainActivity', 'shouldInterceptRequest', 'enableEdgeToEdge', 'onProgressChanged', 'updates.resume()']) {
  if (!kt.includes(token)) fail(`MainActivity.kt missing token: ${token}`);
}
ok('kotlin structure tokens present');

if (failures) {
  console.error(`\n${failures} validation failure(s)`);
  process.exit(1);
}
console.log('\nAll validations passed.');
