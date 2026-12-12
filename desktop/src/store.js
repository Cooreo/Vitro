'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Tiny JSON store with atomic-ish writes.
 *
 * Keeps window bounds and the tab session across launches. Custom bangs are
 * persisted separately through the localStorage-compatible adapter returned by
 * `bangStore()`, because shared/js/vitro-core.js expects a Web Storage object.
 */
class Store {
  constructor(file) {
    this.file = file;
    this.data = this.read();
  }

  read() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  get() {
    return this.data;
  }

  update(fn) {
    try {
      const next = fn(Object.assign({}, this.data));
      this.data = next && typeof next === 'object' ? next : this.data;
      this.write();
    } catch (err) {
      console.warn('[vitro] could not persist state:', err && err.message);
    }
    return this.data;
  }

  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  /** localStorage-alike over `customBangs` in the same JSON file. */
  bangStore() {
    const self = this;
    return {
      getItem(key) {
        const bangs = self.data.customBangs || {};
        return Object.prototype.hasOwnProperty.call(bangs, key) ? bangs[key] : null;
      },
      setItem(key, value) {
        self.update(prev => {
          const bangs = Object.assign({}, prev.customBangs);
          bangs[key] = String(value);
          return Object.assign({}, prev, { customBangs: bangs });
        });
      },
      removeItem(key) {
        self.update(prev => {
          const bangs = Object.assign({}, prev.customBangs);
          delete bangs[key];
          return Object.assign({}, prev, { customBangs: bangs });
        });
      },
    };
  }
}

module.exports = Store;
