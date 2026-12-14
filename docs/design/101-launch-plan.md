# 101 — Webcamo Launch-Readiness Plan

> Decision-oriented engineering plan based on an audit of the live codebase (`desktop/`, `server/`, `packages/shared/`, `macos/`, `mobile/`, `packaging/`, `.github/workflows/`).

---

## 1. Executive Decisions

| Area | Decision | One-Sentence Rationale |
|---|---|---|
| **Desktop Shell** | **Keep Electron (`desktop/`) for macOS, Windows, and Linux**; keep the native Swift CMIO extension (`macos/WebcamoExtension`) embedded inside the macOS Electron `.app` bundle. | No technical blocker exists to embedding a CMIO `.systemextension` in an Electron `.app`, while switching macOS to SwiftUI would double UI maintenance and add 4–6 weeks for zero feature gain. |
| **Packaging Convergence** | **Standardize on `desktop/` (Electron) as the single desktop distribution**; retire the shell-wrapper installers in `packaging/` that require a pre-installed system Node.js. | Electron already embeds Node via `ELECTRON_RUN_AS_NODE=1`, runs a tray icon + sandboxed window, and builds macOS/Windows/Linux artifacts in CI (`ci.yml`). |
| **macOS Distribution** | **Direct signed & notarized DMG (outside the Mac App Store)** with Developer ID Application + `com.apple.developer.system-extension.install`. | Avoids MAS sandbox conflicts with bundled USB/ffmpeg helpers, keeps ~95% of the $30 lifetime price (vs. 70–85% + IAP lock-in), and lets one cross-OS license key cover Mac, Windows, and Linux. |
| **Windows Virtual Camera** | **Ship an embedded Media Foundation Virtual Camera (`MFCreateVirtualCamera`) COM DLL** registered per-user by the NSIS installer (with DirectShow fallback); no OBS or UnityCapture required. | Native on Windows 11 and Windows 10 22H2+, requires no kernel driver signing, and works per-user without admin UAC prompts. |
| **Pro Processing Pipeline** | **Run LUTs, color grading, studio lighting, and digital crop on the desktop** (before virtual camera output), keeping phone capture lean and cross-platform (iOS + Android parity). | Avoids duplicating Metal/Vulkan shaders across Swift and Kotlin and prevents phone thermal throttling during long calls. |

---

## 2. Desktop Shell Decision: Electron vs. Native SwiftUI on macOS

**Verdict: Keep Electron cross-platform (`desktop/`) + keep the native Swift CMIO Camera Extension (`macos/WebcamoExtension`).**

### Why Electron wins for launch
1. **No macOS CMIO blocker:** macOS requires a `.systemextension` to sit at `Webcamo.app/Contents/Library/SystemExtensions/WebcamoExtension.systemextension` inside a signed `.app` in `/Applications/` and be activated via `OSSystemExtensionManager.shared.submitRequest(...)` from that host app's bundle identity. An Electron `.app` *is* a normal macOS bundle: `electron-builder` copies the prebuilt `.systemextension` into `Contents/Library/SystemExtensions/`, signs both with Developer ID + provisioning profiles, and a ~60-line Objective-C++/Swift N-API native addon loaded by Electron's main process submits `OSSystemExtensionRequest` with `Bundle.main` pointing to `Webcamo.app`.
2. **Time to launch:** Rewriting the full glass dashboard (live preview, 10-second Pro preview, LUTs/color grading, studio lighting, presets, licensing, diagnostics, Arabic/English RTL, dark/light themes) in SwiftUI would cost **4–6 weeks** upfront and permanently fork every feature and bug fix across two UI stacks.
3. **Linux & Windows parity:** Keeping one dashboard codebase (`server/src/modules/api/static/`) guarantees identical design, telemetry, Pro gating, and release cadence across all three OSes.
4. **Already working foundation:** `desktop/src/main.js` already handles single-instance locking, daemon child-process supervision (`ELECTRON_RUN_AS_NODE=1`), tray icon, sandboxed renderer, CSP/origin locking, and video-only media permissions.

### Concrete cleanup required in `desktop/`
- Unify bundle IDs: `desktop/package.json` uses `com.webcamo.desktop`, while `macos/generate_project.rb` uses `com.mobilewebcam.app.mac` and `com.mobilewebcam.app.extension`. Align to `com.webcamo.desktop` and `com.webcamo.desktop.camera-extension`.
- Fix `desktop/src/main.js:280` selftest check (`r.title === 'mobile_webcam'` broke when the dashboard title was renamed to `Webcamo`).
- Migrate `.github/workflows/release.yml` from the legacy `packaging/` Node-wrapper scripts to signed Electron builds.

