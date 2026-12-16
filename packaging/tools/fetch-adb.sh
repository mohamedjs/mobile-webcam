#!/usr/bin/env bash
# Takes adb, and only adb, out of Google's own platform-tools package for the
# Windows and macOS apps. Fixed version and checksum.
#
#   fetch-adb.sh win-x64 | mac
#
# adb is open source (Apache 2.0, with libusb under the LGPL 2.1). The Android
# SDK terms leave such parts to their own licences (section 3.4), which allow
# passing them on with the notices.
set -euo pipefail

VERSION=37.0.3
TARGET="${1:?target: win-x64 or mac}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="$ROOT/desktop/tools/$TARGET"
case "$TARGET" in
  win-x64) os=win sum=89d108360a3bf2924d3bea837239edaccc22fd6ff5befd3787c4348a9fe4f09d files='adb.exe AdbWinApi.dll AdbWinUsbApi.dll' ;;
  mac) os=darwin sum=df21339b9371fef9b19264404338dc686f59a88a1dce634b963da344909001d6 files='adb lib64/libc++.dylib' ;;
  *) echo "unknown target $TARGET" >&2; exit 1 ;;
esac
URL="https://dl.google.com/android/repository/platform-tools_r$VERSION-$os.zip"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/adb.zip" "$URL"
if command -v sha256sum >/dev/null; then got=$(sha256sum "$work/adb.zip"); else got=$(shasum -a 256 "$work/adb.zip"); fi
[ "${got%% *}" = "$sum" ] || { echo 'platform-tools checksum mismatch' >&2; exit 1; }
unzip -qo "$work/adb.zip" -d "$work"

mkdir -p "$OUT"
for f in $files; do
  mkdir -p "$(dirname "$OUT/$f")"
  cp "$work/platform-tools/$f" "$OUT/$f"
done
cp "$work/platform-tools/NOTICE.txt" "$OUT/adb-NOTICE.txt"
cat > "$OUT/adb-SOURCE.txt" <<TXT
adb $VERSION, part of the Android Open Source Project, unchanged from
$URL
Licences and notices: adb-NOTICE.txt (Apache License 2.0; libusb: GNU LGPL 2.1).
Source: https://android.googlesource.com/platform/packages/modules/adb
        https://android.googlesource.com/platform/external/libusb
It is a separate program; you may replace it with your own build.
TXT
ls -l "$OUT"
