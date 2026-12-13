# Desktop import verification

Tested app code: `10d74f9`. [Electron run](https://github.com/Cooreo/Vitro/actions/runs/49055471614) · [Import dialog](screenshots/import-dialog.png) · [Import summary](screenshots/import-summary.png).

No real Helium or Opera GX profiles were found in the sandbox. All data was synthetic. The Linux smoke run used temporary browser profiles and the actual Settings controls. The Opera GX fixture reused Helium URLs, left history unchecked and deliberately omitted Web Data. Both browsers also had positive unit tests for all three categories. Windows/macOS paths were simulated in unit tests. No personal accounts, live database locks or packaged Windows import were tested.

## npm test — local

```text
> vitro@0.1.0 test
> node --test "shared/tests/*.test.js"

TAP version 13
# Subtest: resolves bang with tail
ok 1 - resolves bang with tail
  ---
  duration_ms: 1.106383
  type: 'test'
  ...
# Subtest: bare bang goes home
ok 2 - bare bang goes home
  ---
  duration_ms: 0.301693
  type: 'test'
  ...
# Subtest: bang without explicit bang marker resolves when first token is a known bang
ok 3 - bang without explicit bang marker resolves when first token is a known bang
  ---
  duration_ms: 0.120932
  type: 'test'
  ...
# Subtest: plain host input becomes https url
ok 4 - plain host input becomes https url
  ---
  duration_ms: 1.151904
  type: 'test'
  ...
# Subtest: scheme-prefixed input passes through
ok 5 - scheme-prefixed input passes through
  ---
  duration_ms: 0.219549
  type: 'test'
  ...
# Subtest: plain words go to DuckDuckGo search
ok 6 - plain words go to DuckDuckGo search
  ---
  duration_ms: 0.227793
  type: 'test'
  ...
# Subtest: custom bangs round-trip through an injected store
ok 7 - custom bangs round-trip through an injected store
  ---
  duration_ms: 0.795758
  type: 'test'
  ...
# Subtest: custom bang requires http(s) URL
ok 8 - custom bang requires http(s) URL
  ---
  duration_ms: 0.22857
  type: 'test'
  ...
# Subtest: blocklist matches default tracker domains and substrings
ok 9 - blocklist matches default tracker domains and substrings
  ---
  duration_ms: 0.445205
  type: 'test'
  ...
# Subtest: blocklist matches hostname suffix (not false-positive on lookalikes)
ok 10 - blocklist matches hostname suffix (not false-positive on lookalikes)
  ---
  duration_ms: 0.381865
  type: 'test'
  ...
# Subtest: parseInput splits bang tail correctly
ok 11 - parseInput splits bang tail correctly
  ---
  duration_ms: 0.225768
  type: 'test'
  ...
# Subtest: desktop accepts local, secure and internal addresses
ok 12 - desktop accepts local, secure and internal addresses
  ---
  duration_ms: 0.30675
  type: 'test'
  ...
# Subtest: desktop sends only explicit known bangs through the router
ok 13 - desktop sends only explicit known bangs through the router
  ---
  duration_ms: 0.337196
  type: 'test'
  ...
# Subtest: engine selection only changes text searches
ok 14 - engine selection only changes text searches
  ---
  duration_ms: 0.232692
  type: 'test'
  ...
1..14
# tests 14
# suites 0
# pass 14
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 62.153518
```

## node --test desktop/test/profile.test.js — local, after npm run sync-shared

```text
TAP version 13
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: tab profile round trip keeps selected order but refuses unsafe schemes
ok 1 - tab profile round trip keeps selected order but refuses unsafe schemes
  ---
  duration_ms: 2.550148
  type: 'test'
  ...
# Subtest: network rules block third-party ad scripts, not visited pages or lookalikes
ok 2 - network rules block third-party ad scripts, not visited pages or lookalikes
  ---
  duration_ms: 2.569957
  type: 'test'
  ...
# Subtest: preferences default to system and Google, persist valid choices and reject unknown ones
ok 3 - preferences default to system and Google, persist valid choices and reject unknown ones
  ---
  duration_ms: 1.302685
  type: 'test'
  ...
# [import] Helium bookmarks: read 3
# [import] Helium history: read 1
# [import] Helium engines: File not found
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] Chrome bookmarks: read 3
# [import] Chrome history: read 1
# [import] Chrome engines: File not found
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] Opera bookmarks: read 3
# [import] Opera history: read 1
# [import] Opera engines: File not found
# [import] bookmarks: wrote 1
# [import] history: wrote 1
# [import] engines: wrote 0
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] Firefox bookmarks: read 1
# [import] Firefox history: read 1
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] bookmarks: wrote 1
# [import] history: wrote 0
# Subtest: Chromium and Firefox imports use a read-only preview and deduplicate each collection
ok 4 - Chromium and Firefox imports use a read-only preview and deduplicate each collection
  ---
  duration_ms: 136.482543
  type: 'test'
  ...
# Subtest: Chromium microseconds convert to UTC Unix milliseconds without early rounding
ok 5 - Chromium microseconds convert to UTC Unix milliseconds without early rounding
  ---
  duration_ms: 0.388049
  type: 'test'
  ...
# Subtest: discover existing profiles only across both Windows roots, macOS and Linux
ok 6 - discover existing profiles only across both Windows roots, macOS and Linux
  ---
  duration_ms: 41.082436
  type: 'test'
  ...
# [import] Helium bookmarks: read 3
# [import] Helium history: read 1
# [import] Helium engines: read 3
# [import] bookmarks: wrote 1
# [import] history: wrote 1
# [import] engines: wrote 1
# Subtest: Helium retains folders, visit metadata and custom templates without modifying source
ok 7 - Helium retains folders, visit metadata and custom templates without modifying source
  ---
  duration_ms: 37.370108
  type: 'test'
  ...
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] Opera GX bookmarks: read 3
# [import] Opera GX history: read 1
# [import] Opera GX engines: read 3
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] bookmarks: wrote 1
# [import] history: wrote 1
# [import] engines: wrote 1
# Subtest: Opera GX retains folders, visit metadata and custom templates without modifying source
ok 8 - Opera GX retains folders, visit metadata and custom templates without modifying source
  ---
  duration_ms: 35.312121
  type: 'test'
  ...
# [import] Helium bookmarks: read 3
# [import] Helium history: Corrupt or unreadable file
# [import] Helium engines: File not found
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] Helium bookmarks: read 3
# [import] Helium history: Newer database schema
# [import] Helium engines: read 3
# (node:3546) ExperimentalWarning: SQLite is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# [import] bookmarks: wrote 2
# [import] history: wrote 0
# [import] engines: wrote 0
# Subtest: corrupt, missing and newer source files are isolated by category
ok 9 - corrupt, missing and newer source files are isolated by category
  ---
  duration_ms: 72.122584
  type: 'test'
  ...
1..9
# tests 9
# suites 0
# pass 9
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 418.122859
```

## npm run smoke — local, exit 127

```text
> vitro@0.1.0 smoke
> npm --prefix desktop run smoke


> vitro@0.2.0 smoke
> npm run sync-shared && xvfb-run -a -s "-screen 0 1920x1080x24" sh test/display.sh


> vitro@0.2.0 sync-shared
> node scripts/sync-shared.js

[vitro] synced shared assets -> assets/shared
sh: 1: xvfb-run: not found
```

## npm run smoke — Linux Electron runner, exit 0

```text
> vitro@0.1.0 smoke
> npm --prefix desktop run smoke


> vitro@0.2.0 smoke
> npm run sync-shared && xvfb-run -a -s "-screen 0 1920x1080x24" sh test/display.sh


> vitro@0.2.0 sync-shared
> node scripts/sync-shared.js

[vitro] synced shared assets -> assets/shared
Downloading Electron binary...
Unable to revert mtime: /usr/share/fonts
Unable to revert mtime: /usr/share/fonts/truetype
Unable to revert mtime: /usr/share/fonts/truetype/dejavu
Unable to revert mtime: /usr/share/fonts/truetype/lato
Unable to revert mtime: /usr/share/fonts/truetype/liberation
Unable to revert mtime: /usr/share/fonts/truetype/noto
Unable to revert mtime: /usr/share/fonts
Unable to revert mtime: /usr/share/fonts/truetype
Unable to revert mtime: /usr/share/fonts/truetype/dejavu
Unable to revert mtime: /usr/share/fonts/truetype/lato
Unable to revert mtime: /usr/share/fonts/truetype/liberation
Unable to revert mtime: /usr/share/fonts/truetype/noto
[2795:1213/021657.928784:ERROR:dbus/bus.cc:406] Failed to connect to the bus: Could not parse server address: Unknown address type (examples of valid types are "tcp" and on UNIX "unix")
[2795:1213/021657.979008:ERROR:dbus/object_proxy.cc:589] Failed to call method: org.freedesktop.DBus.NameHasOwner: object_path= /org/freedesktop/DBus: unknown error type:
[2795:1213/021657.981203:ERROR:dbus/bus.cc:406] Failed to connect to the bus: Could not parse server address: Unknown address type (examples of valid types are "tcp" and on UNIX "unix")
[2795:1213/021657.985287:ERROR:dbus/object_proxy.cc:589] Failed to call method: org.freedesktop.DBus.NameHasOwner: object_path= /org/freedesktop/DBus: unknown error type:
[import] Helium bookmarks: read 2
[import] Helium history: read 1
[import] bookmarks: wrote 1
[import] history: wrote 1
PASS onboarding, theme, search engine, consent and bookmark import
[2825:1213/021659.277519:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
[2825:1213/021659.277590:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
Launch through automated setup and first new tab capture: 2082 ms
PASS New Tab view 1280x748
PASS visible droplet with clearance at the bottom of its image box
Idle new tab: 10.007 s, 5 Electron processes, 6.30% of one CPU core (animation active)
PASS blob paused for 1 s while unfocused, then resumed
PASS blob paused for 1 s while minimized, then resumed
PASS 900px: 640x56 bar, 86px canvas side clearance, 69 unclipped samples over one cycle
PASS 1600px: 640x56 bar, 436px canvas side clearance, 69 unclipped samples over one cycle
[import] Helium bookmarks: read 3
[import] Helium history: read 1
[import] Helium engines: read 3
[import] bookmarks: wrote 2
[import] history: wrote 1
[import] engines: wrote 1
PASS detected Helium fixture, nested bookmarks, visit metadata, existing items and !sky: 2 imported · 1 skipped · 0 failed; 1 imported · 0 skipped · 0 failed; 1 imported · 2 skipped · 0 failed
[import] Opera GX bookmarks: read 3
[import] Opera GX engines: File not found
PASS Opera GX fixture: 3 duplicates skipped, history unchecked, missing Web Data reported; Helium shortcut retained
PASS opaque #13191f behind dark New Tab before CSS loads
[2825:1213/021726.915439:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
[2825:1213/021726.915575:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
[2825:1213/021726.915649:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
[2825:1213/021726.915686:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
[2825:1213/021726.915722:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
PASS menu, saved bookmark, motion switch and dark New Tab background
PASS default system, light/dark toolbar, new-tab theme and engine preference
PASS typing k, URL submission with Enter, HTTP page title
PASS toolbar mouse clicks: back, forward, reload and bubble or reduced motion
PASS page background, contrast and theme-color fallback after navigation
Find result: {
  requestId: 1,
  matches: 2,
  selectionArea: { x: 300, y: 219, width: 89, height: 21 },
  activeMatchOrdinal: 1,
  finalUpdate: true
}
Find field: night skies 1/2
[2825:1213/021728.463850:ERROR:gpu/command_buffer/service/shared_image/shared_image_manager.cc:395] SharedImageManager::ProduceMemory: Trying to Produce a Memory representation from a non-existent mailbox.
PASS Ctrl+F matches, menu zoom/reset, downloaded file and Ctrl+J
PASS new tab animation or reduced motion
PASS Ctrl+L, Escape, Ctrl+T, Ctrl+Tab, tab click, Ctrl+W, Ctrl+Shift+T
PASS canvas draws while active, stops when hidden and resumes on switch
PASS intercepted https://www.google.com/search?q=night%20skies
PASS redirected to local search fixture, 2 results
Electron smoke passed
```
