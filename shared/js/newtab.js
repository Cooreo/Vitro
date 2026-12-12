/* =====================================================================
   Vitro shared client runtime — launcher morph, clock, bangs, pill.
   Used by desktop (Electron renderer) and mobile (Android WebView).
   ===================================================================== */
(() => {
  'use strict';

  const body = document.body;
  const params = new URLSearchParams(location.search);
  const platform = params.get('platform') || 'desktop';
  const isDesktop = platform === 'desktop';
  const isMobile = platform === 'mobile';
  body.dataset.platform = platform;

  const CORE = window.VitroShared;
  const bridge = isDesktop ? window.vitroDesktop : (isMobile ? window.VitroAndroid : null);

  const $ = (id) => document.getElementById(id);
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  /* ---------------- stage machine (shared visual shell) ------------- */

  function setStage(n) {
    body.dataset.stage = String(n);
    if (isMobile && bridge && typeof bridge.setStage === 'function') {
      bridge.setStage(n === 3 ? 'shell' : (n === 2 ? 'loading' : 'launcher'));
    }
  }

  window.Vitro = { setStage };

  /* ---------------- ambient clock ---------------- */

  const clockTime = $('clock-time');
  const clockDate = $('clock-date');

  function tickClock() {
    const d = new Date();
    if (clockTime) clockTime.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (clockDate) clockDate.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }
  tickClock();
  setInterval(tickClock, 1000);

  /* ---------------- toast ---------------- */

  let toastTimer = null;
  function toast(msg, ms = 1900) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  /* ---------------- custom bangs row ---------------- */

  function addBang() {
    const input = $('bang-input');
    if (!input) return;
    const raw = input.value.trim();
    if (!raw) return;
    // format: "!bang https://prefix" or "bang https://prefix" or "bang https://prefix query"
    const parts = raw.split(/\s+/, 2);
    const key = parts[0].replace(/^!/, '').toLowerCase();
    let url = parts[1];
    if (!url || !/^https?:\/\//i.test(url)) { toast('Use: !bang https://site.com/section?q='); return; }
    if (key === 'bang' || key === 'site' || key === 'url') { toast('Pick a bang key, e.g. !mysite https://…'); return; }
    try {
      CORE.addCustomBang(key, url);
      input.value = '';
      toast('Bang !' + key + ' saved');
    } catch (e) {
      toast('Could not save bang');
    }
  }
  const bangAdd = $('bang-add');
  if (bangAdd) bangAdd.addEventListener('click', addBang);
  const bangInput = $('bang-input');
  if (bangInput) bangInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addBang(); }
  });

  /* ---------------- search submit ---------------- */

  async function runSubmit(raw, kindHint) {
    const query = (raw == null ? ($('search-input') ? $('search-input').value : '') : raw).trim();
    if (!query) return;
    const resolution = CORE.resolveInput(query, CORE.mergedBangs());
    if (!resolution || !resolution.url) { toast('Nothing to navigate to'); return; }

    // Stage 2 immediately — the droplet animates over the latency window.
    setStage(2);

    const captionEl = $('loading-caption');
    if (captionEl) {
      captionEl.textContent = resolution.kind === 'search' ? 'warming up'
        : resolution.kind === 'bang' ? ('!' + resolution.bang)
        : (resolution.url.replace(/^https?:\/\//i, '').split('/')[0] || 'loading');
    }

    if (bridge) {
      try {
        await bridge.submit(resolution);
      } catch (err) {
        // Bridge failure means no window/view handoff — revert.
        setStage(1);
        toast('Could not open page');
      }
    } else {
      window.location.href = resolution.url;
    }
  }

  const searchForm = $('search-form');
  if (searchForm) searchForm.addEventListener('submit', (e) => { e.preventDefault(); runSubmit(); });
  const searchInput = $('search-input');
  if (searchInput) searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { setStage(1); }
  });

  /* ---------------- orbs ---------------- */

  document.querySelectorAll('.orb').forEach((orb) => {
    orb.addEventListener('click', () => {
      const bang = orb.dataset.orb;
      const url = CORE.quickLaunchUrl(bang);
      if (!url) { toast('Unknown orb'); return; }
      runSubmit(url);
    });
  });

  /* ---------------- platform-specific shell ---------------- */

  if (isDesktop) initDesktopShell();
  if (isMobile) initMobileShell();

  // focus the search field shortly after mount so Enter works immediately
  setTimeout(() => {
    if (bridge && bridge.interaction) bridge.interaction();
    const si = document.getElementById('search-input');
    if (si && body.dataset.stage !== '3') try { si.focus(); } catch (_) {}
  }, 350);

  /* ============ desktop ============ */
  function initDesktopShell() {
    const pill = $('pill');
    const pillInput = $('pill-input');
    const settingsSheet = $('settings-sheet');
    const closeBtn = $('close-btn');
    let pillOpen = false;

    function togglePill(force) {
      if (!pill) return;
      pillOpen = typeof force === 'boolean' ? force : !pillOpen;
      pill.classList.toggle('shown', pillOpen);
      if (pillOpen && pillInput) pillInput.focus();
    }
    window.addEventListener('keydown', (e) => {
      const modifier = e.ctrlKey || e.metaKey;
      if (modifier && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); togglePill(); return; }
      if (!modifier && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); togglePill(); return; }
      if (e.key === 'Escape') {
        if (settingsSheet && settingsSheet.classList.contains('shown')) { settingsSheet.classList.remove('shown'); return; }
        if (pillOpen) { togglePill(false); return; }
        returnToLauncher();
        return;
      }
      if (e.key === 'Enter' && !searchInputIsFocused()) { /* pill handled below */ }
    });
    function searchInputIsFocused() {
      return document.activeElement === searchInput;
    }

    /* pill: submit via new tab, close, reload, bangs toast, settings */
    if (pillInput) pillInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = pillInput.value.trim();
        togglePill(false);
        if (q) runSubmit(q);
      } else if (e.key === 'Escape') { togglePill(false); }
    });
    const pillBangsBtn = $('pill-bangs');
    if (pillBangsBtn) pillBangsBtn.addEventListener('click', () => {
      const known = Object.keys(CORE.mergedBangs()).slice(0, 12).map((b) => '!' + b).join(' ');
      toast('Bangs: ' + known);
    });
    const pillNew = $('pill-newtab');
    if (pillNew) pillNew.addEventListener('click', () => { pillInput.value = ''; togglePill(false); returnToLauncher(); });
    const pillReload = $('pill-reload');
    if (pillReload) pillReload.addEventListener('click', () => {
      if (bridge && bridge.reload) bridge.reload();
      toast('Reloading');
    });
    const pillSettings = $('pill-settings');
    if (pillSettings) pillSettings.addEventListener('click', () => { togglePill(false); showSettings(true); });
    const pillClose = $('pill-close');
    if (pillClose) pillClose.addEventListener('click', () => { if (bridge && bridge.closeWindow) bridge.closeWindow(); });
    closeBtn && closeBtn.addEventListener('click', () => { if (bridge && bridge.closeWindow) bridge.closeWindow(); });

    /* tab strip */
    const strip = $('tab-strip');
    const rail = $('tab-rail');
    async function refreshTabs() {
      if (!strip || !bridge || !bridge.getTabs) return;
      try {
        const tabs = await bridge.getTabs();
        renderTabs(tabs || []);
      } catch (_) { /* leave */ }
    }
    function renderTabs(tabs) {
      if (!strip || !rail) return;
      strip.innerHTML = ''; rail.innerHTML = '';
      tabs.forEach((t) => {
        const dot = document.createElement('button');
        dot.className = 'tabdot' + (t.active ? ' active' : '');
        dot.title = t.url || '';
        dot.setAttribute('aria-label', t.title || t.url || 'tab');
        dot.innerHTML = '<span class="dot"></span>';
        dot.addEventListener('click', () => { if (bridge && bridge.selectTab) bridge.selectTab(t.id); });
        strip.appendChild(dot);
        const item = document.createElement('div');
        item.className = 'tabrail-item';
        item.textContent = (t.title || t.url || '').slice(0, 120);
        rail.appendChild(item);
      });
      const add = document.createElement('button');
      add.className = 'tabadd'; add.title = 'New tab'; add.textContent = '+';
      add.addEventListener('click', () => returnToLauncher());
      strip.appendChild(add);
    }
    if (bridge && bridge.onTabsChanged) bridge.onTabsChanged(() => refreshTabs());
    refreshTabs();

    /* settings sheet */
    function showSettings(open) {
      if (!settingsSheet) return;
      settingsSheet.classList.toggle('shown', open);
    }
    const settingsAdblock = $('setting-adblock');
    const settingsHibernate = $('setting-hibernate');
    if (settingsAdblock) settingsAdblock.dataset.on = 'true';
    if (settingsHibernate) settingsHibernate.dataset.on = 'true';
    function wireSwitch(el, key) {
      if (!el) return;
      const render = () => el.classList.toggle('on', el.dataset.on === 'true');
      render();
      const flip = () => {
        el.dataset.on = el.dataset.on === 'true' ? 'false' : 'true';
        render();
        if (bridge && bridge.setAdBlock) {
          if (key === 'adblock') bridge.setAdBlock(el.dataset.on === 'true');
          if (key === 'hibernate' && bridge.setHibernation) bridge.setHibernation(el.dataset.on === 'true');
        }
      };
      el.addEventListener('click', flip);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    }
    wireSwitch(settingsAdblock, 'adblock');
    wireSwitch(settingsHibernate, 'hibernate');
    const resetBtn = $('reset-btn');
    if (resetBtn) resetBtn.addEventListener('click', async () => {
      if (bridge && bridge.resetWindowState) await bridge.resetWindowState();
      toast('Window state reset');
      showSettings(false);
    });

    /* renderer → main: idle interaction heartbeat + settings.*/
    let lastSeen = 0;
    function pingInteraction() {
      const now = performance.now();
      if (now - lastSeen < 400) return;
      lastSeen = now;
      if (bridge && bridge.interaction) bridge.interaction();
    }
    window.addEventListener('pointermove', pingInteraction, { passive: true });
    window.addEventListener('pointerdown', pingInteraction, { passive: true });
    window.addEventListener('keydown', pingInteraction, { passive: true });

    /* Esc in launcher → nothing; pill Enter handled; mobile-forever */
    function returnToLauncher() {
      setStage(1);
      if (bridge && bridge.newTab) bridge.newTab();
    }
    window.Vitro = window.Vitro || {};
    window.Vitro.returnToLauncher = returnToLauncher;
  }

  /* ============ mobile ============ */
  function initMobileShell() {
    // Native UI (pill, tab stack) handles shell. Keep Stage 1→2→3 minimal.
    const searchInput = $('search-input');
    if (searchInput) setTimeout(() => searchInput.focus(), 60);
    window.Vitro = window.Vitro || {};
    window.Vitro.returnToLauncher = () => setStage(1);
  }

  /* ---------------- bridge-driven events ---------------- */

  if (isDesktop && bridge) {
    bridge.onStage && bridge.onStage((p) => {
      if (!p) return;
      if (p.stage === 2) setStage(2);
      if (p.stage === 3) { setStage(3); refreshTabsSafe(); }
      if (p.stage === 1) setStage(1);
    });
    bridge.onTint && bridge.onTint((p) => {
      if (p && p.tint) document.documentElement.style.setProperty('--bezel-tint', p.tint);
    });
    bridge.onError && bridge.onError((p) => {
      setStage(1);
      toast((p && p.message) || 'Could not load page');
    });
  }
  function refreshTabsSafe() {
    // allow tab strip refresh once shell is visible; delay so views render
    setTimeout(() => { if (window.Vitro && bridge && bridge.getTabs) {
      bridge.getTabs().then(() => { /* already rendered on event */ }).catch(() => {});
    } }, 800);
  }
})();
