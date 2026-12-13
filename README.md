# Vitro

Vitro is a preview browser for Windows (Electron) and Android 10+ (system WebView). Test builds are not production releases. Avoid sensitive browsing on preview builds.

[Remaining work and onboarding plans](docs/roadmap.md)

## Try a build

Open a successful [Test builds run](https://github.com/Cooreo/Vitro/actions/workflows/preview.yml) while signed into GitHub. Download a ZIP under **Artifacts**, then extract it. Builds expire after 30 days.

- **Vitro-Portable-x64**: open the Windows executable without installing. Portable here refers to the executable, not a separate browsing profile.
- **Vitro-Windows-x64**: run the branded NSIS setup wizard to install. Windows builds are not Authenticode-signed.
- **Vitro-Android**: open `Vitro-android.apk` on an Android 10+ phone. The system may ask for permission to install from that source. A temporary preview certificate cannot replace an app signed with another key.

## Desktop

![Vitro new tab](docs/screenshots/newtab.png)

The window has a horizontal tab strip and a navigation toolbar above the page. The main process owns tab order, selection and closed URLs. Each page has its own `WebContentsView`; the menu uses a separate, bounded view.

`vitro://newtab` centers a search pill inside a small animated canvas. Reduced motion keeps the shape still. The toolbar and new tab use the same desktop routing function: web addresses default to HTTPS, explicit bangs such as `!gh electron` use the shared router, and other text goes to your selected search engine (Google by default). The shared module retains the custom bang store.

Open **Menu → Settings** or enter `vitro://settings` to choose System (default), Light, or Dark and pick Google, DuckDuckGo, or Wikipedia. Both choices are saved in the desktop profile. The tab strip and toolbar use an opaque page background when available, then a matching theme-color meta tag, then the selected theme. Menus and internal pages use the selected theme.

Find text with Ctrl/Cmd+F, view downloads with Ctrl/Cmd+J, and zoom with Ctrl/Cmd plus +, − or 0. Completed downloads can be shown in their folder. Tab URLs and selection are saved locally to `tabs.json` in the Electron user data directory. This restores addresses, not form data or full navigation histories. Ghostery’s network filter engine applies the bundled third-party domain rules locally; this is not a complete EasyList subscription.

## Android

The native header and new tab share the same search engine. **Menu → Search engine** switches between DuckDuckGo (default), Google, and Wikipedia. Web pages use the default Android WebView user agent. Reload and Stop are in the overflow menu.

[Android header](docs/screenshots/android-header.png) · [Overflow menu](docs/screenshots/android-overflow.png) — captured on an Android 15 emulator.

There is no manual update button in the preview. The app checks GitHub’s latest stable release on foreground entry, at most once per day after a successful check. The check contacts GitHub without tab URLs. If a newer Android build exists, users can download it from the prompt. The updater checks the package, version and signing certificate before invoking the Android installer. Android requires user approval; there is no silent installer.

**Maintainer setup before distributing updatable builds:**

1. Generate and securely back up a persistent Android signing keystore outside the repository. The test workflow defaults to an ephemeral key, which is only suitable for trying the app. Moving from that key to the permanent one requires uninstalling the preview first, which removes its local data.
2. For local Gradle signing set `VITRO_KEYSTORE` to its absolute path and configure `VITRO_KEYSTORE_PASSWORD`, `VITRO_KEY_ALIAS` and `VITRO_KEY_ALIAS_PASSWORD`. For trusted CI, configure repository Actions secrets with those password/alias names and `VITRO_KEYSTORE_BASE64` for the keystore contents. Do not commit these values. Use the same key for every version.
3. Increase both `versionCode` and `versionName` in `android/app/build.gradle`. Build with JDK 17, Android SDK 35 and Gradle 8.10.2 (`cd android && gradle assembleRelease`). When approved for distribution, attach `Vitro-android.apk` to a stable GitHub release tagged `vX.Y.Z` matching the APK version. Only the **latest** stable release is checked. The preview workflow never publishes a release.

## Development

Use Node.js 22.12 or newer, npm and a desktop environment with the system libraries required by Electron 43. From the repository root:

```sh
npm ci --prefix desktop
npm start
```

`npm start` synchronizes shared assets before launching Electron. Edit source in `desktop/src` and `shared`, not the generated `desktop/assets` directory.

## Verification

```sh
npm run check   # syntax and repository structure
npm test        # shared router, storage and desktop routing tests
npm run sync-shared && node --test desktop/test/profile.test.js
npm run smoke   # Linux: needs Electron, Xvfb, xvfb-run, xauth, Openbox and xprop
npm --prefix desktop run test:frame  # Windows or macOS (screen access needed for traffic lights)
```

The smoke command starts Electron with a temporary profile, serves a local test page and intercepts the outgoing Google navigation before network access, redirecting it to a local search fixture. It checks page bounds and title, keyboard and pointer input, tab switching and canvas activity. It reports elapsed time from spawning Electron through the first visible new-tab capture, excluding Xvfb startup.

### Screenshots from the running app

The desktop images below come from a Linux smoke run.

- [Logo](docs/screenshots/logo.png) — direct page capture of the full droplet and Vitro wordmark.
- [New tab](docs/screenshots/newtab.png) — toolbar and initial new tab with the search field and canvas.
- [Search](docs/screenshots/search.png) — `!gh electron` typed in the second tab, before submission.
- [Tabs](docs/screenshots/tabs.png) — two tabs with the local HTTP page selected.
- [Search results](docs/screenshots/results.png) — two matches for “night skies” from the local fixture, not a live Google page.
- [Narrow window](docs/screenshots/narrow.png) — 900px wide, with 86px between each canvas edge and the window.
- [Wide window](docs/screenshots/wide.png) — 1600px wide, with 436px of clearance per side.

Each full-window PNG joins the chrome and page `webContents.capturePage()` bitmaps at their actual view boundary. A screenshot alone does not indicate a passing smoke run.
