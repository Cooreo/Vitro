# Vitro — Desktop Installer (v0.1.0)

The built Windows installer, macOS image and Linux archive are attached as
assets on the GitHub Release for v0.1.0:

  Release page:  https://github.com/Cooreo/Vitro/releases/tag/v0.1.0

| Asset                          | Platform                 |
|--------------------------------|--------------------------|
| Vitro-0.1.0-x64.exe            | Windows 10/11 (x64) — primary installer |
| Vitro-0.1.0-arm64.dmg          | macOS (Apple Silicon)    |
| Vitro-0.1.0-x64.tar.gz         | Linux (x64) — extract + run (no .deb yet) |

## How to test the Windows build
1. Open the release page and download **Vitro-0.1.0-x64.exe**.
2. Run it — the installer guides you through the install (Desktop shortcut, Start menu).
3. Launch **Vitro**. It should open the Liquid Glass new-tab (`shared/web/newtab.html`)
   with `vitro://` in the address bar. Type a URL (e.g. `github.com`) or a `!bang`
   (e.g. `!yt lofi`) and press Enter to load it.

## What is NOT in this release yet
- Vitro-android.apk — the Android APK build is still failing in CI
  (`gradle assembleRelease` — logs unavailable in the current environment).
  It will be added to the same release once the APK builds green.

Install/test notes: Windows .exe is x64 only; macOS .dmg is Apple Silicon;
Linux tar.gz needs Electron's runtime deps (GTK, X11) present.
