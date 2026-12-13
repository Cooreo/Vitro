'use strict';
const { setTimeout: delay } = require('node:timers/promises');

async function wait(label, predicate) {
  const end = Date.now() + 7000;
  do {
    const value = await predicate();
    if (value) return value;
    await delay(20);
  } while (Date.now() < end);
  throw Error(`Timeout: ${label}`);
}
function key(wc, keyCode, modifiers = []) {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (keyCode === 'Enter' || keyCode === 'k') {
    wc.sendInputEvent({ type: 'char', keyCode: keyCode === 'Enter' ? '\r' : keyCode });
  }
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}
async function click(wc, selector) {
  const point = await wait(`clickable ${selector}`, () =>
    wc.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return false;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
  })()`),
  );
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
    wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  }
}

module.exports = { wait, click, key };
