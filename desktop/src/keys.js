'use strict';

/**
 * Pure keyboard-acceleration helpers.
 *
 * Chromium reports shortcuts pressed inside a page through `before-input-event`;
 * these functions turn that event into the same normalised string the shortcut
 * table uses, so one table serves the whole app. Kept free of Electron imports
 * so it can be unit tested with plain Node.
 */

const isMac = process.platform === 'darwin';

const NAMED_KEYS = {
  arrowleft: 'Left',
  arrowright: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
  pageup: 'PgUp',
  pagedown: 'PgDown',
  escape: 'Escape',
  enter: 'Return',
  ' ': 'Space',
  tab: 'Tab',
};

/**
 * @param {{key: string, control?: boolean, meta?: boolean, shift?: boolean, alt?: boolean}} input
 * @param {string} [platform] 'darwin' | anything else
 * @returns {string|null} e.g. "Ctrl+Shift+T", "F5", or null when bare text.
 */
function accelFor(input, platform = process.platform) {
  if (!input || typeof input.key !== 'string') return null;
  const key = input.key;
  const lower = key.toLowerCase();
  const mac = platform === 'darwin';
  const ctrl = mac ? Boolean(input.meta) : Boolean(input.control);

  const parts = [];
  if (ctrl) parts.push('Ctrl');
  if (input.shift) parts.push('Shift');
  if (input.alt) parts.push('Alt');

  let name;
  if (NAMED_KEYS[lower]) name = NAMED_KEYS[lower];
  else if (/^f\d{1,2}$/.test(lower)) name = lower.toUpperCase();
  else if (/^[a-z0-9]$/.test(lower)) name = lower;
  else if (key.length === 1) name = key;
  else name = key.charAt(0).toUpperCase() + key.slice(1);

  // '+' arrives as '=' with Shift on most layouts; both mean zoom in.
  if (name === '+' || name === '=') name = '=';
  if (name === '_') name = '-';

  if (!parts.length) {
    return /^F\d{1,2}$/.test(name) ? name : null;
  }
  return `${parts.join('+')}+${name}`;
}

/** True when the event matches an accelerator from the shortcut table. */
function matchesAccel(input, accel, platform = process.platform) {
  return accelFor(input, platform) === accel;
}

module.exports = { accelFor, matchesAccel, isMac };
