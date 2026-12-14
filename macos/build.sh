#!/usr/bin/env bash
# Builds the macOS app + camera extension.
#
#   ./build.sh          signed build (needs the Apple ID / team set up in Xcode)
#   ./build.sh nosign   compile-only, cannot be installed — for checking code
set -euo pipefail

cd "$(dirname "$0")"
export LANG=en_US.UTF-8

# The xcodeproj gem ships with CocoaPods; no separate gem install needed.
GEMS=$(ls -d /opt/homebrew/Cellar/cocoapods/*/libexec/gems | head -1)
RUBYLIB=$(ls -d "$GEMS"/xcodeproj-*/lib "$GEMS"/claide-*/lib "$GEMS"/colored2-*/lib \
                "$GEMS"/nanaimo-*/lib "$GEMS"/CFPropertyList-*/lib "$GEMS"/atomos-*/lib \
                "$GEMS"/activesupport-*/lib 2>/dev/null | tr '\n' ':')
RUBYLIB="$RUBYLIB" /usr/bin/ruby generate_project.rb

if [ "${1:-}" = "nosign" ]; then
  exec xcodebuild -project Webcamo.xcodeproj -scheme Webcamo -configuration Release \
    -derivedDataPath build \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build
fi

if [ "${1:-}" = "extension" ]; then
  # Builds universal (arm64 + x86_64) WebcamoExtension.systemextension for embedding
  # inside the Electron desktop/release/mac*/Webcamo.app bundle.
  SIGN_ARGS=()
  if [ -n "${APPLE_SIGN_IDENTITY:-}" ]; then
    SIGN_ARGS+=("CODE_SIGN_STYLE=Manual" "CODE_SIGN_IDENTITY=${APPLE_SIGN_IDENTITY}")
  else
    SIGN_ARGS+=("-allowProvisioningUpdates")
  fi
  if [ -n "${APPLE_TEAM_ID:-}" ]; then
    SIGN_ARGS+=("DEVELOPMENT_TEAM=${APPLE_TEAM_ID}")
  fi
  xcodebuild -project Webcamo.xcodeproj -target WebcamoExtension -configuration Release \
    -derivedDataPath build ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO \
    "${SIGN_ARGS[@]}" build
  echo "Built extension: $(pwd)/build/Build/Products/Release/WebcamoExtension.systemextension"
  exit 0
fi

xcodebuild -project Webcamo.xcodeproj -scheme Webcamo -configuration Release \
  -derivedDataPath build -allowProvisioningUpdates build

echo
echo "Built: $(pwd)/build/Build/Products/Release/Webcamo.app"
echo "Install it, then run it from /Applications — macOS refuses to activate a"
echo "system extension from anywhere else:"
echo "  cp -R build/Build/Products/Release/Webcamo.app /Applications/"
echo "  open /Applications/Webcamo.app"
