# Vitro

Vitro is an Electron desktop browser in development. This branch is at the new-tab design review. The [Electron smoke run](https://github.com/Cooreo/Vitro/actions/runs/49039913487) passed on Linux under Xvfb. Launch through first new-tab capture took 589 ms in that run. The active, idle new tab used 13.49% of one CPU core across five Electron processes over 10.008 seconds with GPU acceleration disabled. These are single-run CI measurements, not hardware benchmarks.

![Vitro new tab](docs/screenshots/newtab.png)

The window has a horizontal tab strip and a navigation toolbar above the page. The main process owns tab order, selection and closed URLs. Each page has its own `WebContentsView`; the menu uses a separate, bounded view.

`vitro://newtab` centers a search pill inside a small animated canvas. Reduced motion keeps the shape still. The toolbar and new tab use the same desktop routing function: web addresses default to HTTPS, explicit bangs such as `!gh electron` use the shared router, and other text goes to Google. The shared module retains the custom bang store.

## Development

Use Node.js 20 or newer, npm and a desktop environment with the system libraries required by Electron 33. From the repository root:

```sh
npm ci --prefix desktop
npm start
```

`npm start` synchronizes shared assets before launching Electron. Edit source in `desktop/src` and `shared`, not the generated `desktop/assets` directory.

## Verification

```sh
npm run check   # syntax and repository structure
npm test        # shared router, storage and desktop routing tests
npm run smoke   # Linux: needs Electron, Xvfb, xvfb-run, xauth, Openbox and xprop
npm --prefix desktop run test:frame  # Windows or macOS (screen access needed for traffic lights)
```

The smoke command starts Electron with a temporary profile, serves a local test page and intercepts the outgoing Google navigation before network access, redirecting it to a local search fixture. It checks page bounds and title, keyboard and pointer input, tab switching and canvas activity. It reports elapsed time from spawning Electron through the first visible new-tab capture, excluding Xvfb startup.

### Screenshots from the running app

All images below come from the same Linux smoke run.

- [Logo](docs/screenshots/logo.png) — direct page capture of the full droplet and Vitro wordmark.
- [New tab](docs/screenshots/newtab.png) — toolbar and initial new tab with the search field and canvas.
- [Search](docs/screenshots/search.png) — `!gh electron` typed in the second tab, before submission.
- [Tabs](docs/screenshots/tabs.png) — two tabs with the local HTTP page selected.
- [Search results](docs/screenshots/results.png) — two matches for “night skies” from the local fixture, not a live Google page.
- [Narrow window](docs/screenshots/narrow.png) — 900px wide, with 86px between each canvas edge and the window.
- [Wide window](docs/screenshots/wide.png) — 1600px wide, with 436px of clearance per side.

Each full-window PNG joins the chrome and page `webContents.capturePage()` bitmaps at their actual view boundary. A screenshot alone does not indicate a passing smoke run.
