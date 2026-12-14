# 102 — Webcamo Glass Design System

> Visual, material, typographic, and interaction specification for **Webcamo** (Desktop Electron Dashboard, iOS Companion, and Android Companion). Machine-readable tokens live in [`tokens.json`](./tokens.json).

---

## 1. Design Philosophy

Webcamo is a **precision optical instrument**, not a generic SaaS dashboard. Every surface exists to frame the live camera image and make optical decisions (lens, exposure, color, depth) immediate and legible.

### Core Principles
1. **Camera-First Hierarchy:** The live video feed is the hero. Controls float in restrained translucent glass surfaces that borrow subtle color and luminance from the frame behind them without ever obscuring legibility.
2. **Physical Liquid Glass, Not Muddy Blur:** Surfaces combine a low-opacity neutral tint, high-saturation backdrop blur (`20–40px`), a crisp `1px` outer rim, and a `1px` top inner specular highlight (`inset 0 1px 0 rgba(255, 255, 255, 0.10)`).
3. **One Accent Color:** **Optical Amber (`#F0A500` dark / `#C48300` light)** — inspired by Leica brass, cinema focus peaking, and Halide's manual dials. Standard selections use luminous neutral glass; amber is reserved for active optical state, primary actions, focus reticle, and the `PRO` mark.
4. **Strict Anti-Slop Guardrails:**
   - **Never** use purple-to-pink or cyan-to-magenta gradients.
   - **Never** use neon outer glows or floating decorative background blobs.
   - **Never** use emoji icons in UI controls — use crisp 1.5px stroke monochrome SVG icons (SF Symbols on iOS, Material Symbols on Android, Lucide-style geometric SVGs on desktop).
   - **Never** show requested camera values in place of measured telemetry; display real `tabular-nums` readouts distinctly.

---

## 2. Color & Material Tokens

### 2.1 Dark Theme ("Obsidian Glass" — Default)

| Token | Value | Usage |
|---|---|---|
| `color.bg.canvas` | `#090A0D` | Root window background (pure warm-neutral obsidian) |
| `color.bg.stage` | `#0E1014` | Camera viewport well behind the video frame |
| `color.bg.elevated` | `#15181E` | Solid fallback surfaces when backdrop-filter is unavailable |
| `color.glass.surface` | `rgba(22, 24, 30, 0.62)` | Sidebar, inspector cards, telemetry tiles |
| `color.glass.elevated` | `rgba(32, 35, 43, 0.72)` | Hovered cards, popovers, dropdown menus, active pills |
| `color.glass.hud` | `rgba(12, 14, 18, 0.56)` | Floating HUD overlays directly over live video |
| `color.glass.sheet` | `rgba(18, 20, 26, 0.86)` | Upgrade sheet, settings modal |
| `color.glass.input` | `rgba(255, 255, 255, 0.05)` | Selects, text inputs, slider tracks, segmented wells |
| `color.glass.stroke` | `rgba(255, 255, 255, 0.09)` | Standard 1px glass border |
| `color.glass.strokeStrong` | `rgba(255, 255, 255, 0.16)` | Focused controls, HUD pills over video, modal rim |
| `color.glass.specular` | `rgba(255, 255, 255, 0.11)` | Top 1px inset highlight simulating bevel refraction |
| `color.text.primary` | `#F4F5F7` | Primary labels, active metrics, headings |
| `color.text.secondary` | `#9CA3AF` | Control labels, secondary metadata |
| `color.text.tertiary` | `#666D7A` | Section headers, units, inactive hints |
| `color.accent.primary` | `#F0A500` | Optical Amber — primary buttons, active slider fill, focus reticle, Pro badge |
| `color.accent.hover` | `#FFB619` | Hover state for primary CTA |
| `color.accent.subtle` | `rgba(240, 165, 0, 0.14)` | Active Pro pill fill, selected preset tint |
| `color.accent.stroke` | `rgba(240, 165, 0, 0.36)` | Pro badge rim, active optical focus ring |
| `color.semantic.live` | `#FF453A` | Tally red — live stream indicator dot, Stop/Rec active state |
| `color.semantic.ok` | `#32D74B` | Connected USB/Wi-Fi indicator, virtual camera ready |
| `color.semantic.warn` | `#FF9F0A` | Thermal degradation, dropped frames caution |
| `color.semantic.danger` | `#FF453A` | Connection lost, error state |

### 2.2 Light Theme ("Frosted Studio")

