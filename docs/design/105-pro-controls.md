# 105 — One plan, one settings page, controls that really apply
Status: Implemented and checked on an iPhone 13 (Linux). Not committed.     Builds on: 101-launch-plan.md, 102-glass-design-system.md, docs/06-linux-integration.md

## 1. Goal (decided by Mohamed, 2026-12-16)
1. There is **no free tier and no "Pro" wording on features**. Full app for a 7-day trial, then the **whole app locks** until a license is entered.
2. All camera controls live on **one page** (no Camera / Pro Look split).
3. Every control does what it says **on the real output** (what Zoom/Meet/OBS receive), not only in our preview. Otherwise it is not shown.
4. Options follow the connected phone: no 4K on a phone without 4K, 120 fps when it has it, and a clear mark on features this phone lacks.
5. The message shown before the camera starts is exactly centred in the preview.

This document is Phase 1: desktop server, dashboard, licensing, Linux output. Out of scope here (next documents): phone audio and its tab, iOS/Android native code, Windows and macOS camera bridges, bundling ffmpeg/adb/usbmuxd. Do not edit `mobile/`, `macos/`, `windows/`, `site/`, `license-server/`.

### Added while building
- The dashboard's own preview held `/dev/video9`, so the size could never change. It now lets go before a change and reopens after.
- `FrameSpreader`: the iPhone sends six frames per 100 ms. Written as a burst, Chrome got about 30 of 60 fps; spread out it gets about 55, with the same delay.
- Config toggles had no effect until a restart, because the pipeline kept the old config object. Fixed.
- `mobile/` was changed after all: the phone screen follows changes made on the desktop, its fps counter counts frames, 120 fps can be picked, stabilization applies live. Needs a new iPhone build.
- Removed as not real: the Wi-Fi switch, the MJPEG toggle, the test pattern, blur on Android (the app has no renderer).

## 2. Measured facts (iPhone 13, do not re-derive)
- The phone applies settings correctly. 720p, 1080p and 4K arrive at their real size; 24/30/60/120 fps arrive at 24/30/60/~120. 4K60 arrives at ~52. Bitrate stays 8 Mbps for all of them.
- The iOS phone telemetry `fps` counts 100 ms segments (always ~10). Never display it.
- Stabilization sent live is stored but NOT applied on iOS; it applies only when capture restarts. HDR is stored and never applied.
- ISO, shutter and focus distance sliders are wired to nothing on the phone.
- `licensing.updateLook()` never reaches a running pipeline: look filters are CSS in the preview and reach ffmpeg only at the next start.
- Ubuntu 24.04 ships v4l2loopback 0.12.7. Its `v4l2loopback-ctl set-caps` takes GStreamer caps, so our `YU12:1920x1080@60` always fails (and leaves keep_format=1, sustain_framerate=1).
- Same driver: ffmpeg outputs with `write()`, which sets `ready_for_output=0` and never marks the opener as WRITER. After ffmpeg exits, as soon as any program queries the device, every later producer fails with `VIDIOC_G_FMT: Invalid argument`. Reproduced: run, `v4l2-ctl -D`, run -> rc 234.
- Recovery without root, verified: open the device, `VIDIOC_STREAMON` with type OUTPUT (2) (EINVAL is fine, the WRITER mark is already set), close, then open + `VIDIOC_QUERYCAP` + close. The next producer works, also while a reader is attached.
- The device reported 30 fps to Chrome while the phone sent 60, because nobody sets the output frame interval.

## 3. Design

### 3.1 Entitlement — `packages/licensing/src/gating.ts`, `server/src/modules/licensing/index.ts`
- `EntitlementState = 'licensed' | 'trial' | 'expired'`; `hasAccess(state)` is true for the first two.
- Delete: `FREE_*`, `PRO_PREVIEW_SECONDS`, `clampSettingsForTier`, `checkPatchEntitlement`, `clampLookForTier`, the 10-second preview (timer, routes, events, UI).
- Tampered trial or clock rollback = `expired`, as today's logic treats it as inactive. Do not weaken `trial.ts`.
- Server-side lock, not only UI. When `expired`:
  - `pipeline.start()` and `applySettings()` throw `AppError` code `license_required` (add it to `packages/shared/src/errors.ts`, replacing `pro_required`); routes map it to HTTP 402.
  - PATCH look, presets and config routes answer 402 too. `GET /api/status`, `GET /api/license`, activate and deactivate stay open.
  - auto-start on plug-in does not start the stream.
