# Vitro ◈

> An ultra-fast, zero-bloat web browser shell — Liquid Glass chrome, Helium-grade
> speed, one `vitro://` identity across desktop (Windows / macOS / Linux) and
> Android 10+ (API 29+).

Vitro strips away clunky browser chrome in favor of living, kinetic glass. You
open the shell to a centered Liquid Glass launcher card over your wallpaper;
type a query and the card collapses into a breathing organic droplet that warps
its contours while the page pre-warms behind it; once it loads, the blob unfurls
into a frameless, translucent window tinted to the active page.

```
shared/     → Liquid Glass design system, bang router, network shield, web UI
desktop/    → Electron shell (Windows · macOS · Linux)
android/    → Native Android shell (API 29+)
.github/    → Validate · Auto-merge · Build & Release CI/CD
```

---

## Quick start

### Desktop (Electron)

```bash
cd desktop
npm install
npm start          # dev launch
npm run dist       # package installers (NSIS + portable · DMG · AppImage + deb)
```

The app is frameless and transparent by design: the glass launcher lives in one
transparent BrowserWindow while the page renders in a sibling window hosting a
pre-warmed `WebContentsView`. The browser auto-saves its window bounds to
`window-state.json` in the user data directory and restores them on launch.

### Android (API 29+)

```bash
cd android
gradle assembleRelease          # → app/build/outputs/apk/release/Vitro-android.apk
```

Requires Gradle 8.x and Android SDK with API 35. On CI this is built by
`.github/workflows/build-release.yml`.

The mobile shell is a minimal Kotlin + Android WebView wrapper sharing the
`shared/` web assets: translucent wallpaper-peek theme
(`windowIsTranslucent` / `FLAG_SHOW_WALLPAPER`), edge-to-edge content via
`enableEdgeToEdge()` (API 35) with a legacy fallback, a single-WebView 3-stage
launch (glass card → morphing droplet → edge-to-edge page), and a bottom-anchored
floating Liquid Glass pill with left/right tab swipes and swipe-up tab stack.

### Desktop global shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + L` or `K` | Toggle floating command pill |
| `Enter` | Submit search / URL / bang |
| `Esc` | Close pill → back to glass launcher |

### Bangs & `vitro://` routes

Built-ins — `!yt` · `!gh` · `!w` · `!r` · `!ddg` · `!hn` · `!x` (+ bare-host inference and DuckDuckGo fallback) —
resolve locally in 0 ms. The launcher card holds a custom-bang row to add your
own pipelines (`!bang https://site.com/page?q=`). `vitro://settings`, `vitro://bangs` and
`vitro://newtab` are the shell routes.

### Network shield

`shared/js/vitro-core.js` holds Vitro's curated blocklist of ad/tracker domains,
applied **at the network layer** before bytes download —
`session.webRequest.onBeforeRequest` on desktop, `WebViewClient.shouldInterceptRequest`
on Android.

---

## Design system

Full Liquid Glass stack: multi-layer glass fills, 1px specular edges, inner
refractive shadows, chromatic dispersion glows, film-grain depth, organic
`border-radius` morph keyframes with a `cubic-bezier(0.16, 1, 0.3, 1)` spring,
ambient clock, quick-launch orbs, and an adaptive bezel that samples the active
page's average color and tints the frame.

## Repository layout

```
shared/
  assets/          vitro-droplet.svg (chromatic glass emblem)
  css/             liquid-glass.css — full design system
  js/              vitro-core.js (bangs + blocklist, UMD) · newtab.js
  web/             newtab.html — shell renderer (desktop & mobile)
  tests/           node --test unit tests
desktop/
  src/             main.js (3-stage orchestration) · preload.js
  scripts/         sync-shared.js (copies shared/ into assets/)
  build/           electron-builder config (inline in package.json)
android/
  app/             Kotlin + WebView shell · Gradle build · resources
.github/workflows/
  validate.yml     Static validation + shared-core tests on every push/PR
  auto-merge.yml   Merges `feature/**` and `release/**` PRs when approved & green
  build-release.yml  Builds desktop installers + Android APK; publishes GitHub Release
```

## CI & releases

Every `main` push or `v*` tag runs **Build & Release**:

1. `desktop` matrix — ubuntu / windows / macOS build NSIS + portable `.exe`,
   `.dmg` and `.AppImage` + `.deb` via electron-builder.
2. `android` — Gradle `assembleRelease` → `Vitro-android.apk`.
3. `release` — publishes (or updates) a `vX.Y.Z` GitHub Release with **all
   desktop installers and the APK attached as downloadable assets**.

The release tag tracks the `version` field in `desktop/package.json`. Bump it and
push to `main` (or push a `v*` tag) for a fresh release.

## Notes

- Desktop shell auto-quits on window close (`app.quit`).
- The idle Tab Hibernation setting mutes/destroys idle views after 90 s
  (reloads on next interaction).
- Desktop package builds require network access to fetch Electron and
  electron-builder; the sandbox-agnostic checks (`npm run check`, `npm test`)
  run without network.
- Android release signing via CI: set `VITRO_KEYSTORE`, `VITRO_KEYSTORE_PASSWORD`,
  `VITRO_KEY_ALIAS`, `VITRO_KEY_ALIAS_PASSWORD` GitHub secrets for a signed
  release — otherwise the build falls back to the debug keystore (artifact is
  still produced for CI verification).
