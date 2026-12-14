# Webcamo Glass Redesign & Launch Plan — One-Read Review

Documents: [`101-launch-plan.md`](./101-launch-plan.md) · [`102-glass-design-system.md`](./102-glass-design-system.md) · [`tokens.json`](./tokens.json)

---

## Top 5 Decisions (Approve / Reject)

1. **Desktop Shell — Keep Electron cross-platform (`desktop/`) + keep the native Swift CMIO extension (`macos/WebcamoExtension`) embedded inside `Webcamo.app`.** No blocker exists to embedding a `.systemextension` in an Electron `.app`, avoiding a 4–6 week SwiftUI rewrite and keeping Mac/Windows/Linux on one UI codebase; retire the legacy Node-wrapper `packaging/` installers.
2. **macOS Distribution — Direct signed & notarized DMG (outside Mac App Store).** Avoids App Sandbox conflicts with bundled USB/ffmpeg tools, keeps ~95% of the $30 one-time price, and allows one offline Ed25519 license key to cover 2–3 devices across Mac, Windows, and Linux.
3. **"Everything Embedded" Virtual Cameras — Native per OS, zero OBS required.** macOS embeds `WebcamoExtension.systemextension` (upgraded to multi-res 720p/1080p/4K60 fed from daemon IPC); Windows ships a per-user Media Foundation Virtual Camera COM DLL (`MFCreateVirtualCamera`); Linux `.deb` bundles `v4l2loopback-dkms` + modprobe/udev `postinst` auto-setup (plus bundled `ffmpeg`, `adb`, and pure-TS `usbmuxd` client across all 3 OSes).
4. **Virtual Mic Scope — Embedded on Linux (PipeWire today) & macOS (signed CoreAudio HAL `.driver` in Phase 4); Windows ships video-first in v1.0.** Windows virtual audio requires an EV-signed WHQL kernel driver (`WebcamoAudio.sys`), deferred to v1.1 (auto-detecting VB-Cable if present in v1.0).
5. **Glass Design Language & Pro Pipeline — Obsidian Liquid Glass + single Optical Amber (`#F0A500`) accent; desktop-side LUTs, lighting, and crop.** All Pro image effects run on desktop for iOS/Android parity and cool phone thermals; Free tier stays 720p30 with zero watermark ever, with a 10-second live Pro preview leading cleanly into the `$30 One-Time` Upgrade Sheet; mobile apps stay 100% free with zero purchase UI or external links.

---

## Desktop — Real Running App Screenshots (Electron + Live Daemon)

### 01 — Main Dashboard (`Camera` Tab + Live Video Feed)
![Desktop Main Dashboard](screenshots/desktop/01-dashboard.png)
Real Electron window running the live Webcamo daemon over a live video stream, showing the Obsidian Glass sidebar (Presets, Optics & Format, 720p Free vs 1080p/4K Pro chips), floating translucent HUD, lens dock, and 6 measured telemetry tiles.

### 02 — Pro Controls + 10-Second Live Pro Preview
![Desktop Pro Controls](screenshots/desktop/02-pro-controls.png)
`Pro Look` inspector with AI Portrait Blur, Studio Relight, and Kodak 2383 LUT visibly applied to the live feed while the floating circular-ring 10-second Pro Preview countdown pill (`Unlock $30` / `End`) runs over the viewport.

### 03 — Upgrade Sheet ("Unlock Pro Forever — $30 One-Time")
![Desktop Upgrade Sheet](screenshots/desktop/03-upgrade-sheet.png)
Frosted `40px`-blur modal comparing Free (`720p30`, zero watermark ever) against Pro (`$30 once · 2–3 devices`) with an inline offline Ed25519 license key activation drawer and honest "Continue with Free" exit.

### 04 — Settings & Host Diagnostics Sheet
![Desktop Settings and Diagnostics](screenshots/desktop/04-settings.png)
Live `/api/config` and `/api/status` settings modal displaying USB/Wi-Fi transport, pairing token, real Linux virtual camera (`/dev/video9`) and PipeWire virtual mic status, daemon switches, and license tier.

---

## Desktop — Concept Comparison (Generated Concept — Not Running Code)

![Desktop Concept Mockup](mockups/desktop-concept.png)
*Concept only (Nano Banana 3)* — macOS Liquid Glass target aesthetic reference for Phase 2–4 refinement (thumbnail LUT swatches and native macOS titlebar vibrancy).

---

## Mobile Companion — iOS Concept Mockups (Free App, Zero Purchase UI)

### iOS 01 — Connect / Home
![iOS Connect](mockups/mobile/ios-01-connect.png)
iPhone 16 Pro home screen with USB/Wi-Fi switcher, paired MacBook Pro status, QR + 6-digit pairing code (`482 910`), stream summary pill, and single Optical Amber `Start Camera` button.

### iOS 02 — Live Camera View
![iOS Live Camera](mockups/mobile/ios-02-live.png)
Edge-to-edge live camera viewfinder with translucent Apple Liquid Glass HUD (`LIVE · USB · 1080p 60`), thermal/battery pill, amber `AF LOCK` reticle, right-edge SF Symbol tools, `0.5× / 1× / 3×` lens switcher, and mic meter.

### iOS 03 — Settings
![iOS Settings](mockups/mobile/ios-03-settings.png)
Native iOS dark Liquid Glass grouped settings for Video (resolution, fps, lens, stabilization), Power & Stream (battery saver, keep awake, lock lens), and About/Diagnostics — zero buy buttons or external links.

---

## Mobile Companion — Android Concept Mockups (Material 3 + Glass Skin, Zero Purchase UI)

### Android 01 — Connect / Home
![Android Connect](mockups/mobile/android-01-connect.png)
Pixel 9 Pro Material 3 Obsidian Glass home screen surfacing `USB (ADB)` vs `Wi-Fi` segmented control, USB Debugging readiness, QR + pairing code (`482 910`), quick format chips, and M3 filled amber `Start Camera` button.

### Android 02 — Live Camera View
![Android Live Camera](mockups/mobile/android-02-live.png)
Full-bleed Android viewfinder with Material 3 frosted glass HUD chips (`LIVE · ADB USB · 1080p 60`), Material Symbols right tool dock, amber `AF LOCK` brackets, and `0.5× / 1× / 2× / 5×` lens bar.

### Android 03 — Settings
![Android Settings](mockups/mobile/android-03-settings.png)
Material 3 grouped glass settings cards with Material Symbols icons, chunky amber M3 toggle switches (Battery saver, Keep screen awake), and `ADB Forward` transport info — zero buy buttons or external links.
