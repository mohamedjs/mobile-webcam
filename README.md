# mobile_webcam (Webcamo)

Turn an iPhone or Android phone into a 1080p/4K USB webcam on Linux, macOS, and Windows (camera-only), with live resolution control, portrait blur, and lens selection.
Output is consumable by OBS, Google Meet, Zoom, FaceTime, and any other camera application.

- **Desktop app** — Cross-platform Electron app (`desktop/`) bundling the Node.js daemon (`server/`), ffmpeg, and adb (zero end-user prerequisites on macOS and Windows), plus native virtual cameras: `v4l2loopback` (Linux), Media Foundation `WebcamoVCam` (Windows), and CoreMediaIO `WebcamoExtension` (macOS 13+).
- **Mobile app** — Expo / React Native (`mobile/`) with custom native modules for iOS (Swift) and Android (Kotlin).
- **Transport** — USB cable via `usbmuxd` (iOS) or `adb` (Android). No Wi-Fi, no cloud, no subscription.

## Status

Cross-platform desktop and mobile apps are implemented and verified in CI (`.github/workflows/ci.yml`):

| Part | State |
|---|---|
| `packages/shared`, `packages/licensing`, `server` | Built and tested in CI |
| `desktop` (Electron app) | Packaged in CI for Linux (`.deb`/AppImage), Windows (NSIS + `WebcamoVCam.dll`), and macOS (universal DMG) |
| `macos` (CoreMediaIO camera extension + activator) | Compiled universal (`arm64` + `x86_64`) and verified against the desktop frame feed in CI; activation in other macOS apps requires Developer ID signing on a Mac |
| `mobile` (Android + iOS native modules) | Android APK built and tested on an emulator in CI; iOS Simulator build runs in CI |

`docs/` remains the specification; the code follows it.

## Build and run

### On a Mac

Clone the repo and run one script to check/install build prerequisites (Xcode Command Line Tools, Homebrew `node@22` and `nasm`), compile the server, universal CoreMediaIO camera extension, bundled `ffmpeg`/`adb`, and package the Electron `.dmg`:

```bash
./scripts/setup-mac.sh
```

- **Default (no `APPLE_*` env vars):** builds an unsigned local DMG in `desktop/release/` for testing. The camera extension will **not** activate in FaceTime/Zoom/Meet/OBS without a Developer ID signature.
- **Signed + notarized release:** follow [docs/design/MACOS-BUILD-CHECKLIST.md](docs/design/MACOS-BUILD-CHECKLIST.md), export the `APPLE_*` environment variables, and run `./scripts/setup-mac.sh` (which delegates to `desktop/scripts/mac-sign-and-notarize.sh`).

### Desktop (Linux)

```bash
npm install
npm run build
npm run setup:linux     # one-time: v4l2loopback virtual camera (asks before each sudo)
npm run doctor          # verify the host
cd server && npm start  # control UI at http://127.0.0.1:47800
```

### Mobile (needs macOS or EAS)

Expo Go **cannot** run this app — it opens a listening socket and drives
`AVCaptureSession` from custom Swift. A development build is mandatory.

```bash
cd mobile
npx expo prebuild --clean
eas build --profile development --platform ios   # or: npx expo run:ios on a Mac
npx expo start --dev-client
```

The Swift compiles for the first time during that step, so expect to fix
compiler diagnostics on the first pass — it has only been checked statically.

## Read the docs in order

| Doc | Purpose |
|---|---|
| [00-overview.md](docs/00-overview.md) | Problem, goals, hard constraints, glossary |
| [01-architecture.md](docs/01-architecture.md) | The USB invariant, components, protocol, sequences |
| [02-tech-stack.md](docs/02-tech-stack.md) | Every dependency, version policy, prerequisites |
| [03-mobile-structure.md](docs/03-mobile-structure.md) | Expo app file tree, feature modules |
| [04-server-structure.md](docs/04-server-structure.md) | Node modular monolith, module boundaries |
| [05-features.md](docs/05-features.md) | Feature specs with acceptance criteria |
| [06-linux-integration.md](docs/06-linux-integration.md) | v4l2loopback, OBS, Meet |
| [07-roadmap.md](docs/07-roadmap.md) | Phased delivery plan |
| [08-running.md](docs/08-running.md) | **How to run it, and how to set up the iPhone app** |
| [09-native-module.md](docs/09-native-module.md) | How the Swift module compiles and reaches JavaScript |
| [10-production-handoff.md](docs/10-production-handoff.md) | **Production handoff spec: Expo 58, Android native module, macOS/Linux/Windows desktop app & landing page (Lura reference)** |

**Implementers: read `00` and `01` before writing a single line.** `01` contains a
directional constraint that, if violated, produces an architecture that cannot
work over a cable.
