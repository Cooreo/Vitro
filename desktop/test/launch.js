'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const electron = require('electron');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vitro-smoke-'));
try {
  const result = spawnSync(
    electron,
    [
      `--user-data-dir=${profile}`,
      '--disable-gpu',
      '--force-device-scale-factor=1',
      path.join(__dirname, process.argv[2] === 'frame' ? 'frame.js' : 'smoke.js'),
    ],
    { stdio: 'inherit', timeout: 100000, env: { ...process.env, VITRO_LAUNCH: String(Date.now()) } },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
