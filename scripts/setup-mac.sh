#!/usr/bin/env bash
# One-command macOS build script for Webcamo (Electron app + CoreMediaIO camera extension).
#
# Modes:
#   Default (no APPLE_* env vars set):
#     Builds an UNSIGNED local DMG for testing (embeds bundled ffmpeg, adb, and
#     ad-hoc signed com.webcamo.desktop.camera-extension.systemextension). macOS will NOT activate the
#     camera extension without a Developer ID signature.
#
#   Signed & notarized release (APPLE_* env vars set per docs/design/MACOS-BUILD-CHECKLIST.md):
#     Delegates to desktop/scripts/mac-sign-and-notarize.sh after checking/installing
#     local build prerequisites.
#
# Optional env vars:
#   WEBCAMO_REBUILD_TOOLS=1   Force rebuilding bundled ffmpeg and re-fetching adb
set -euo pipefail

say()  { printf '\033[36m==>\033[0m %s\n' "$1"; }
warn() { printf '\033[33m[!]\033[0m %s\n' "$1"; }
err()  { printf '\033[31m[x]\033[0m %s\n' "$1" >&2; }

if [ "$(uname -s)" != "Darwin" ]; then
  err "scripts/setup-mac.sh must be run on macOS."
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# 1. Check macOS version (CoreMediaIO camera extensions require macOS 13+)
MACOS_VER="$(sw_vers -productVersion)"
MACOS_MAJOR="${MACOS_VER%%.*}"
if [ "$MACOS_MAJOR" -lt 13 ]; then
  warn "macOS $MACOS_VER detected. Webcamo's CoreMediaIO camera extension requires macOS 13 or later."
fi

# 2. Check Xcode / Command Line Tools
say "Checking Xcode Command Line Tools..."
if ! xcode-select -p >/dev/null 2>&1 \
   || ! xcrun --sdk macosx --show-sdk-path >/dev/null 2>&1 \
   || ! command -v clang++ >/dev/null 2>&1 \
   || ! command -v swiftc >/dev/null 2>&1 \
   || ! command -v lipo >/dev/null 2>&1; then
  err "Xcode Command Line Tools (clang++, swiftc, lipo, macOS SDK) are required."
  err "Install them with:  xcode-select --install"
  err "Or install Xcode from the App Store, then re-run ./scripts/setup-mac.sh"
  exit 1
fi

# 3. Ensure Node >= 22 and nasm (via Homebrew if missing)
if ! command -v brew >/dev/null 2>&1; then
  for brew_bin in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [ -x "$brew_bin" ]; then
      eval "$("$brew_bin" shellenv)"
      break
    fi
  done
fi

ensure_brew() {
  if ! command -v brew >/dev/null 2>&1; then
    err "Homebrew is required to install missing build tools ($1)."
    err "Install Homebrew from https://brew.sh/ and re-run ./scripts/setup-mac.sh"
    exit 1
  fi
}

node_is_22_plus() {
  command -v node >/dev/null 2>&1 \
    && command -v npm >/dev/null 2>&1 \
    && [ "$(node -p 'parseInt(process.versions.node.split(".")[0], 10)' 2>/dev/null || echo 0)" -ge 22 ]
}

say "Checking Node.js (>= 22) and nasm..."
if ! node_is_22_plus; then
  # Pick up keg-only Homebrew node@22 if already installed
  if command -v brew >/dev/null 2>&1; then
    NODE22_PREFIX="$(brew --prefix node@22 2>/dev/null || true)"
    if [ -n "$NODE22_PREFIX" ] && [ -x "$NODE22_PREFIX/bin/node" ]; then
      export PATH="$NODE22_PREFIX/bin:$PATH"
    fi
  fi
fi

BREW_MISSING=()
if ! node_is_22_plus; then
  BREW_MISSING+=(node@22)
fi
if ! command -v nasm >/dev/null 2>&1; then
  BREW_MISSING+=(nasm)
fi

if [ "${#BREW_MISSING[@]}" -gt 0 ]; then
  ensure_brew "${BREW_MISSING[*]}"
  say "Installing missing build tools via Homebrew: ${BREW_MISSING[*]}"
  brew install "${BREW_MISSING[@]}"
  if ! node_is_22_plus; then
    NODE22_PREFIX="$(brew --prefix node@22)"
    export PATH="$NODE22_PREFIX/bin:$PATH"
  fi
fi

if ! node_is_22_plus; then
  err "Node.js 22+ is still not available on PATH after installation."
  exit 1
fi
say "Using Node $(node -v), npm $(npm -v), nasm $(nasm -v | head -1)"

# 4. Detect signed vs unsigned mode
HAS_ANY_APPLE_VAR=0
if [ -n "${APPLE_TEAM_ID:-}${APPLE_SIGN_IDENTITY:-}${WEBCAMO_MAC_PROVISIONING_PROFILE:-}${WEBCAMO_MAC_EXTENSION_PROFILE:-}${APPLE_ID:-}${APPLE_APP_SPECIFIC_PASSWORD:-}${APPLE_API_KEY:-}${APPLE_API_KEY_ID:-}${APPLE_API_ISSUER:-}" ]; then
  HAS_ANY_APPLE_VAR=1
fi

