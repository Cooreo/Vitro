window.newTab = {
  submit(value) {
    const target = VitroShared.browserTarget(value);
    if (target && /^https?:\/\//i.test(target)) location.assign(target);
  },
  onMotion(callback) {
    const sync = () => callback(document.hasFocus() && !document.hidden);
    for (const event of ['focus', 'blur', 'pageshow']) window.addEventListener(event, sync);
    document.addEventListener('visibilitychange', sync);
    sync();
  },
};