---

## 3. "Everything Embedded" Audit (Per OS)

Goal: After a normal install, the user opens Webcamo, connects their phone, and selects **Webcamo** in Zoom/Meet/Teams/OBS/Discord with **zero extra installs** (no OBS, no BlackHole, no VB-Cable, no manual CLI installs).

### Cross-OS Bundled Binaries Audit
| Dependency | Today in `desktop/` | Gap & Fix |
|---|---|---|
| Node.js runtime | **Embedded** (Electron `ELECTRON_RUN_AS_NODE=1`) | Works today. Retire `packaging/*` scripts that fail without system `node`. |
| `ffmpeg` | **Not bundled** (expects host `PATH`) | Bundle slim static LGPL/GPL-compliant `ffmpeg` per OS/arch in `extraResources/bin/` and resolve via `process.resourcesPath` before `PATH`. |
| Android `adb` | **Not bundled** (expects host `PATH`) | Bundle official Google `platform-tools` `adb` binary per OS/arch in `extraResources/bin/`. |
| iOS `usbmuxd` / `iproxy` / `idevice*` | **Not bundled** (expects host `PATH`) | Replace `iproxy`/`idevice_id`/`ideviceinfo` subprocesses with a pure TypeScript `usbmuxd` protocol client (~200 LOC talking directly to `/var/run/usbmuxd` on macOS/Linux and `127.0.0.1:27015` on Windows) — removes all `libimobiledevice` binary bundling headaches. |

### macOS Audit
| Subsystem | Real State in Code Today | Concrete Gaps to Fix |
|---|---|---|
| **Virtual Camera** | `macos/WebcamoExtension/` (Swift CMIO extension) exists in `macos/Webcamo.xcodeproj`, **not** embedded in `desktop/` or `packaging/macos/build-app.sh`. `FfmpegArgs.ts` discards video to `-f null -`. `MJPEGReader.swift` reads hardcoded `http://127.0.0.1:8080/stream.mjpeg` with no auth header, fixed at `1920x1080@30`. | 1. Embed `WebcamoExtension.systemextension` inside `Webcamo.app/Contents/Library/SystemExtensions/`.<br>2. Add native N-API activation bridge + in-app guided prompt for *System Settings → Login Items & Extensions → Camera Extensions*.<br>3. Upgrade `WebcamoDeviceSource` to advertise 720p/1080p/4K @ 30/60fps and consume processed frames from the desktop daemon (localhost IPC / IOSurface / shared ring buffer, honoring Bearer token + configured port) instead of stealing `/stream.mjpeg` from the phone. |
| **Signing & Notarization** | `desktop/package.json` has `"identity": null`; `ci.yml` disables code signing (`CSC_IDENTITY_AUTO_DISCOVERY=false`). | 1. Request Apple's `com.apple.developer.system-extension.install` entitlement for the Developer ID profile (team `575ZJY3Y9A`).<br>2. Configure `electron-builder` Developer ID signing + hardened runtime + `notarytool` stapling in `release.yml`.<br>3. Ship universal or dual-arch (`arm64` + `x64`) notarized DMG. |
| **Virtual Mic (Audio)** | **Missing.** `AudioDeviceModule` is a no-op stub on macOS; `FfmpegArgs.ts` uses invalid `-f audiotoolbox <sinkName>`. | Build and sign a minimal CoreAudio `AudioServerPlugIn` (`WebcamoAudio.driver`, ~400 LOC C++/ObjC, BSD-style HAL driver reading PCM from shared memory). Install to `/Library/Audio/Plug-Ins/HAL/` via a signed `.pkg` installer (or one-click privileged helper prompt inside the app) — removes BlackHole completely. |
| **iOS/Android USB** | macOS ships native `usbmuxd` (`/var/run/usbmuxd`); no extra install needed for iOS once pure-TS `usbmuxd` client replaces `iproxy`. | Bundle `adb` for Android USB; add Wi-Fi transport as zero-cable fallback. |

