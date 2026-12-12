# Vitro screenshots

These are renders of the real UI documents (`desktop/ui/index.html`, `bar.html`,
`find.html`) produced by `desktop/test/render/preview.js` in headless Chromium.
The tab page area is a stand-in panel — the rail, droplets, command bar and find
bar are the actual markup and CSS.

They are **not** screenshots of the Electron app: the sandbox these were made in
could not launch Electron (no display server). Use `npm run smoke` in `desktop/`
on a machine with a display for that.

| File | What it shows |
| --- | --- |
| `01-shell.png` | The shell: droplet tabs in the rail, active tab fused to the page edge |
| `02-nav-split.png` | Back / forward / reload pearls split out of the nav blob on hover |
| `03-loading.png` | A loading tab wobbling, with its spinner droplet |
| `04-many-tabs.png` | Ten tabs: the strip fuses, scrolls and fades at the edge |
| `05-narrow.png` | 900px window — still the desktop layout, no phone breakpoint |
| `06-find.png` | Find-in-page overlay (its own small opaque view) |
| `07-bar-empty.png` | Ctrl+L command bar, empty |
| `08-bar-url.png` | Command bar with a URL typed and a completion hint |
| `09-bar-bang.png` | Command bar in bang mode |
| `10-newtab.png` | The `vitro://newtab` page |
| `11-rail-closeup.png` | Rail at 2x: goo fusion detail |

Regenerate with:

```bash
VITRO_CHROMIUM=/path/to/chromium node desktop/test/render/preview.js
```
