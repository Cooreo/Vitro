# Vitro

Vitro is an Electron desktop browser in development. This branch is at the new-tab design review. The [Electron smoke run](https://github.com/Cooreo/Vitro/actions/runs/49038791459) passed on Linux under Xvfb. Launch through first new-tab capture took 602 ms in that run.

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
npm run smoke   # Linux: needs Electron, Xvfb, xvfb-run and xauth
```

The smoke command starts Electron with a temporary profile, serves a local test page and intercepts the outgoing Google navigation before network access. It checks page bounds and title, keyboard and pointer input, tab switching and canvas activity. It reports elapsed time from spawning Electron through the first visible new-tab capture, excluding Xvfb startup.

### Screenshots from the running app

- [New tab](docs/screenshots/newtab.png) — toolbar and initial new tab with the search field and canvas.
- [Search](docs/screenshots/search.png) — `!gh electron` typed in the second tab, before submission.
- [Tabs](docs/screenshots/tabs.png) — two tabs with the local HTTP page selected.

Each PNG joins the chrome and page `webContents.capturePage()` bitmaps at their actual view boundary. A screenshot alone does not indicate a passing smoke run.