if [ "$HAS_ANY_APPLE_VAR" -eq 1 ]; then
  say "Apple signing environment variables detected — running signed release build."
  MISSING_VARS=()
  [ -n "${APPLE_TEAM_ID:-}" ] || MISSING_VARS+=(APPLE_TEAM_ID)
  [ -n "${APPLE_SIGN_IDENTITY:-}" ] || MISSING_VARS+=(APPLE_SIGN_IDENTITY)
  [ -n "${WEBCAMO_MAC_PROVISIONING_PROFILE:-}" ] || MISSING_VARS+=(WEBCAMO_MAC_PROVISIONING_PROFILE)

  if [ "${#MISSING_VARS[@]}" -gt 0 ]; then
    err "Incomplete signing environment. Missing: ${MISSING_VARS[*]}"
    err "See docs/design/MACOS-BUILD-CHECKLIST.md for the required variables, or unset APPLE_* vars for an unsigned local test build."
    exit 1
  fi

  if [ ! -f "$WEBCAMO_MAC_PROVISIONING_PROFILE" ]; then
    err "Provisioning profile not found: $WEBCAMO_MAC_PROVISIONING_PROFILE"
    exit 1
  fi
  if [ -n "${WEBCAMO_MAC_EXTENSION_PROFILE:-}" ] && [ ! -f "$WEBCAMO_MAC_EXTENSION_PROFILE" ]; then
    err "Extension provisioning profile not found: $WEBCAMO_MAC_EXTENSION_PROFILE"
    exit 1
  fi

  HAS_APPLE_ID=0
  if [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_APP_SPECIFIC_PASSWORD:-}" ]; then
    HAS_APPLE_ID=1
  fi
  HAS_API_KEY=0
  if [ -n "${APPLE_API_KEY:-}" ] && [ -n "${APPLE_API_KEY_ID:-}" ] && [ -n "${APPLE_API_ISSUER:-}" ]; then
    HAS_API_KEY=1
  fi

  if [ "$HAS_APPLE_ID" -eq 0 ] && [ "$HAS_API_KEY" -eq 0 ]; then
    warn "No notarization credentials set (APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD, or APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER)."
    warn "The app will be signed with Developer ID, but NOT notarized."
  elif ! xcrun notarytool --version >/dev/null 2>&1; then
    err "xcrun notarytool is required for notarization. Install Xcode or updated Command Line Tools."
    exit 1
  fi

  "$ROOT/desktop/scripts/mac-sign-and-notarize.sh"

  echo
  say "Signed build complete! Next steps:"
  say "  1. Open the DMG in desktop/release/ and drag Webcamo.app into /Applications."
  say "  2. Launch Webcamo from /Applications (macOS refuses system extensions from other folders)."
  say "  3. Approve the camera extension in: System Settings -> General -> Login Items & Extensions -> Camera Extensions -> Webcamo."
  say "  4. Verify activation:  systemextensionsctl list   (should show [activated enabled])."
  exit 0
fi

# 5. Unsigned local build for testing
warn "No APPLE_* signing variables set — building an UNSIGNED local DMG for testing."
warn "The CoreMediaIO camera extension will NOT load in FaceTime/Zoom/Meet/OBS without a Developer ID signature."

say "1/4 Installing dependencies and building server bundle..."
npm ci
npm run build

say "2/4 Building universal CoreMediaIO camera extension and activator (ad hoc signed)..."
macos/build.sh

say "3/4 Preparing bundled ffmpeg and adb..."
if [ ! -x "$ROOT/desktop/tools/mac/ffmpeg" ] || [ "${WEBCAMO_REBUILD_TOOLS:-0}" = "1" ]; then
  packaging/tools/build-ffmpeg.sh mac
else
  say "Using existing desktop/tools/mac/ffmpeg (set WEBCAMO_REBUILD_TOOLS=1 to rebuild)."
fi
if [ ! -x "$ROOT/desktop/tools/mac/adb" ] || [ "${WEBCAMO_REBUILD_TOOLS:-0}" = "1" ]; then
  packaging/tools/fetch-adb.sh mac
else
  say "Using existing desktop/tools/mac/adb (set WEBCAMO_REBUILD_TOOLS=1 to re-fetch)."
fi

say "4/4 Packaging unsigned Electron macOS DMG..."
(
  cd "$ROOT/desktop"
  npm ci
  export CSC_IDENTITY_AUTO_DISCOVERY=false
  export WEBCAMO_REQUIRE_MAC_EXTENSION=1
  export WEBCAMO_REQUIRE_TOOLS=1
  npm run dist -- --mac dmg --publish never
)

echo
say "Unsigned macOS build complete! Artifacts in desktop/release/:"
ls -lh "$ROOT"/desktop/release/*.dmg
echo
warn "UNSIGNED LOCAL BUILD — FOR TESTING ONLY:"
warn "  - The app launches and bundles ffmpeg + adb + com.webcamo.desktop.camera-extension.systemextension."
warn "  - macOS will NOT activate the camera extension without a Developer ID signature,"
warn "    so Webcamo will NOT appear as a webcam in FaceTime, Zoom, Google Meet, or OBS."
warn "  - For a signed + notarized build that enables the system camera:"
warn "    1. Follow docs/design/MACOS-BUILD-CHECKLIST.md"
warn "    2. Export APPLE_TEAM_ID, APPLE_SIGN_IDENTITY, WEBCAMO_MAC_PROVISIONING_PROFILE,"
warn "       and your Apple notarization env vars"
warn "    3. Re-run ./scripts/setup-mac.sh"
