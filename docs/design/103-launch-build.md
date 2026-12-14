# 103 — Launch build: remove audio, 7-day Pro trial, web licensing, mobile glass, embedded virtual cams

Owner: Gemini Neon (executor). Reviewer: Claude. Mohamed approved everything in `101-launch-plan.md`,
`102-glass-design-system.md` and `REVIEW.md`. Do NOT ask questions — decide, and record each decision in
`101-launch-plan.md` (update it; it is the living plan).

Work ONLY in this worktree `/var/www/html/old/mobile_webcam/.worktrees/glass-redesign`, branch
`feat/glass-redesign`. Commit after each phase below (conventional commits). Never push. Give the worktree
its own real `npm install` where needed (root `package-lock.json` is already here; never symlink
node_modules). Heavy temp/build output goes to `/mnt/data/tmp` or `/mnt/data/renders`, never /tmp.

## Product decisions from Mohamed (these override the plan where they differ)
1. **No audio at all.** The phone mic / virtual mic feature is removed completely. Webcamo is camera-only.
2. **7-day full Pro trial.** On first launch of the desktop app every user gets ALL Pro features unlocked
   for 7 days. After 7 days Pro locks and the app falls back to Free (720p30, zero watermark, forever) until
   they buy. The 10-second Pro preview + upgrade sheet stays as the hook after the trial ends. Show the trial
   state clearly but quietly (e.g. "Pro trial · 5 days left" chip; on expiry a one-time sheet "Your Pro trial
   ended — Unlock Pro Forever, $30 one-time").
3. **Payment happens on the website, never inside the mobile apps.** Mobile apps: zero purchase UI, zero
   external purchase links (App Store / Play rules). Desktop app: "Buy Pro" opens the website checkout in the
   default browser; the buyer gets a license key by email and pastes it into the desktop app ("Enter license
   key"). Provider: **Creem.io** first (has license keys + activation limits), behind a small provider
   interface so **Polar.sh** can be swapped in. Activation limit 3 devices, deactivate from the app.

## Phase A — Remove audio everywhere (commit: `refactor!: remove audio/mic, camera-only`)
- Mobile (Expo/RN + native modules iOS Swift / Android Kotlin): delete `mobile/src/features/audio`,
  `mobile/app/settings/audio.tsx`, audio items in settings sheets/layouts, mic permission requests
  (`usePermissions`, `PermissionGate`), mic usage strings / RECORD_AUDIO in `app.config.ts` and the config
  plugin, audio capture in `CaptureSessionController` (both OSes), audio tracks in `FragmentedMP4Writer` /
  `Mp4BoxBuilder` / `EncoderSettings` (video-only fMP4 — be careful: keep the recent Android MP4 box
  overflow fix in commit 0a9ea52 intact), audio telemetry, audio routes in `ios/Server/Routes.swift`.
- Server/desktop: audio in `FfmpegArgs.ts`, `FfmpegProcess.ts`, pipeline, events, API routes, errors,
  PipeWire/virtual-mic setup in `scripts/setup-linux.sh` and packaging, dashboard "Audio" tab in
  `server/src/modules/api/static/index.html`, `FakePhone` test fixtures.
- Docs + `site/` landing page: remove every mic/audio claim. `101-launch-plan.md`: drop virtual-mic tasks.
- Verify: `grep -riE 'microphone|virtual.?mic|RECORD_AUDIO|NSMicrophone|AVAudio|AudioRecord'` over source
  (excluding node_modules/Pods/build) returns nothing relevant; server tests pass; mobile `tsc` passes;
  Android `./gradlew :app:assembleDebug` (or the module compile) and iOS Swift compile if available on this
  machine — if a toolchain is missing, say so in the report, don't fake it.

## Phase B — Licensing + 7-day trial + Pro gating (commit: `feat: 7-day pro trial and license activation`)
- **License model (offline-first):** activation online once → license server returns an **Ed25519-signed
  token** (license id, plan `pro`, machine fingerprint hash, issued-at) → stored in the app data dir →
  verified offline forever with the public key embedded in the app. Revalidate opportunistically when
  online (never block the user offline). Deactivate = server call + delete local token.
- **License server:** a small service in `license-server/` (TypeScript; Cloudflare Worker or plain Node —
  pick one, document deploy). Endpoints: `POST /activate {key, machine}`, `POST /deactivate`,
  `POST /validate`, plus a provider webhook if needed. It calls Creem's license API
  (`/v1/licenses/activate`, `/validate`, `/deactivate`) with the Creem API key from env, then signs the token
  with the Ed25519 private key from env. Provider interface `LicenseProvider` with `CreemProvider` and a
  `MockProvider` for dev/tests. **No real keys in the repo**: generate a dev keypair at runtime/tests only,
  `.env.example` with placeholder names, private key files gitignored.
- **Trial:** starts at first launch, 7 × 24 h. Store trial start in app data with a tamper check (signed or
  HMAC'd with a machine-derived key, plus last-seen-time to detect clock rollback). If the license server is
  reachable, also register the trial per machine fingerprint (best-effort, so reinstalling doesn't reset it);
  offline must still work.
- **Gating must be enforced in the server/daemon pipeline**, not just the UI: Free caps at 720p30 and disables
  AI blur, studio light, LUTs/color grading, manual controls, lens switch, presets; trial/Pro unlocks all.
  The 10-s preview path stays for Free after the trial.
- **Desktop UI** (glass system): trial chip, "Enter license key" sheet, activation success/error states,
  "Manage devices / Deactivate this Mac", "Buy Pro" → opens `https://<site>/#pricing` (make the URL one
  config constant). Wire the existing upgrade sheet to it.
- **Site:** pricing section CTA points to the provider checkout link (config constant, placeholder until
  Mohamed creates the Creem product); add/confirm `Terms`, `Privacy`, `Refund (14 days)` pages that the
  payment providers require.
- Tests: unit tests for token verify (valid / tampered / wrong machine), trial math (day 0, day 6, day 7+,
  clock rollback), gating caps in the pipeline, license-server with `MockProvider`.

## Phase C — Mobile glass UI (commit: `feat(mobile): glass redesign`)
Implement the approved mockups (`docs/design/mockups/mobile/*`) in the real mobile app using the tokens in
`docs/design/tokens.json`: Connect, Live, Settings screens, iOS-native feel and Android Material 3 structure
with the glass skin. Camera-only (no audio UI). No purchase UI. Keep all existing functionality. Run the app in
an emulator/simulator if available and save real screenshots to `docs/design/screenshots/mobile/`; if no
emulator works here, say so.

## Phase D — "Everything embedded" virtual cameras + packaging (commit per OS)
Execute the plan's Phase 2 as far as this Linux machine can build and verify:
- Linux: `.deb` with `v4l2loopback-dkms` dependency + postinst modprobe/udev auto-setup; build it and test
  install/uninstall in a container or VM if possible.
- macOS: embed `WebcamoExtension.systemextension` in the Electron `Webcamo.app` (electron-builder config,
  entitlements, signing/notarization scripts that read identity/Apple ID from env). Can't build here →
  prepare config + a `docs/` checklist Mohamed runs on the Mac.
- Windows: Media Foundation virtual camera DLL source + installer registration (NSIS/electron-builder);
  cross-compile only if feasible, otherwise source + CI workflow + checklist.
- Update `docs/design/101-launch-plan.md` status for every item: done / needs Mac / needs Windows / needs
  Mohamed's accounts (Apple Developer, Creem, domain).

## Done when
- All phases committed on `feat/glass-redesign`; `git status` clean.
- Server tests pass; desktop app launches and dashboard works; new screenshots of the desktop in trial state,
  trial-ended state and license-entry sheet saved to `docs/design/screenshots/desktop/` (05-, 06-, 07-).
- `docs/design/LAUNCH-CHECKLIST.md`: short list of what only Mohamed can do (create Creem product + API key,
  generate prod Ed25519 key, deploy license server, Apple signing, store listings), in order.
- Final message: per phase done/partial, test results, and blockers. Nothing secret in any file.
