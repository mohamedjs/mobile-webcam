#!/usr/bin/env bash
# Build, embed com.webcamo.desktop.camera-extension.systemextension, sign, notarize, and verify the macOS DMG.
# Run on macOS with Xcode + Developer ID Application certificate in your Keychain (or CSC_LINK).
#
# Required env vars for signed + notarized release:
#   APPLE_TEAM_ID                (e.g. 575ZJY3Y9A)
#   APPLE_SIGN_IDENTITY          (e.g. "Developer ID Application: Your Name (TEAMID)")
#   WEBCAMO_MAC_PROVISIONING_PROFILE=/path/to/Webcamo_Developer_ID.provisionprofile
#   Either:
#     APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD
#   Or:
#     APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER
set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "error: mac-sign-and-notarize.sh must be run on macOS." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

echo "==> 1. Building shared, licensing, and server bundle"
npm ci
npm run build

echo "==> 2. Building universal com.webcamo.desktop.camera-extension.systemextension"
macos/build.sh

echo "==> 2b. The bundled ffmpeg and adb"
packaging/tools/build-ffmpeg.sh mac
packaging/tools/fetch-adb.sh mac

echo "==> 3. Packaging Electron macOS DMG with embedded CMIO extension"
cd "$ROOT/desktop"
npm ci
export WEBCAMO_REQUIRE_MAC_EXTENSION=1 WEBCAMO_REQUIRE_TOOLS=1
export CSC_NAME="${APPLE_SIGN_IDENTITY:-${CSC_NAME:-}}"
npx electron-builder --mac dmg --arm64 --x64 --publish never

echo "==> 4. Verifying signatures and Gatekeeper assessment"
for app in release/mac*/Webcamo.app; do
  [ -d "$app" ] || continue
  echo "Checking $app"
  codesign --verify --deep --strict --verbose=2 "$app"
  spctl --assess --type execute --verbose=4 "$app" || true
done

echo "==> Done. Artifacts in desktop/release/:"
ls -lh release/*.dmg