### Windows Audit
| Subsystem | Real State in Code Today | Concrete Gaps to Fix |
|---|---|---|
| **Virtual Camera** | **Missing completely.** `VideoDeviceModule.exists()` returns `true` unconditionally; `FfmpegArgs.ts` writes video to `-f null -`; `packaging/windows/` expects OBS Virtual Camera. | 1. Implement a compact C++ **Media Foundation Virtual Camera** COM DLL (`WebcamoVCam.dll` using `MFCreateVirtualCamera`, Windows 11 & Win10 22H2+) fed from the desktop pipeline via named shared memory (`Local\WebcamoFrameRing`).<br>2. Register per-user in NSIS installer (no UAC needed on Win11) + auto-register on launch.<br>3. Optional DirectShow filter fallback (`WebcamoDSFilter.dll`) for legacy apps. |
| **Virtual Mic (Audio)** | **Broken stub.** `FfmpegArgs.ts` passes `-f dshow audio=...`, which is invalid (`dshow` in ffmpeg is input-only). | **Gap:** Windows has no unprivileged user-mode virtual mic API. Shipping a zero-dependency virtual mic requires a SysVAD-based AVStream kernel driver signed with an **EV Code Signing Certificate + Microsoft WHQL attestation** (~$300–500/yr + 1–2 weeks review).<br>**Launch plan:** Ship **v1.0 Windows with embedded virtual camera** + native mic passthrough check (detect VB-Cable if already installed); deliver WHQL-signed `WebcamoAudio.sys` in **Phase 5 (v1.1)** once EV/WHQL signing completes. |
| **iOS/Android USB** | No `iproxy` or `adb` bundled. Windows does not include Apple's USB mux driver (`usbmuxd` on `127.0.0.1:27015`) unless Apple Devices / iTunes is installed. | 1. Bundle `adb.exe` + detect unauthorized devices cleanly.<br>2. Detect missing Apple Mobile Device Support (`127.0.0.1:27015` unreachable) and show an inline one-click driver guide OR default iOS-on-Windows users to zero-driver **Wi-Fi mode** while keeping USB supported whenever Apple drivers are present. |
| **Signing** | Unsigned NSIS installer (`desktop/release/*.exe`) triggers Windows SmartScreen. | Sign NSIS installer and `Webcamo.exe` + `WebcamoVCam.dll` with Azure Trusted Signing ($9.99/mo, immediate SmartScreen reputation) or OV/EV Authenticode cert. |

### Linux Audit
| Subsystem | Real State in Code Today | Concrete Gaps to Fix |
|---|---|---|
| **Virtual Camera** | **Works in code** via `v4l2loopback` (`/dev/video9`), but requires manual `scripts/setup-linux.sh`. `desktop/package.json` `.deb` declares **zero** package dependencies and **no** `postinst`. `packaging/linux/build-deb.sh` puts `v4l2loopback-dkms` in `Recommends` and skips modprobe/udev setup. | 1. Add `v4l2loopback-dkms`, `v4l2loopback-utils`, `usbmuxd`, `pipewire-pulse \| pulseaudio-utils` to `desktop/package.json` `deb.depends`.<br>2. Ship `/etc/modprobe.d/webcamo.conf`, `/etc/modules-load.d/webcamo.conf`, and a udev rule (`KERNEL=="video9", TAG+="uaccess"`) in the `.deb` so users don't even need to log out for `video` group membership.<br>3. Load `v4l2loopback` in `postinst` (with graceful MOK/Secure Boot guidance if UEFI Secure Boot rejects unsigned DKMS).<br>4. **Phase 5 enhancement:** Add native **PipeWire Video/Source** output (zero kernel module, works under Secure Boot and inside AppImage/Flatpak). |
| **Virtual Mic (Audio)** | **Already embedded & working** in user space via `AudioDeviceModule` (`pactl load-module module-null-sink` + `module-remap-source`). | Add cleanup on crash recovery (persist owned module IDs so stale sinks never accumulate after `SIGKILL`). |
| **AppImage caveat** | AppImages cannot install kernel modules (`v4l2loopback-dkms`). | Recommend `.deb` on Ubuntu/Debian as primary Linux download; on AppImage first run, offer PipeWire camera output (once implemented) or a one-click `pkexec` setup helper. |

### Audio Summary: Is a Virtual Mic Needed?
**Yes.** Phone microphones outperform built-in laptop mics in noisy rooms, and competitors (Camo, DroidCam, EpocCam) all advertise phone mic routing. Linux already has zero-install virtual mic via PipeWire; macOS gets a bundled signed `AudioServerPlugIn` (`WebcamoAudio.driver`); Windows ships video-only embedded on day 1 and adds a WHQL-signed virtual audio driver in v1.1 (or bridges VB-Cable automatically if present).

---

## 4. Feature Gap List vs. Free / Pro ($30 Lifetime) Spec

Ordered by **launch priority** (P0 = blocks paid launch, P1 = v1.0 Pro completeness, P2 = post-launch polish).