| Token | Value | Usage |
|---|---|---|
| `color.bg.canvas` | `#EEF0F4` | Root window background |
| `color.bg.stage` | `#121418` | Camera stage stays dark even in light mode for accurate color judgment |
| `color.bg.elevated` | `#FFFFFF` | Solid fallback surface |
| `color.glass.surface` | `rgba(255, 255, 255, 0.68)` | Sidebar, inspector cards, telemetry tiles |
| `color.glass.elevated` | `rgba(255, 255, 255, 0.84)` | Hovered cards, active segmented thumb, dropdowns |
| `color.glass.hud` | `rgba(14, 16, 20, 0.60)` | Floating video HUD remains dark-frosted over camera imagery |
| `color.glass.sheet` | `rgba(248, 249, 251, 0.90)` | Upgrade sheet, settings modal |
| `color.glass.input` | `rgba(15, 17, 22, 0.05)` | Control tracks, input wells |
| `color.glass.stroke` | `rgba(15, 17, 22, 0.09)` | Hairline borders |
| `color.glass.strokeStrong` | `rgba(15, 17, 22, 0.16)` | Focused borders, modal edge |
| `color.glass.specular` | `rgba(255, 255, 255, 0.78)` | Top specular inset highlight |
| `color.text.primary` | `#111318` | Primary ink |
| `color.text.secondary` | `#525866` | Control labels |
| `color.text.tertiary` | `#7E8594` | Micro headings, muted metadata |
| `color.accent.primary` | `#C48300` | Deeper optical amber for WCAG AA contrast on light glass |
| `color.accent.hover` | `#A97000` | Hover state |
| `color.accent.subtle` | `rgba(196, 131, 0, 0.12)` | Soft tint |
| `color.accent.stroke` | `rgba(196, 131, 0, 0.34)` | Badge border |

### 2.3 Blur, Elevation & Specular Recipes

| Token | Backdrop Filter | Box Shadow (Dark) |
|---|---|---|
| `glass.blur.sm` | `blur(12px) saturate(140%)` | `inset 0 1px 0 rgba(255,255,255,0.08)` |
| `glass.blur.md` | `blur(24px) saturate(165%)` | `0 8px 24px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.10)` |
| `glass.blur.lg` | `blur(36px) saturate(180%)` | `0 20px 48px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.13)` |
| `glass.blur.hud` | `blur(20px) saturate(155%)` | `0 10px 28px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.15)` |

---

## 3. Typography

- **UI Sans:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Inter", system-ui, sans-serif`
- **Technical Mono (all live metrics, f-stops, ISO, shutter, Kelvin, fps, bitrate):** `"SF Mono", ui-monospace, "JetBrains Mono", Menlo, monospace` with `font-variant-numeric: tabular-nums`.

| Scale Token | Size | Line Height | Weight | Tracking | Usage |
|---|---|---|---|---|---|
| `type.micro` | `10px` | `14px` | `600` | `+0.08em` | Section headers (uppercase), `PRO` pills, badge tags |
| `type.caption` | `11px` | `15px` | `500` | `+0.01em` | Telemetry labels, helper copy, timestamps |
| `type.label` | `12px` | `16px` | `500` | `0` | Control labels, slider names, segmented options |
| `type.body` | `13px` | `19px` | `400` | `0` | Body copy, modal descriptions, list rows |
| `type.value` | `13px` | `18px` | `600` | `0` | Active numeric control readouts (`f/2.8`, `1.0×`, `8.0 Mbps`) |
| `type.title` | `15px` | `20px` | `600` | `-0.01em` | App brand mark, panel headings |
| `type.metric` | `18px` | `22px` | `600` | `-0.02em` | Telemetry stat card values (`60.0`, `1080p`, `94%`) |
| `type.hero` | `22px` | `28px` | `600` | `-0.025em` | Upgrade sheet headline ("Unlock Pro Forever") |

---

## 4. Layout, 8-pt Grid & Radii

- **Spacing Scale (8-pt base, 4-pt half step):** `space.1 = 4px`, `space.2 = 8px`, `space.3 = 12px`, `space.4 = 16px`, `space.5 = 20px`, `space.6 = 24px`, `space.8 = 32px`, `space.10 = 40px`, `space.12 = 48px`.
- **Desktop Layout Architecture:**
  - **Top Glass Bar (`52px`):** Brand + active device pill (USB/Wi-Fi + iOS/Android) + state badge on left; measured `RES · FPS` HUD, `Pro` status / upgrade button, primary `Start / Stop` button, `Settings`, `AR/EN`, and `Theme` controls on right.
  - **Left Inspector Rail (`328px`, collapsible on narrow screens):** Segmented tab switcher (`Camera`, `Pro Look`) keeping controls focused and scannable without endless scrolling.
  - **Main Camera Stage (`flex: 1`):** Edge-to-edge rounded (`20px`) optical viewfinder with floating translucent glass top-left live tally & resolution pill, floating bottom-center quick lens/action bar, interactive tap-to-focus reticle, and floating 10-second Pro Preview countdown pill when active.
  - **Bottom Measured Strip (`6-column` telemetry grid + compact collapsible Event Log):** Real measured FPS, actual resolution, bitrate, dropped frames/segments, thermal state, and phone battery.
