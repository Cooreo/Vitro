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

New desktop profiles open `vitro://welcome` for theme, search engine, and optional link import. Choose **Skip setup** to start browsing. Existing sessions open normally. To revisit the wizard, use **Menu → Settings → Revisit setup and import links**. The bubble icon at the right of the toolbar opens the [menu](docs/screenshots/menu.png). Refresh gives a short pop on the icon itself. Tab and refresh animations respect reduced motion.

### Import from another browser

Open **Settings → Import from another browser**. Vitro checks for Helium first and Opera GX second. Only browsers with a detected profile appear. Select the browser, check the profile path, choose the data types and press **Start**. Close the source browser first if possible. Vitro never closes it for you. Temporary copies of active databases can be locked, stale or incomplete, including recent writes still in a journal.

- Windows: checks `%LOCALAPPDATA%` and `%APPDATA%` for Helium (`Default` and `Profile N`, including under `User Data`) and `Opera Software\Opera GX Stable` (direct, `Default`, numbered and side profiles).
- macOS: checks `~/Library/Application Support/`. Linux: checks `$XDG_CONFIG_HOME` and `~/.config/`. A profile must contain a regular `Bookmarks` file. These are search locations, not proof of an install.
- **Bookmarks** retain their folder paths under **Imported from Helium** or **Imported from Opera GX**. **History** keeps visit counts and UTC timestamps displayed in local time. Use **Menu → Imported links** to browse, search or clear these lists. Duplicate web addresses within each collection and links containing embedded credentials are skipped.
- **Search engines** become explicit `!keyword search terms` shortcuts in the address bar and New Tab search. Supported templates are HTTP(S) GET URLs with `{searchTerms}` or `%s` outside the origin. Existing shortcuts, preinstalled engines and unsupported templates are skipped. Your default search engine doesn't change. Clearing links does not remove shortcuts.
- Source files are read only. Vitro reads `Bookmarks` JSON and opens temporary copies of `History` and `Web Data`, then closes and removes those copies. An unreadable or incompatible file does not block the other selections. Vitro saves new records in its local `imported.json` alongside existing entries. Import diagnostics report categories, counts and errors, not URLs or titles.

**Not imported: saved passwords and cookies. Use your browser's export feature to get a CSV.** See [Chromium-based Chrome password export instructions](https://support.google.com/chrome/answer/95606?hl=en&co=GENIE.Platform%3DDesktop). A password CSV is unencrypted and does not transfer cookies or sign-in sessions. Vitro does not import it. Sign in on each site again.

[Import dialog](docs/screenshots/import-dialog.png) · [Summary](docs/screenshots/import-summary.png) — captured with synthetic Helium data.

The separate **Revisit setup and import links** wizard still supports manual profile selection for Chrome, Helium, Opera and Firefox. It previews up to 5,000 entries per link category; use the Settings import above for search engines.

Open **Menu → Settings** or enter `vitro://settings` to choose System (default), Light, or Dark and pick Google, DuckDuckGo, or Wikipedia. [Settings](docs/screenshots/settings.png) also lets you toggle page colors, interface animations, New Tab droplet motion and startup tab restoration separately. These choices are saved in the desktop profile. The tab strip and toolbar use an opaque page background when available, then a matching theme-color meta tag, then the selected theme. Menus and internal pages use the selected theme.

Find text with Ctrl/Cmd+F, view downloads with Ctrl/Cmd+J, and zoom with Ctrl/Cmd plus +, − or 0. Completed downloads can be shown in their folder. With startup restoration enabled (the default), tab URLs and selection are saved locally to `tabs.json` in the Electron user data directory. Turning restoration off removes the saved list without closing current tabs. Restoring tabs brings back addresses, not form data or full navigation histories. Ghostery’s network filter engine applies the bundled third-party domain rules locally; this is not a complete EasyList subscription.

### Windows updates

Packaged Windows x64 builds check for a newer stable release when focused, at most daily after a successful check. Use **Settings → Updates → Check for updates** to check immediately. Both platforms examine up to 100 recent GitHub releases of `Cooreo/Vitro`, skip drafts and prereleases, and select the highest newer version with the right asset. These requests do not include browsing URLs. CI preview artifacts are not published updates.

