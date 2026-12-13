'use strict';
const fs = require('node:fs');
const path = require('node:path');

function sessionFile(directory, home) {
  const file = path.join(directory, 'tabs.json');
  const safe = (url) =>
    url === 'vitro://settings/' || (typeof url === 'string' && /^https?:\/\//i.test(url))
      ? url
      : home;
  function load() {
    try {
      const { urls, selected } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(urls) && urls.length && urls.length <= 100) {
        return { urls: urls.map(safe), selected: Number.isInteger(selected) ? selected : 0 };
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not restore tabs:', error.message);
    }
    return { urls: [home], selected: 0, firstRun: true };
  }
  function save(tabs, active) {
    try {
      const urls = tabs.map((tab) => safe(tab.wc.getURL() || tab.initial));
      fs.writeFileSync(file + '.tmp', JSON.stringify({ urls, selected: tabs.indexOf(active) }), {
        mode: 0o600,
      });
      fs.renameSync(file + '.tmp', file);
    } catch (error) {
      console.warn('Could not save tabs:', error.message);
    }
  }
  function clear() {
    try {
      fs.rmSync(file, { force: true });
    } catch (error) {
      console.warn('Could not remove saved tabs:', error.message);
    }
  }
  return { load, save, clear };
}
module.exports = { sessionFile };

function preferencesFile(directory) {
  const file = path.join(directory, 'settings.json');
  const choices = {
    setupComplete: [true],
    tint: [true, false],
    motion: [true, false],
    animateHome: [true, false],
    restore: [true, false],
    theme: ['system', 'light', 'dark'],
    engine: ['Google', 'DuckDuckGo', 'Wikipedia'],
  };
  const values = {
    theme: 'system',
    engine: 'Google',
    tint: true,
    motion: true,
    animateHome: true,
    restore: true,
  };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const key of Object.keys(choices)) {
      if (choices[key].includes(saved?.[key])) values[key] = saved[key];
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Could not read preferences:', error.message);
  }
  function set(key, value) {
    if (!Object.hasOwn(choices, key) || !choices[key].includes(value)) return false;
    try {
      fs.writeFileSync(file + '.tmp', JSON.stringify({ ...values, [key]: value }), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
      values[key] = value;
      return true;
    } catch (error) {
      console.warn('Could not save preferences:', error.message);
      return false;
    }
  }
  return { values, set };
}
module.exports.preferencesFile = preferencesFile;
