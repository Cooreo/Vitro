let engine = 'DuckDuckGo';
window.newTab = {
  setEngine(name) {
    engine = name;
    const field = document.querySelector('input');
    field.placeholder = `Search ${name} or type a URL`;
    field.setAttribute('aria-label', field.placeholder);
  },
  submit(value) {
    const target = VitroShared.browserTarget(value, undefined, engine);
    if (target && /^https?:\/\//i.test(target)) location.assign(target);
  },
  onMotion(callback) {
    const sync = () => callback(document.hasFocus() && !document.hidden);
    for (const event of ['focus', 'blur', 'pageshow']) window.addEventListener(event, sync);
    document.addEventListener('visibilitychange', sync);
    sync();
  },
};
newTab.setEngine(engine);
