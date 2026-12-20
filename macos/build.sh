#!/usr/bin/env bash
# Builds what the macOS app carries besides Electron, universal, with the plain
# compilers (no Xcode project): the camera extension and the small module that
# asks macOS to switch it on. Output: macos/out/.
#
#   APPLE_TEAM_ID          the team; goes into the Mach service and group names
#   APPLE_SIGN_IDENTITY    "Developer ID Application: ..."; without it the result
#                          is signed ad hoc: it compiles and can be inspected,
#                          but macOS does not activate it
#   WEBCAMO_MAC_EXTENSION_PROFILE   Developer ID profile of the extension (optional)
#   WEBCAMO_VERSION        version shown by macOS; it must grow with each release,
#                          or an update keeps the old extension
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

TEAM="${APPLE_TEAM_ID:-}"
IDENTITY="${APPLE_SIGN_IDENTITY:--}"
VERSION="${WEBCAMO_VERSION:-$(node -p 'require("../desktop/package.json").version')}"
PREFIX="${TEAM:+$TEAM.}"
MIN=13.0
OUT=out
# macOS finds the extension by its bundle id, so the folder must be named after it.
EXT="$OUT/com.webcamo.desktop.camera-extension.systemextension"
FEED=../native/framefeed
SDK="$(xcrun --sdk macosx --show-sdk-path)"
NODE_INCLUDE="${NODE_INCLUDE:-$(dirname "$(dirname "$(node -p 'fs.realpathSync(process.execPath)')")")/include/node}"

rm -rf "$OUT" && mkdir -p "$OUT/obj" "$EXT/Contents/MacOS"

for arch in arm64 x86_64; do
  target="$arch-apple-macos$MIN"
  clang++ -std=c++17 -O2 -Wall -Wextra -target "$target" -isysroot "$SDK" \
    -c "$FEED/framefeed.cpp" -o "$OUT/obj/framefeed-$arch.o"
  swiftc -O -swift-version 5 -whole-module-optimization -target "$target" -sdk "$SDK" \
    -module-name WebcamoExtension -import-objc-header WebcamoExtension/Bridging.h \
    WebcamoExtension/*.swift "$OUT/obj/framefeed-$arch.o" -lc++ \
    -o "$OUT/obj/WebcamoExtension-$arch"
  clang++ -std=c++17 -fobjc-arc -O2 -Wall -target "$target" -isysroot "$SDK" -I"$NODE_INCLUDE" \
    -bundle -undefined dynamic_lookup -framework Foundation -framework SystemExtensions \
    activator/activator.mm -o "$OUT/obj/activator-$arch.node"
done
lipo -create "$OUT"/obj/WebcamoExtension-{arm64,x86_64} -output "$EXT/Contents/MacOS/WebcamoExtension"
lipo -create "$OUT"/obj/activator-{arm64,x86_64}.node -output "$OUT/activator.node"

fill() { sed -e "s/\$(TeamIdentifierPrefix)/$PREFIX/g" -e "s/\$(VERSION)/$VERSION/g" "$1"; }
fill WebcamoExtension/Info.plist > "$EXT/Contents/Info.plist"
fill WebcamoExtension/WebcamoExtension.entitlements > "$OUT/WebcamoExtension.entitlements"
plutil -lint "$EXT/Contents/Info.plist" "$OUT/WebcamoExtension.entitlements"
[ -z "${WEBCAMO_MAC_EXTENSION_PROFILE:-}" ] || cp "$WEBCAMO_MAC_EXTENSION_PROFILE" "$EXT/Contents/embedded.provisionprofile"

timestamp=--timestamp
[ "$IDENTITY" = - ] && timestamp=--timestamp=none
codesign --force --options runtime "$timestamp" --entitlements "$OUT/WebcamoExtension.entitlements" --sign "$IDENTITY" "$EXT"
codesign --force --options runtime "$timestamp" --sign "$IDENTITY" "$OUT/activator.node"
codesign --verify --strict "$EXT"
rm -rf "$OUT/obj"
echo "Built $(pwd)/$EXT ($VERSION, $([ "$IDENTITY" = - ] && echo 'ad hoc, cannot be activated' || echo "$IDENTITY"))"
