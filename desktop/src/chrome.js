'use strict';
const { send } = browser;
const paths = {
  new: 'M4 12h16M12 4v16',
  minimize: 'M5 12h14',
  maximize: 'M5 5h14v14H5z',
  quit: 'M5 5l14 14M5 19L19 5',
  back: 'M20 12H4m7-7-7 7 7 7',
  forward: 'M4 12h16m-7-7 7 7-7 7',
  reload: 'M20 10A8 8 0 1 0 19 16M20 4v6h-6',
  stop: 'M6 6l12 12M6 18 18 6',
  menu: 'M4 9a5 5 0 1 0 10 0 5 5 0 1 0-10 0M13 17a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M17 5a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
};
function icon(name) {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
document.body.classList.toggle('mac', browser.mac);
const input = document.querySelector('input');
const buttons = {};
for (const button of document.querySelectorAll('button')) {
  buttons[button.dataset.action] = button;
  button.innerHTML = icon(button.dataset.action);
  button.onclick = () => send(button.dataset.action);
}
let current = '';
let engine = 'Google';
const importedEngines = new Map();
browser.onEngines((rows) => {
  importedEngines.clear();
  for (const row of rows) importedEngines.set(row.keyword, row.url);
});
function target(text) {
  const { bang, query } = VitroShared.parseInput(text);
  if (importedEngines.has(bang) && !Object.hasOwn(VitroShared.mergedBangs(), bang)) {
    return importedEngines.get(bang).replaceAll('{searchTerms}', encodeURIComponent(query));
  }
  if (/^vitro:\/\/settings\/?$/i.test(text.trim())) return 'vitro://settings/';
  if (/^vitro:\/\/welcome\/?$/i.test(text.trim())) return 'vitro://welcome/';
  return VitroShared.browserTarget(text, undefined, engine);
}
function tintChrome(rgb) {
  const root = document.documentElement;
  if (!rgb) {
    root.style.removeProperty('--page-color');
    delete root.dataset.tone;
    return;
  }
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  // Pick whichever of white or black has the greater WCAG contrast ratio.
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  root.dataset.tone = luminance < 0.179 ? 'dark' : 'light';
  root.style.setProperty('--page-color', `rgb(${rgb.join(',')})`);
}
browser.onState((state) => {
  motionEnabled = state.motion;
  document.documentElement.classList.toggle('still', !motionEnabled);
  if (!motionEnabled) stopMotion();
  tintChrome(state.pageColor);
  renderTabs(state);
  engine = state.engine;
  input.placeholder = `Search ${engine} or type a URL`;
  current = state.url;
  if (document.activeElement !== input) input.value = current;
  document.querySelector('form span').innerHTML = icon(
    current.startsWith('https:') ? 'lock' : 'globe',
  );
  buttons.back.disabled = !state.back;
  buttons.forward.disabled = !state.forward;
  const action = state.loading ? 'stop' : 'reload';
  buttons.reload.dataset.action = action;
  buttons.reload.querySelector('path').setAttribute('d', paths[action]);
  buttons.reload.title = state.loading ? 'Stop' : 'Reload';
  buttons.maximize.title = state.maximized ? 'Restore' : 'Maximize';
});
input.onclick = () => input.select();
input.onblur = () => {
  input.value = current;
};
browser.onAddress(() => {
  input.focus();
  input.select();
});
input.onkeydown = (event) => {
  if (event.key === 'Escape') {
    input.blur();
    send('page');
  }
};
input.form.onsubmit = (event) => {
  event.preventDefault();
  const url = target(input.value);
  input.blur();
  if (url) send('navigate', url);
};

const strip = document.querySelector('section');
strip.onwheel = (event) => {
  strip.scrollLeft += event.deltaY;
};
strip.ondragover = (event) => event.preventDefault();
strip.ondrop = (event) => {
  event.preventDefault();
  const id = Number(event.dataTransfer.getData('application/x-vitro-tab'));
  const index = [...strip.children].filter((node) => {
    const box = node.getBoundingClientRect();
    return Number(node.dataset.id) !== id && event.clientX > box.left + box.width / 2;
  }).length;
  send('move', { id, index });
};
function tabNode(id) {
  const node = document.createElement('div');
  node.setAttribute('role', 'tab');
  node.dataset.id = id;
  node.draggable = true;
  node.innerHTML = `<span>${icon('globe')}<img referrerpolicy="no-referrer" alt=""></span><label></label><button title="Close tab">${icon('stop')}</button>`;
  const img = node.querySelector('img');
  img.onerror = () => img.removeAttribute('src');
  node.ondragstart = (event) => event.dataTransfer.setData('application/x-vitro-tab', String(id));
  node.onclick = (event) => send(event.target.closest('button') ? 'close' : 'select', id);
  return node;
}
// Animate only structural changes. Title, favicon and loading updates must
// not interrupt a tab that is already settling into its slot.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
browser.onReload(() => {
  if (reduceMotion.matches || !motionEnabled) return;
  const button = buttons.reload;
  button.classList.remove('pop');
  void button.offsetWidth;
  button.classList.add('pop');
});
buttons.reload.addEventListener('animationend', (event) => {
  if (event.animationName === 'bubble-pop') buttons.reload.classList.remove('pop');
});
let motionEnabled = true;
const moving = new Map();
function slide(node, from, duration) {
  moving.get(node)?.cancel();
  const animation = node.animate([from, { transform: 'none', opacity: 1 }], {
    duration,
    easing: 'cubic-bezier(.2,.85,.25,1)',
  });
  moving.set(node, animation);
  animation.onfinish = animation.oncancel = () => {
    if (moving.get(node) === animation) moving.delete(node);
  };
}
reduceMotion.addEventListener('change', () => {
  if (reduceMotion.matches) stopMotion();
});
function stopMotion() {
  buttons.reload.classList.remove('pop');
  for (const animation of moving.values()) animation.cancel();
}
function slots() {
  return new Map(
    [...strip.children, buttons.new].map((node) => [
      node,
      { left: node.offsetLeft, width: node.offsetWidth },
    ]),
  );
}
function settleTabs(before) {
  for (const [node, box] of slots()) {
    const old = before.get(node);
    if (!old) {
      slide(node, { opacity: 0, transform: 'translateY(7px) scale(.92)' }, 205);
    } else if (old.left !== box.left || old.width !== box.width) {
      slide(
        node,
        { transform: `translateX(${old.left - box.left}px) scaleX(${old.width / box.width})` },
        175,
      );
    }
  }
}
function renderTabs(state) {
  const old = strip.querySelector('[aria-selected=true]');
  const nodes = new Map([...strip.children].map((node) => [Number(node.dataset.id), node]));
  const animate =
    motionEnabled && !state.restoring && !reduceMotion.matches && nodes.size !== state.tabs.length;
  const before = animate && slots();
  state.tabs.forEach(({ id, title, favicon }, index) => {
    const node = nodes.get(id) || tabNode(id);
    nodes.delete(id);
    if (strip.children[index] !== node) strip.insertBefore(node, strip.children[index] || null);
    node.setAttribute('aria-selected', id === state.active);
    node.title = node.querySelector('label').textContent = title;
    const img = node.querySelector('img');
    if (!favicon) img.removeAttribute('src');
    else if (img.src !== favicon) img.src = favicon;
  });
  for (const node of nodes.values()) node.remove();
  const selected = strip.querySelector('[aria-selected=true]');
  if (selected !== old) {
    input.blur();
  }
  if (selected && (selected !== old || animate))
    selected.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  if (before) settleTabs(before);
}

// Resolve both forms here so they share the same custom bang store.
browser.onResolve((id, text) => send('resolved', { id, url: target(text) }));