| Priority | Feature (from Spec) | Status in Code Today | Concrete Engineering Work |
|---|---|---|---|
| **P0** | **Offline Ed25519 License System ($30 Lifetime, 2–3 devices)** | **Missing (0%)** | Create `packages/licensing/` (Ed25519 signature verification via `node:crypto`, signed JSON payload `{ licenseId, emailHash, tier, maxDevices, issuedAt }`, stable machine fingerprint). Deploy minimal activation API (Cloudflare Worker + KV/D1 + Paddle/Lemon Squeezy webhook) issuing signed offline tokens and tracking 2–3 device slots with self-serve deactivation. |
| **P0** | **Free Tier Cap (720p30, zero watermark ever) + 10-s Pro Preview Enforcement** | **UI built in this redesign; backend not wired** | Enforce 720p30 ceiling in `server/` when unlicensed; add server-backed 10-second preview lease (`POST /api/license/preview-start`) that unlocks Pro controls for 10s, emits countdown over `/api/ws`, and cleanly reverts settings to Free defaults at expiry while triggering the Upgrade Sheet. |
| **P0** | **Embedded Virtual Camera on macOS & Windows + Linux `.deb` Auto-Setup** | **Linux works (manual setup); macOS extension unbundled/MJPEG-only; Windows missing** | Complete the per-OS items in Section 3 so every desktop installer works out of the box with zero OBS/manual scripts. |
| **P0** | **Desktop Frame Processing Pipeline (LUTs, Color Grading, Studio Lighting, Crop/Zoom)** | **Missing (0%)** | Replace `-f null -` / raw pass-through with a lightweight GPU/ffmpeg filter chain (`scale/crop` for ePTZ, `eq/colorbalance/curves` for color grading, `lut3d` for bundled `.cube` LUTs, radial relight/vignette for Studio Lighting). Works identically for iOS & Android phones. |
| **P0** | **Wi-Fi Transport + Re-enable Bearer Token Auth** | **Missing (USB-only); `Auth.swift` and `Auth.kt` bypass auth (`return nil`)** | Re-enable constant-time Bearer token auth on phone HTTP server whenever Wi-Fi is active; add mDNS/Bonjour (`_webcamo._tcp`) discovery + QR code / 6-digit pairing code; bind LAN interface only when user toggles Wi-Fi on. |
| **P1** | **Manual ISO, Shutter Speed, Focus Distance, WB Kelvin & Locks** | **Partial** (schema has exposure bias & AE/AF/AWB locks; missing ISO, shutter, focus distance, WB Kelvin; desktop UI previously hid locks) | Extend `packages/shared/src/settings.ts` + iOS (`AVCaptureDevice.setExposureModeCustom`, `setFocusModeLocked`, `setWhiteBalanceModeLockedWithDeviceWhiteBalanceGains`) + Android Camera2 (`SENSOR_SENSITIVITY`, `SENSOR_EXPOSURE_TIME`, `LENS_FOCUS_DISTANCE`, `COLOR_CORRECTION_GAINS`). Expose all controls under the Pro panel (UI controls scaffolded in this redesign). |
| **P1** | **AI Portrait Blur (Cross-Platform Parity)** | **Partial** (iOS Tier 2 depth + Tier 3 Vision segmentation work; iOS Tier 1 Cinematic disabled due to crash; Android `BlurRenderer.kt` is an 11-line stub) | Fix/re-test iOS Tier 1 Cinematic guard on iOS 26+ hardware; add desktop-side ONNX/MediaPipe Selfie Segmentation blur option so Android and older iPhones get studio-grade background blur without phone overheating. |
| **P1** | **Presets (Save / Load / Delete Named Profiles)** | **Missing (0%)** | Persist named presets (camera + blur + lighting + LUT + color grading) in `~/.config/webcamo/presets.json` via `GET/POST/DELETE /api/presets` (UI scaffolded in this redesign). |
| **P1** | **Android Audio Streaming** | **Missing** (`FragmentedMP4Writer.kt` is video-only; `audio.supported = false`) | Add `AudioRecord` + hardware AAC `MediaCodec` + audio track muxing in `Mp4BoxBuilder.kt` so Android matches iOS A/V sync. |
| **P1** | **Mobile App Glass Redesign (iOS + Android)** | **Legacy black HUD + neumorphic components** | Apply `docs/design/102-glass-design-system.md` to `mobile/app/` & `mobile/src/shared/ui/` (free companion app, **strictly zero purchase UI, zero pricing, zero external links** to comply with App Store Guideline 3.1.1 & Play Billing policy). |
| **P2** | **macOS Virtual Mic (`WebcamoAudio.driver`) & Windows Virtual Mic (`WebcamoAudio.sys`)** | **Missing** | Ship CoreAudio HAL plugin on macOS (Phase 4) and WHQL-signed SysVAD driver on Windows (Phase 5). |
| **P2** | **Linux PipeWire Native Virtual Camera** | **Missing** | Emit PipeWire `Video/Source` node directly so Linux AppImage / Secure Boot users need no `v4l2loopback` kernel module. |

