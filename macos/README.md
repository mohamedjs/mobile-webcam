# The macOS camera

`WebcamoExtension` is a CoreMediaIO camera extension (macOS 13+); `activator` lets the Electron app switch it on. Design: `docs/design/106-frame-feed.md`. Signing steps: `docs/design/MACOS-BUILD-CHECKLIST.md`.

- `./build.sh` builds both into `out/`, universal, without an Xcode project. `desktop/scripts/after-pack.js` puts them into the app.
- `node macos/test/camera-e2e.mjs` runs the extension's code against the desktop's frame feed.
