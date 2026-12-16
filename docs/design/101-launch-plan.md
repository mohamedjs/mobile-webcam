# 101 — Webcamo Launch-Readiness Plan

> Living engineering plan & status tracker for `desktop/`, `server/`, `packages/shared/`, `packages/licensing/`, `license-server/`, `macos/`, `windows/WebcamoVCam/`, `mobile/`, `site/`, and `.github/workflows/`.
>
> Status tags used below: **`done`** · **`needs Mac`** · **`needs Windows`** · **`needs Mohamed's accounts`** · **`partial / follow-up`**.

---

## 1. Executive Decisions (Recorded)

| Area | Decision | Rationale |
|---|---|---|
| **Desktop Shell** | **Keep Electron (`desktop/`) for macOS, Windows, and Linux**; embed native Swift CMIO extension (`macos/WebcamoExtension`) inside `Webcamo.app`. | No blocker to embedding `.systemextension` inside Electron `.app`; preserves one dashboard codebase across all three OSes. |
| **Packaging Convergence** | **Standardize on `desktop/` (Electron) in `.github/workflows/release.yml`**; Linux `.deb` embeds `v4l2loopback-dkms` + conffiles + `postinst`, macOS `.dmg` embeds `.systemextension`, Windows NSIS embeds `WebcamoVCam.dll`. | Eliminates separate Node-wrapper installers and guarantees a single zero-extra-install path. |
| **macOS Distribution** | **Direct signed & notarized DMG (outside Mac App Store)** with Developer ID Application + `com.apple.developer.system-extension.install`. | Avoids MAS sandbox conflicts with USB/ffmpeg tools, keeps ~95% of $30 lifetime price, allows one cross-OS license key. |
| **Windows Virtual Camera** | **Embedded C++20 Media Foundation Virtual Camera (`WebcamoVCam.dll`, `MFCreateVirtualCamera`)** registered for the whole computer by the installer (Windows 11 only; see 106-frame-feed.md). | Native on Windows 11 & Windows 10 22H2+, requires no kernel driver signing or admin UAC prompt, zero OBS/UnityCapture needed. |
| **Audio / Virtual Mic** | **Removed completely — Webcamo is camera-only.** | Removes mic permissions (`RECORD_AUDIO`, `NSMicrophoneUsageDescription`), PipeWire/CoreAudio/WHQL scope, and A/V drift complexity. |
| **Trial & Offline Licensing** | **7-day full Pro trial on first launch** (HMAC-SHA256 tamper-checked + clock rollback detection + best-effort server trial registration) + **offline Ed25519 signed tokens** (`packages/licensing/`) with 3-device activation limit and self-serve deactivation. | Lets users evaluate every Pro feature risk-free; after 7 days falls back to Free (720p30, zero watermark) with 10-second Pro preview hook; licensed users work offline forever. |
| **License Server Stack** | **Plain Node.js 22 + TypeScript HTTP service (`license-server/`, zero runtime dependencies, `Dockerfile`)** calling Creem.io behind a `LicenseProvider` interface (`CreemProvider` + `MockProvider` for dev/tests, easily swappable to Polar.sh). | Uses native Node 22 `node:crypto` (Ed25519) and `fetch` with zero framework bloat, trivial to deploy anywhere (Fly.io, Railway, Render, VPS, or Docker). |
| **Payments & Mobile Compliance** | **Website checkout only (`Creem.io` via `PRO_CHECKOUT_URL` / `BUY_PRO_URL` constants); zero purchase UI or external links in `mobile/`.** | 100% compliant with Apple App Store Guideline 3.1.1 and Google Play Billing policies; desktop opens browser checkout and accepts emailed license key. |
| **Pro Processing Pipeline** | **Desktop-side LUTs, color grading, studio lighting, and crop** gated in `server/src/modules/pipeline/`. | Keeps iOS & Android capture lean and thermally cool while enforcing Free/Pro caps server-side (not just UI). |

---

## 2. Launch Build Status — Every Item

### Phase A — Remove Audio Everywhere (`done`)
- [x] `done` — Deleted `mobile/src/features/audio/`, `mobile/app/settings/audio.tsx`, `server/src/modules/audio-device/`.
- [x] `done` — Removed all audio/mic capture, permissions (`RECORD_AUDIO`, `NSMicrophoneUsageDescription`), audio fMP4 tracks (preserving commit `0a9ea52` Android MP4 box overflow fix), PipeWire virtual-mic scripts, dashboard Audio tab, site/README audio claims.
- [x] `done` — Verified zero source matches (`grep -riE 'microphone|virtual.?mic|RECORD_AUDIO|NSMicrophone|AVAudio|AudioRecord'`), server/shared tests pass, mobile `tsc` passes, Android `:app:assembleRelease` compiles cleanly.
- [ ] `needs Mac` — Compile iOS Swift native module (`mobile/ios/`) in Xcode (no macOS/Xcode toolchain on this Linux host).