- **Border Radii:** `radius.xs = 6px` (micro pills), `radius.sm = 8px` (buttons, inputs), `radius.md = 12px` (control cards, segmented well), `radius.lg = 16px` (floating HUD bar, popover), `radius.xl = 20px` (camera stage, upgrade modal), `radius.pill = 9999px` (toggles, status chips, lens dials).

---

## 5. Motion

| Token | Duration | Easing | Usage |
|---|---|---|---|
| `motion.fast` | `120ms` | `cubic-bezier(0.2, 0, 0, 1)` | Button hover, focus ring, toggle thumb |
| `motion.base` | `200ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | Tab switch, segmented thumb, card reveal, reticle fade |
| `motion.slow` | `320ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | Upgrade sheet enter/exit, 10-s preview banner slide |
| `motion.tally` | `1600ms` | `ease-in-out` | Subtle opacity pulse (`1.0 → 0.35 → 1.0`) on Live red dot only |

All transitions collapse to `0ms` under `@media (prefers-reduced-motion: reduce)`.

---

## 6. Component Specifications

### 6.1 Sidebar & Control Panel
- Rail width `328px`, `glass.surface` fill, `1px` right hairline (`glass.stroke`).
- Inside rail: grouped glass cards (`radius.md`, `12px` padding, `12px` gap) with `type.micro` uppercase section labels above each card.
- Tab strip (`Camera` · `Pro Look`) uses the Segmented Control pattern pinned at top of the sidebar so users reach any control in one click.

### 6.2 Precision Slider
- Track height `4px`, pill ends, `glass.input` background with `#F0A500` active fill from left (or from center `0` for bipolar controls like Exposure Bias `-2..+2 EV` and Warmth `-50..+50`).
- Thumb: `16px` circle, `#F4F5F7` fill, `1px` dark hairline shadow, scales to `1.12×` on active drag with subtle `4px` translucent halo (`rgba(240,165,0,0.22)`).
- Header row shows label (`type.label`) on left and live tabular mono value (`type.value`) on right. Double-clicking resets to default.

### 6.3 Segmented Control
- Track: `32px` height, `radius.sm + 2px` (`10px`), `3px` inset padding, `glass.input` fill, `1px` `glass.stroke`.
- Active segment: `glass.elevated` fill + top specular inset + crisp `text.primary` text. Pro-gated segments display a tiny inline amber dot or `PRO` tag.

### 6.4 Toggle Switch
- Dimensions `38px × 22px`, `radius.pill`.
- Off: `rgba(255, 255, 255, 0.14)` (dark) / `rgba(15, 17, 22, 0.14)` (light).
- On: `color.accent.primary` (`#F0A500`).
- Thumb: `18px` white sphere with subtle `0 1px 3px rgba(0,0,0,0.35)` shadow, slides `16px` in `120ms`.

### 6.5 Pro Badge & 10-Second Preview Countdown
- **Pro Badge:** Inline `18px` height pill (`radius.xs`), `color.accent.subtle` fill, `1px` `color.accent.stroke`, `type.micro` uppercase `PRO` in `color.accent.primary` (`#F0A500`). Never screams or flashes.
- **Locked Control Affordance:** Controls are visible and interactive (not dead greyed-out walls). Clicking any Pro control while on Free immediately starts the **10-second live Pro preview** so the user experiences the actual result before deciding.
- **10-Second Preview Countdown Pill:** Floats at bottom-center of the camera stage (`glass.hud`, `blur(20px)`, `radius.pill`, `1px` amber-tinted border):
  - `20px` SVG circular countdown ring draining smoothly from `10s → 0s` in `#F0A500`
  - Label: `Pro Preview · 8s — AI Blur & Film LUT`
  - Two inline compact buttons: `Unlock $30` (primary amber pill) and `End` (ghost)
  - When timer hits `0s`, preview reverts cleanly to Free settings (`720p30`, zero watermark ever) and presents the Upgrade Sheet.