---

## 5. Phased Execution Roadmap (To Ready-to-Submit / Sign / Release)

Total estimated effort (1 full-time engineer + AI coding assistance): **~8–10 weeks** to a polished, signed, zero-extra-install v1.0 launch across macOS, Windows, Linux, iOS, and Android.

### Phase 1 — Core Foundations & Desktop Pipeline (~2 weeks)
- [ ] Converge on Electron (`desktop/`) + bundle static `ffmpeg` and `adb` per OS/arch; replace `iproxy`/`idevice*` with pure-TS `usbmuxd` client.
- [ ] Fix `desktop/src/main.js` selftest title check and align bundle IDs (`com.webcamo.desktop`).
- [ ] Build desktop video processing filter stage (LUT `.cube` support, color grading, studio lighting, ePTZ crop/pan, desktop AI portrait blur).
- [ ] Implement `packages/licensing/` (Ed25519 offline verification + machine ID + 10-second preview state machine) and deploy Cloudflare Worker + Paddle/Lemon Squeezy checkout webhook.
- [ ] Add `GET/POST/DELETE /api/presets` and wire the new glass desktop dashboard's Pro preview, Upgrade Sheet, LUTs, lighting, and presets to live endpoints.

### Phase 2 — Embedded Virtual Cameras on All 3 OSes (~2.5 weeks)
- [ ] **macOS:** Upgrade `WebcamoExtension` to multi-resolution (720p/1080p/4K @ 30/60fps) fed from desktop daemon IPC/shared memory; embed `.systemextension` inside Electron `Webcamo.app/Contents/Library/SystemExtensions/` with N-API activation bridge.
- [ ] **Windows:** Build and test `WebcamoVCam.dll` (Media Foundation `MFCreateVirtualCamera` + shared memory frame ring) and wire per-user registration into Electron NSIS installer.
- [ ] **Linux:** Update `desktop/package.json` `.deb` metadata with `v4l2loopback-dkms` dependency, modprobe/udev configs, and `postinst` activation so `apt install ./Webcamo.deb` works on first launch without `setup-linux.sh`.
- [ ] Verify Webcamo camera opens simultaneously in Zoom, Google Meet, Microsoft Teams, OBS, and Discord on all 3 OSes.

### Phase 3 — Wi-Fi Transport, Manual Pro Controls & Mobile Parity (~2 weeks)
- [ ] Re-enable constant-time Bearer token auth on iOS (`Auth.swift`) and Android (`Auth.kt`) when Wi-Fi mode is enabled; implement mDNS/Bonjour discovery + QR / 6-digit pairing.
- [ ] Extend `packages/shared` + iOS Swift + Android Kotlin for manual ISO, shutter speed, focus distance, and WB Kelvin.
- [ ] Add Android `AudioRecord` + AAC fMP4 muxing (`FragmentedMP4Writer.kt` + `Mp4BoxBuilder.kt`).
- [ ] Apply the Glass Design System (`docs/design/102-glass-design-system.md`) to the iOS & Android mobile companion app (strictly free, zero purchase buttons or external links).

### Phase 4 — Audio Polish, Signing, Notarization & Store Prep (~1.5 weeks)
- [ ] **macOS:** Build and sign CoreAudio `WebcamoAudio.driver` HAL plugin + Apple Developer ID signing + `com.apple.developer.system-extension.install` profile + `notarytool` notarization in `.github/workflows/release.yml`.
- [ ] **Windows:** Configure Azure Trusted Signing for `Webcamo-Setup.exe` and `WebcamoVCam.dll`.
- [ ] **Mobile Stores:** Prepare App Store Connect (iOS free companion — confirm zero IAP/payment references) and Google Play Console (Android AAB) metadata, privacy labels, and screenshots.
- [ ] End-to-end soak test (2-hour 1080p60 & 4K30 call, cable unplug/replug, Wi-Fi switch, offline license launch with airplane mode enabled, 10-second Pro preview expiry).

### Phase 5 — Launch & Post-v1.0 Hardening (~1 week + v1.1 follow-up)
- [ ] Tag `v1.0.0`, publish signed DMG / EXE / DEB + App Store / Play Store submissions, update landing page (`site/`) with live download links and `$30 Lifetime Pro` checkout.
- [ ] **v1.1 follow-up:** Windows WHQL-signed `WebcamoAudio.sys` virtual mic driver + Linux PipeWire native `Video/Source` camera (Secure Boot / AppImage zero-root path).