### Phase B — Licensing, 7-Day Trial & Pro Gating (`done` in code; deploy/keys `needs Mohamed's accounts`)
- [x] `done` — `packages/licensing/`: offline Ed25519 token signing/verification (`token.ts`), stable machine fingerprint (`machine.ts`), 7-day HMAC-SHA256 tamper-checked trial with clock rollback detection (`trial.ts`), Free/Pro gating helpers (`gating.ts`), 10/10 unit tests passing.
- [x] `done` — `license-server/`: Node 22 + TypeScript service (`POST /activate`, `/deactivate`, `/validate`, `/trial/register`, `/webhooks/creem`, `GET /health`), `LicenseProvider` interface with `CreemProvider` & `MockProvider`, `TrialStore`, `Dockerfile`, `.env.example` (zero real keys in repo), 5/5 tests passing.
- [x] `done` — `server/src/modules/licensing/` + `server/src/modules/pipeline/` + `api.routes.ts`: server-enforced Free 720p30 cap + Pro control blocking (`402 pro_required`), 10-second Pro preview lease, WebSocket license state events, desktop look & named presets persistence, 28/28 server tests passing.
- [x] `done` — Desktop glass UI (`server/src/modules/api/static/index.html`): quiet trial chip (`Pro trial · N days left`), one-time `"Your Pro trial ended"` sheet, `"Enter license key"` sheet with activation/error states, `"Manage devices / Deactivate"`, `"Buy Pro"` opening `BUY_PRO_URL`. Verified in real Electron (`WEBCAMO_SELFTEST=1` PASS) with screenshots `05-trial-state.png`, `06-trial-ended.png`, `07-license-entry.png`.
- [x] `done` — Site (`site/index.html`, `site/terms.html`, `site/privacy.html`, `site/refund.html`, `site/build.sh`): `#pricing` section with `PRO_CHECKOUT_URL` constant + Terms, Privacy, and 14-day Refund legal pages.
- [ ] `needs Mohamed's accounts` — Create Creem.io $30 product + API key + webhook secret; generate prod Ed25519 keypair; deploy `license-server/` on production domain; set `PRO_CHECKOUT_URL`, `BUY_PRO_URL`, `LICENSE_SERVER_URL`.

### Phase C — Mobile Glass Redesign (`done` on Android & shared RN; iOS screenshots `needs Mac`)
- [x] `done` — Implemented approved Obsidian Liquid Glass + Optical Amber (`#F0A500`) design tokens (`mobile/src/shared/theme/tokens.ts`), `ApertureLogo`, `QrCode`, and glass UI primitives (`Card`, `Button`, `Toggle`, `Pill`, `Row`, `Badge`, `Slider`, `SettingsSheet`, `Screen`).
- [x] `done` — Redesigned Connect, Live Camera HUD (with amber `AF`/`AF LOCK` reticle, battery saver dim overlay, right tool dock, lens dock), Settings sheet (iOS native vs Android Material 3 glass skin), Connection, and Diagnostics screens. Camera-only, zero purchase UI, zero external links.
- [x] `done` — Verified `mobile` `tsc --noEmit` (0 errors), full Android release APK build (`./gradlew :app:assembleRelease -PreactNativeArchitectures=x86_64`), and real Android 14 emulator run (`1080×2400`) capturing `docs/design/screenshots/mobile/android-01-connect.png`, `android-02-live.png`, `android-03-settings.png`.
- [ ] `needs Mac` — Run in iOS Simulator / physical iPhone and capture `ios-01-connect.png`, `ios-02-live.png`, `ios-03-settings.png`.