### 6.6 Upgrade Sheet ("Unlock Pro Forever — $30 One-Time")
- Centered glass modal (`max-width: 520px`, `glass.sheet`, `blur(40px)`, `radius.xl`, `1px` `glass.strokeStrong`).
- Header: Crisp aperture mark + **Unlock Pro Forever** + **$30 one-time · No subscription · 2–3 devices**.
- Compact 2-column matrix comparing **Free (Forever)** (`720p30 · USB & Wi-Fi · Zero watermark ever`) vs **Pro ($30 One-Time)** (`1080p & 4K60 · AI Portrait Blur · Studio Lighting · LUTs & Color · Manual ISO/Shutter/Focus/WB · Lens Switch & Crop · Presets · Offline Ed25519 License`).
- Primary CTA: **Unlock Pro Forever — $30 One-Time** (`#F0A500` fill, `#090A0D` bold text — maximum contrast `9.8:1`).
- Secondary footer accordion: **"Already have a license key?"** expanding an inline offline Ed25519 license key field + **Activate Offline** button, plus **Continue with Free** dismiss link.

### 6.7 Connection Status & Device List
- **Connection Pill:** `glass.elevated`, `radius.pill`, left `7px` status dot (`ok` green = Streaming, `warn` amber = Tunneling/Ready, `danger` red = No Device), connection transport icon (USB cable or Wi-Fi waves), device name (`iPhone 16 Pro · iOS 26` or `Pixel 9 Pro · Android 15`).
- **Device List (popover / settings):** Lists discovered USB and Wi-Fi devices with platform chip (`iOS` / `Android`), transport badge (`USB · <2ms` vs `Wi-Fi`), battery %, and one-click switch.

---

## 7. Platform Notes (Mobile Companion — Free, Zero Purchase UI)

> **Store Compliance Rule:** Both iOS and Android companion apps are **100% free** and contain **zero** pricing, purchase buttons, upgrade sheets, or external checkout links. All licensing and Pro unlocks happen exclusively on the desktop app.

### 7.1 iOS (SwiftUI / Expo RN Native Feel)
- **Materials:** Map `glass.surface` → `.regularMaterial` (`UIBlurEffect.Style.systemThinMaterialDark`), `glass.hud` → `.ultraThinMaterial` dark with `0.5pt` `Color.white.opacity(0.14)` stroke.
- **Typography & Icons:** Native SF Pro Display / SF Pro Text + SF Mono (`monospacedDigit()`); exclusively **SF Symbols** (`cable.connector`, `wifi`, `camera.aperture`, `bolt.fill`, `gearshape`, `qrcode`, `battery.75`).
- **Layout Idioms:** Respect Dynamic Island (`safeAreaInsets.top`), bottom floating glass lens wheel (`0.5× · 1× · 3×`) with subtle haptic ticks (`UISelectionFeedbackGenerator`), iOS grouped inset list rows in Settings (`16pt` corner radius, `0.5pt` hairlines, native `UISwitch` tinted `#F0A500`).
- **Live Screen:** Full-bleed edge-to-edge camera preview, floating top pill (`LIVE · 1080p60 · USB`), right-edge compact translucent tool buttons (Torch, Flip, Lock Focus, Settings), bottom floating lens ring + glass Start/Stop shutter control. Camera-only (no audio controls).

### 7.2 Android (Material 3 Structure + Glass Skin)
- **Materials:** Android 12+ (`API 31+`) applies real `RenderEffect.createBlurEffect(24f, 24f, Shader.TileMode.CLAMP)` on floating HUD surfaces; Android 8–11 (`API 26–30`) falls back cleanly to `rgba(18, 20, 26, 0.86)` with identical `1dp` `rgba(255,255,255,0.12)` strokes.
- **Typography & Icons:** Roboto / Google Sans Flex with `fontFeatureSettings = "tnum"`; exclusively **Material Symbols Outlined** (`24dp`, weight `400`).
- **Layout Idioms:** Material 3 Top App Bar (`64dp` height), M3 tonal pill buttons (`20dp`–`28dp` corner radius) and M3 Switches (track `52×32dp` with active check icon in `#090A0D` over `#F0A500`), M3 Modal Bottom Sheet with centered `32×4dp` drag handle, full edge-to-edge gesture navigation bar insets.
- **Connection Screen:** Explicitly surfaces USB Debugging / ADB status alongside Wi-Fi QR pairing code (never shows iOS-only "Local Network permission" text).