- Expiry while streaming: do not cut a live call. Let the current stream run until it stops or the phone disconnects, then refuse to start. The dashboard shows the lock at once. Re-check every minute and emit `license.changed` on the transition.
- Activating a key unlocks at once and starts the stream if a phone is ready and `autoStart` is on.

### 3.2 Lock screen and wording — `server/src/modules/api/static/index.html`
- `expired`: a full-window lock view covers the workspace. Title, one sentence, "Buy license" (`buyUrl`), license key field + Activate, error text. No close button, no way to reach the controls.
- Trial: one quiet chip "Trial · N days left" that opens the same view as a dismissible sheet. Licensed: no chip; license details and "Deactivate this device" stay in Settings.
- Remove every `PRO` badge, `chip-lock`, "Free", "Unlock Pro", the comparison table, `triggerProPreview` and its countdown pill. Features carry their plain name. Both languages (`en`, `ar`).

### 3.3 One controls page — same file
- Remove the tab switcher. One scrollable column, in this order: Picture (lens, resolution, frame rate, quality), Framing (zoom, rotation, mirror), Exposure & focus (EV, AF/AE/AWB locks, torch), Look (blur, studio light, vignette, LUT, contrast, saturation, warmth), Presets, Connection details. Sections collapse; first three open by default; state kept in localStorage.
- Remove ISO, shutter, focus distance, HDR and hardware cinematic controls: nothing applies them today. They come back with the native work.
- Resolution and frame-rate chips are **built from `/api/capabilities`**, never hardcoded:
  - resolutions: every entry of `caps.resolutions`; missing sizes are not rendered (no 4K chip on a phone without 4K). Label 720p / 1080p / 4K.
  - frame rates: 24, 30, 60, 120 filtered by `maxFps` of the selected resolution. Nothing above 120.
  - switching to a resolution whose `maxFps` is below the current fps sends both fields in one PATCH, with fps lowered to the highest allowed.
  - changing lens refetches capabilities (they differ per lens: the front camera here has maxFps 120, the back 240).
- Other features the phone lacks (torch on the front lens, stabilization modes, a lens type) stay visible but disabled with the text "Not supported by this phone". Extend `capabilities` parsing only with optional fields; old phone apps must keep working.
- Stabilization: show it, and treat it as a restart key in `packages/shared/src/settings.ts` (`RESTART_KEYS`). The iOS app does not restart for it, so after the PATCH force the restart the way the phone understands: see 3.4 `forceRestart`.
- No phone connected: chips are hidden behind "Connect your phone to see its options", not shown with fake defaults.

