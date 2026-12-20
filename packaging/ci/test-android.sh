#!/usr/bin/env bash
# The real Android app on an emulator, reached over adb by the real daemon: the
# picture must come out of the frame feed at the size and rate that was asked
# for. Usage: test-android.sh <apk>, with one emulator running.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
APK="$1"
PKG=com.mobilewebcam.app
OUT="${RUNNER_TEMP:-/tmp}/webcamo-android"
mkdir -p "$OUT"
export XDG_CONFIG_HOME="$OUT/config" XDG_DATA_HOME="$OUT/data" WEBCAMO_OUTPUT=feed

# A slow emulator's own launcher stops answering; its dialog would cover the app.
adb shell settings put global hide_error_dialogs 1
adb install -r "$APK"
adb shell pm grant $PKG android.permission.CAMERA
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS 2>/dev/null || true
adb logcat -c
adb shell am start -W -n "$(adb shell cmd package resolve-activity --brief $PKG | tail -1 | tr -d '\r')"

node server/dist/webcamo-bundle.cjs run --no-window > "$OUT/daemon.log" 2>&1 & daemon=$!
finish() {
  code=$?
  kill $daemon 2>/dev/null || true
  if [ $code -ne 0 ]; then
    adb exec-out screencap -p > "$OUT/screen.png" || true
    adb logcat -d -s webcam-server ReactNativeJS AndroidRuntime CameraService > "$OUT/logcat.txt" || true
    tail -80 "$OUT/logcat.txt"; grep -v '"level":30' "$OUT/daemon.log" | tail -30
  fi
}
trap finish EXIT

# Tap the button that starts the camera, found by its text.
for _ in $(seq 30); do
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
  at=$(adb exec-out cat /sdcard/ui.xml 2>/dev/null | node -e '
    const x = require("fs").readFileSync(0, "utf8");
    const n = [...x.matchAll(/<node [^>]*>/g)].map((m) => m[0]).find((m) => /(text|content-desc)="(Start|START)[^"]*"/.test(m));
    const b = n && /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n);
    if (b) console.log((+b[1] + +b[3]) >> 1, (+b[2] + +b[4]) >> 1);' || true)
  [ -n "$at" ] && break
  sleep 2
done
[ -n "${at:-}" ] || { echo 'no start button on the screen' >&2; exit 1; }
adb shell input tap $at

node packaging/ci/check-android.mjs
echo 'ANDROID APP: PASS'
