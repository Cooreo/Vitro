'use strict';
const fs = require('node:fs');
const path = require('node:path');

function sessionFile(directory, home) {
  const file = path.join(directory, 'tabs.json');
  const safe = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : home);
  function load() {
    try {
      const { urls, selected } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(urls) && urls.length && urls.length <= 100) {
        return { urls: urls.map(safe), selected: Number.isInteger(selected) ? selected : 0 };
      }
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Could not restore tabs:', error.message);
    }
    return { urls: [home], selected: 0 };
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
  return { load, save };
}
module.exports = { sessionFile };