### 3.4 Controls that tell the truth — `server/src/modules/pipeline/index.ts`, `infrastructure/StreamProxy.ts`, `modules/telemetry/index.ts`
- `StreamProxy` parses the MP4 boxes passing through (moof/trun sample count, and width/height from the init segment's tkhd or avc1) without delaying or copying the stream more than now, and exposes `measured: { width, height, fps }`, fps over the last 2 s. Handle boxes split across chunks and several samples per trun (iOS sends 6).
- Telemetry `fps` becomes `measured.fps`; add `input: {width,height}` and `output: {width,height}` (the virtual camera's real format) to the sample. Update `packages/shared/src/telemetry.ts` if the type lives there.
- After a change of resolution, fps, lens or stabilization the pipeline waits up to 6 s for a measurement that matches (size equal, fps within 15 %) and reports `applied: { requested, measured, ok, reason? }` in the PATCH response and a `settings.applied` event.
- UI: while applying, the chip shows a small spinner; on `ok` it becomes active; on failure it returns to the previous value with a visible toast giving the reason. Never leave a chip active for something that did not happen. Next to the chips show the measured value, e.g. "Receiving 1920×1080 · 59.9 fps".
- 4K60 on a phone that gives ~52: keep it, show the measured number, and say "This phone reaches about 52 fps at 4K".
- Quality: when the user has not set the bitrate by hand, use `defaultBitrateFor(width, height)` scaled by fps (x1.5 at 60, x2 at 120, max 40 Mbps) in the same PATCH, so 4K is not squeezed into 8 Mbps. Remember a manual choice in the server config.
- Look: `updateLook` while streaming must reach the output. Restart only the desktop ffmpeg (not the phone camera), debounced 400 ms, single flight through the existing `#settingsChain`. The preview already reads the virtual camera, so **remove the CSS look filters and overlays** for real streams; otherwise the look is applied twice. Keep them only for the test pattern. `lut`, contrast, saturation, warmth, studio light and vignette must all change the output; anything that cannot be mapped in `FfmpegArgs.ts` is removed from the UI.
- `forceRestart`: if a restart key changed but the phone kept the old capture, PATCH fps to another allowed value and back, inside RECONFIGURING.

### 3.5 Linux virtual camera — `server/src/modules/video-device/index.ts`, new `server/native/webcamo-v4l2.c`
- Small C helper, no dependencies, two commands:
  - `webcamo-v4l2 reset <dev>`: the recovery sequence of section 2.
  - `webcamo-v4l2 prepare <dev> <w> <h> <fps>`: reset, then S_FMT (YU12) and S_PARM on the OUTPUT side; prints the format the device really has as `WxH@fps`.
- `prepare` runs before every producer start (stream and placeholder), `reset` after every producer exit. Replace all `v4l2loopback-ctl set-caps` calls, including `scripts/setup-linux.sh` and `desktop/build/linux/after-install.tpl`.
- Build it in `server/scripts/bundle.mjs` with `cc -O2 -static` (fall back to dynamic) on Linux only, ship it through `extraResources` in `desktop/package.json` and `packaging/linux/build-deb.sh`. If the helper is missing at runtime, log one warning and continue.
- If a consumer holds the device, its format cannot change. Then scale to the device's real format as today, and tell the user in the applied result: "Your call keeps 1280×720 until you reselect the camera".

### 3.6 Centred message
Cause: `.preview-empty` is a flex sibling of `.viewport-media-wrap` (width 100 %), so it is pushed to the side. Make it `position:absolute; inset:0; margin:auto; width:min(380px, calc(100% - 32px)); height:fit-content`. It must be centred in both LTR and RTL and at window widths 900, 1280 and 1920, with sidebar open.

## 4. Conventions
TypeScript strict, ESM, existing module boundaries (only `pipeline` spawns ffmpeg). Comments explain why, in simple English. No new npm packages. Keep the glass design tokens. No secrets. Do not commit and never push: leave the changes in the working tree for review.

## 5. Tests and checks
- Update licensing, gating and pipeline tests to the new states; do not delete coverage of trial tampering or rollback.
- New unit tests: expired refuses start/settings/look with 402 and leaves a running stream alone; activation unlocks; StreamProxy measurement with split chunks and 6-sample fragments; fps/resolution clamping when changing resolution; bitrate rule; `applied.ok=false` when the fake phone ignores a change; a look change restarts only ffmpeg.
- `npm run build && npm run typecheck && npm test` all green.
- Linux device test, when `/dev/video9` exists and nobody uses it: start a producer, run `v4l2-ctl -d /dev/video9 -D`, start again, three rounds, all succeed. Never use sudo, never reload the kernel module, never touch `/dev/video10`.
- Dashboard: run the server with the FakePhone and a separate data dir and port, and take Playwright screenshots into `/mnt/data/renders/webcamo-105/`: no phone (EN and AR), connected, unsupported 4K, trial chip, expired lock. Assert with `getBoundingClientRect` that the message centre is within 1 px of the viewport centre.
- `grep -nE '\bPRO\b|Unlock Pro|\bFree\b|Pro Preview' server/src/modules/api/static/index.html` returns nothing.

## 6. Acceptance (Claude checks on the real iPhone 13)
720p/1080p/4K and 24/30/60/120 clicked one after another: measured values match. Look change visible in a second program reading `/dev/video9`. Ten stop/start cycles with a reader attached. Forced expiry locks the dashboard.