### Phase D — "Everything Embedded" Virtual Cameras & Packaging
- [x] `done` — **Linux `.deb` (`desktop/package.json`, `desktop/build/linux/`, `packaging/linux/build-deb.sh`):** Added `v4l2loopback-dkms`, `v4l2loopback-utils`, `ffmpeg`, `usbmuxd`, `libusbmuxd-tools`, `adb` to `deb.depends`; embedded `/etc/modprobe.d/webcamo.conf`, `/etc/modules-load.d/webcamo.conf`, `/etc/udev/rules.d/99-webcamo-v4l2.rules`; added `after-install.tpl` / `after-remove.tpl` with container/Secure Boot guards. Built `Webcamo-0.1.0-amd64.deb` via `electron-builder` and verified apt dependency resolution, `dpkg -i` (`postinst`), conffiles, and `dpkg --purge` (`postrm`) inside an `ubuntu:24.04` Docker container.
- [x] `done` (config & scripts) / `needs Mac` & `needs Mohamed's accounts` (build & sign) — **macOS CMIO embedding:** Aligned bundle IDs (`com.webcamo.desktop` / `com.webcamo.desktop.camera-extension`), added `macos/build.sh extension`, hardened-runtime entitlements (`desktop/build/macos/`), `desktop/scripts/after-pack.js`, `after-sign.js`, `mac-sign-and-notarize.sh`, updated `desktop/package.json` and `.github/workflows/release.yml`, and wrote `docs/design/MACOS-BUILD-CHECKLIST.md`.
- [x] `done` (source, NSIS & CI) / `needs Windows` (compile, sign & hardware verify) — **Windows MF Virtual Camera:** Implemented C++20 Media Foundation Virtual Camera COM DLL (`windows/WebcamoVCam/` — `MFCreateVirtualCamera`, `IMFMediaSourceEx`, `IMFMediaStream2`, NV12 720p/1080p/4K, lock-free shared memory `Local\WebcamoFrameRing` reader + standby frame, per-user HKCU `DllInstall`, `webcamo-vcam-ctl.exe`), added NSIS per-user `regsvr32 /s /n /i:user` hook (`desktop/build/windows/installer.nsh`), wired `after-pack.js` + `.github/workflows/windows-vcam.yml` + `.github/workflows/release.yml`, and wrote `docs/design/WINDOWS-BUILD-CHECKLIST.md`.

---

## 3. Remaining v1.0 / Post-Launch Engineering & Release Items

| Item | Status | Notes |
|---|---|---|
| **Fix `desktop/src/main.js` selftest title check** | `done` | Fixed & verified (`WEBCAMO_SELFTEST=1` PASS). |
| **Named Presets (`GET/POST/DELETE /api/presets`) & Desktop Look persistence** | `done` | Persisted under `~/.config/webcamo/presets.json` and gated by Pro license/trial. |
| **Unified Electron `.github/workflows/release.yml`** | `done` | Builds Linux `.deb`/AppImage, macOS `.dmg`, Windows NSIS `.exe`. |
| **Apple Developer ID signing + System Extension entitlement + notarization** | `needs Mac` + `needs Mohamed's accounts` | Follow `docs/design/MACOS-BUILD-CHECKLIST.md`. |
| **Windows MSVC CI run + Azure Trusted Signing + ffmpeg-to-SHM frame bridge** | `needs Windows` + `needs Mohamed's accounts` | Follow `docs/design/WINDOWS-BUILD-CHECKLIST.md`; wire desktop ffmpeg NV12 output into `Local\WebcamoFrameRing`. |
| **macOS CMIO multi-res daemon IPC upgrade** | `needs Mac` | Upgrade `macos/WebcamoExtension/MJPEGReader.swift` + `WebcamoDeviceSource.swift` from 1080p30 MJPEG to multi-res daemon IPC. |
| **Bundle static `ffmpeg` + `adb` + pure-TS `usbmuxd` client** | `partial / follow-up` | Linux `.deb` declares `ffmpeg`/`adb`/`usbmuxd` via apt today; macOS/Windows static binary bundling tracked for v1.0 polish. |
| **Desktop GPU/ffmpeg LUT + lighting + blur filter execution** | `partial / follow-up` | Look state, presets, preview timer, and Pro gating are live in `server/`; wire `.cube` LUT + shader/ffmpeg filter graphs into output stream. |
| **Wi-Fi transport + Bearer auth re-enable + mDNS pairing** | `partial / follow-up` | USB transport works end-to-end; LAN mDNS + QR pairing Wi-Fi server toggle tracked for v1.0 polish. |
| **App Store Connect (iOS) & Google Play Console (Android) store submissions** | `needs Mohamed's accounts` (+ `needs Mac` for iOS archive) | Mobile app verified camera-only with zero purchase UI. |
| **Linux PipeWire native `Video/Source` output (Secure Boot / AppImage)** | `partial / follow-up` (v1.1) | `.deb` + `v4l2loopback-dkms` covers Debian/Ubuntu launch; PipeWire native node is v1.1. |