The Windows updater asks before downloading `Vitro-Setup-X.Y.Z-x64.exe` or `Vitro-Portable-X.Y.Z-x64.exe` to a new folder in Downloads. It requires the GitHub asset size and SHA-256 digest to match. This checks integrity, not publisher identity. Installers are unsigned: review the prompt before choosing to launch setup and quit. Portable downloads open in Explorer instead; close Vitro and run the new file yourself. The portable executable is not overwritten.

## Android

The native header and new tab share the same search engine. **Menu → Search engine** switches between DuckDuckGo (default), Google, and Wikipedia. Web pages use the default Android WebView user agent. Reload and Stop are in the overflow menu.

[Android header](docs/screenshots/android-header.png) · [Overflow menu](docs/screenshots/android-overflow.png) — captured on an Android 15 emulator.

The app checks automatically on foreground entry, at most daily after a successful check. **Menu → About Vitro** shows the installed version, last successful check and **Check now**. A newer desktop-only release does not mask earlier Android updates. The app asks before downloading, checks the file size and GitHub digest when supplied, then validates package name, version code, version name and signer. Android requires user approval; there is no silent installer.

The preview upgrade test installs a lower-version build, changes the search engine, and upgrades in place with the same signing key. The baseline artifact is for CI only. For manual testing use **Vitro-Android**. An APK from a different preview run may have a different key. Do not uninstall a previous build unless you can afford to lose its data.

**Maintainer setup before distributing updatable builds:**

1. Generate and securely back up a persistent Android signing keystore outside the repository. The test workflow defaults to an ephemeral key, which is only suitable for trying the app. Moving from that key to the permanent one requires uninstalling the preview first, which removes its local data.
2. For local Gradle signing set `VITRO_KEYSTORE` to its absolute path and configure `VITRO_KEYSTORE_PASSWORD`, `VITRO_KEY_ALIAS` and `VITRO_KEY_ALIAS_PASSWORD`. For trusted CI, configure repository Actions secrets with those password/alias names and `VITRO_KEYSTORE_BASE64` for the keystore contents. Do not commit these values. Use the same key for every version.
3. Increase both `versionCode` and `versionName` in `android/app/build.gradle`. Build with JDK 17, Android SDK 35 and Gradle 8.10.2 (`cd android && gradle assembleRelease`). When approved for distribution, attach `Vitro-android.apk` to a stable GitHub release tagged `vX.Y.Z` matching the APK version. The release workflow does not currently attach Android builds automatically. The preview workflow never publishes a release.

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

The smoke command starts Electron with a temporary profile, serves a local test page and intercepts the outgoing Google navigation before network access, redirecting it to a local search fixture. It checks page bounds and title, keyboard and pointer input, tab switching and canvas activity. It reports time from spawning Electron through automated setup and the first new-tab capture, excluding Xvfb startup. This includes setup interaction and is not a standalone launch benchmark.

### Screenshots from the running app

The desktop images below come from Linux Electron smoke runs.

- [Welcome](docs/screenshots/welcome.png) — first-run appearance picker.
- [Import](docs/screenshots/import.png) — bookmark and history preview using a synthetic Helium profile.

- [Logo](docs/screenshots/logo.png) — direct page capture of the full droplet and Vitro wordmark.
- [New tab](docs/screenshots/newtab.png) — toolbar and initial new tab with the search field and canvas.
- [Search](docs/screenshots/search.png) — `!gh electron` typed in the second tab, before submission.
- [Tabs](docs/screenshots/tabs.png) — two tabs with the local HTTP page selected.
- [Search results](docs/screenshots/results.png) — two matches for “night skies” from the local fixture, not a live Google page.
- [Narrow window](docs/screenshots/narrow.png) — 900px wide, with 86px between each canvas edge and the window.
- [Wide window](docs/screenshots/wide.png) — 1600px wide, with 436px of clearance per side.

Each full-window PNG joins the chrome and page `webContents.capturePage()` bitmaps at their actual view boundary. A screenshot alone does not indicate a passing smoke run.
