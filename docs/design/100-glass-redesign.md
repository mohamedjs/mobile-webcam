# 100 — Glass redesign + launch-readiness plan (Webcamo)

Owner: Gemini Neon (executor). Reviewer: Claude. Mohamed is asleep — do NOT ask questions, make sensible
decisions and write them down in the plan.

Work ONLY in this worktree: `/var/www/html/old/mobile_webcam/.worktrees/glass-redesign`
(branch `feat/glass-redesign`). Commit on this branch. Never push, never touch `main` or the main checkout.
Before any `npm install` here, the root `package-lock.json` was already copied in; give the worktree its own
real install (never symlink node_modules).

## Product context (short)
Webcamo turns an iPhone/Android phone into a pro webcam for Mac/Windows/Linux (USB or Wi-Fi), exposed as a
virtual camera to Zoom/Meet/Teams/OBS/Discord. Desktop = Electron app (`desktop/`) that loads the dashboard
from the local server (`server/`, `packages/`); macOS virtual camera = native Swift CMIO camera extension
(`macos/Webcamo`, `macos/WebcamoExtension`); mobile = Expo/React Native companion (`mobile/`), free, NO
purchase buttons or external links in the mobile app. Business model: Free (720p30, no watermark ever) and
Pro Lifetime $30 one-time (1080p/4K60, AI portrait blur, studio lighting, LUTs + color grading, manual
ISO/shutter/focus/WB/zoom/crop, lens switching, presets, 2–3 device activations, offline Ed25519 license
token). Free users can preview Pro features for 10 seconds, then "Unlock Pro Forever — $30 One-Time".
Read `docs/00-overview.md`, `docs/05-features.md`, `docs/07-roadmap.md`, `docs/10-production-handoff.md` first.

## Deliverables

### 1. Plan — `docs/design/101-launch-plan.md`
Concise, decision-oriented. Must answer:
- **Desktop shell decision:** keep Electron for all 3 OSes vs. a native SwiftUI app on macOS. Recommend one
  with reasons (effort, launch date, Linux/Windows parity, the Swift camera extension already exists).
  Default expectation: keep Electron cross-platform + keep the native Swift camera extension; only move the
  mac UI to SwiftUI if you find a concrete blocker. State it clearly.
- **"Everything embedded" audit, per OS:** after a normal install, does the virtual camera work with NO
  extra installs (no OBS, no BlackHole, no manual drivers)? Check the real code/packaging:
  macOS (camera system extension activation, Developer ID signing + notarization, Mac App Store vs direct
  DMG — which and why), Windows (how the virtual cam is provided — MF virtual camera / DirectShow — and
  whether the installer registers it), Linux (v4l2loopback: bundled/DKMS/postinst? `scripts/setup-linux.sh`).
  Also audio: is a virtual mic needed/provided? List every gap as a task.
- **Feature gap list vs. the Pro/Free spec above** — what exists in code today, what is missing, ordered by
  launch priority (licensing, 10-second Pro preview, presets, LUTs, etc.).
- **Phased task list** with rough estimates, ending at "ready to submit/sign/release".

### 2. Design system — `docs/design/102-glass-design-system.md`
A restrained **glass (glassmorphism / Apple "Liquid Glass"-like)** system for the desktop dashboard and the
mobile app. It must NOT look like a generic AI-generated template: no purple-to-pink gradients, no neon glow
everywhere, no emoji icons, no random blobs. Think pro camera tool (Final Cut / Halide / Camo-grade): dark
neutral base, real translucency with backdrop blur over the live camera image, one accent color, precise
typography (SF Pro / Inter), 8-pt grid, clear states. Include tokens (colors with hex, blur radii, glass
fill/stroke opacities, radii, shadows, type scale, spacing, motion durations/easing) and component specs
(sidebar, control panel, slider, segmented control, toggle, Pro badge + 10-s preview countdown, upgrade sheet,
connection status, device list). Platform notes for iOS (native feel, SF Symbols) and Android (Material 3
structure with the glass skin). Also write the tokens as `docs/design/tokens.json`.

### 3. Mobile concept images (imagination only — do NOT change mobile code)
Generate with your image model (Nano Banana 3). Phone-screen mockups, realistic device frames, consistent with
the design system. Save PNGs to `docs/design/mockups/mobile/`:
- `ios-01-connect.png` — home/connect (USB/Wi-Fi status, pairing code or QR, big Start button)
- `ios-02-live.png` — live camera view with glass overlay controls (lens switcher, resolution, status)
- `ios-03-settings.png` — settings (resolution/fps, lens, stabilization, battery saver, about) — no buy buttons
- `android-01-connect.png`, `android-02-live.png`, `android-03-settings.png` — same screens, Android idiom
Re-generate any image with garbled text, wrong layout, or obvious AI artifacts. All UI text in English.

### 4. Desktop — real implementation + real screenshots
Restyle the actual desktop dashboard UI (find where the dashboard HTML/CSS/React lives — server/packages) to
the glass design system. Keep all existing functionality working; this is a visual redesign, not a rewrite.
Include the Pro-locked controls with the 10-s preview + upgrade sheet UI (UI only is fine if licensing isn't
wired yet — note it in the plan).
Then run the REAL app (server + Electron, see `docs/08-running.md`) and take real screenshots with
Playwright/Electron capture (not generated images). Save to `docs/design/screenshots/desktop/`:
- `01-dashboard.png` (main view with camera preview — use a test pattern/static image if no phone is
  connected), `02-pro-controls.png`, `03-upgrade-sheet.png`, `04-settings.png`.
Optionally also one Nano Banana concept of the desktop (`docs/design/mockups/desktop-concept.png`) for
comparison — clearly labeled concept.

### 5. Review page
`docs/design/REVIEW.md` — embeds every image (relative paths) with one line under each, plus the plan's
top-5 decisions, so Mohamed can approve/reject in one read.

## Checks before you finish
- `git -C <worktree> status` clean after committing; commits are on `feat/glass-redesign` only.
- Desktop app still launches and shows the dashboard; existing tests/build (if any in package.json) pass.
- Every PNG listed above exists and opens (`file *.png`), sizes reasonable (< 3 MB each).
- No secrets, keys or tokens in any file.
- Final message: list of files produced, the desktop-shell decision in one sentence, and any blocker.
