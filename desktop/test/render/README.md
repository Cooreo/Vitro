# Render harness (development only)

`preview.js` opens the **real** UI documents (`ui/index.html`, `ui/bar.html`) in a
headless Chromium, injects `mock-bridge.js` (a stand-in that speaks the same
message contract as the preload bridges), drives them with real mouse/keyboard
events over CDP, and writes screenshots to `out/`.

It exists so the interface can be looked at without a desktop session. It is
**not** a substitute for the Electron smoke test (`npm run smoke` in
`desktop/`), which is what proves the real app works.

```bash
# needs a Chromium/Chrome binary
VITRO_CHROMIUM=/path/to/chromium node desktop/test/render/preview.js
```

Screenshots land in `desktop/test/render/out/` (git-ignored).
