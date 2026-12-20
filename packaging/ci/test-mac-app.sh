#!/usr/bin/env bash
# Starts the packaged (unsigned) app with a fake iPhone and reads the picture
# from the frame feed. Only the app's own ffmpeg may be used.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
arch=$([ "$(uname -m)" = arm64 ] && echo mac-arm64 || echo mac)
rm -rf /Applications/Webcamo.app
cp -R "desktop/release/$arch/Webcamo.app" /Applications/
app=/Applications/Webcamo.app
ls "$app/Contents/Library/SystemExtensions" "$app/Contents/Resources/tools" "$app/Contents/Resources/native"
# macOS finds an extension only in a folder named after its bundle id. An
# unsigned app never gets far enough to show that, so check the name here.
for ext in "$app"/Contents/Library/SystemExtensions/*.systemextension; do
  id=$(plutil -extract CFBundleIdentifier raw "$ext/Contents/Info.plist")
  [ "$(basename "$ext")" = "$id.systemextension" ] || { echo "$(basename "$ext") must be named $id.systemextension" >&2; exit 1; }
done
clang++ -std=c++17 -O2 -o /tmp/feed-dump native/framefeed/*.cpp

node packaging/ci/fake-iphone.mjs 27515 & phone=$!
node packaging/ci/fake-android.mjs & android=$!
WEBCAMO_USBMUX=127.0.0.1:27515 PATH=/usr/bin:/bin "$app/Contents/MacOS/Webcamo" & pid=$!
trap 'kill $phone $android $pid 2>/dev/null || true' EXIT

state=
for _ in $(seq 40); do
  sleep 1
  state=$(curl -sf -m 3 http://127.0.0.1:47800/api/status | node -p 'JSON.parse(fs.readFileSync(0)).state' 2>/dev/null || true)
  [ "$state" = STREAMING ] && break
done
sleep 3
curl -s http://127.0.0.1:47800/api/status; echo
last=$(/tmp/feed-dump 47801 1280 720 30 3 | tail -1)
echo "$last"
log="$HOME/Library/Logs/Webcamo/webcamo-daemon.log"
grep 'camera extension' "$log" || true
if [ "$state" != STREAMING ] || ! node -e 'const f=JSON.parse(process.argv[1]); process.exit(f.standby||f.result!==1||f.u<170||f.v>100?1:0)' "$last"; then
  tail -60 "$log"
  echo "the phone's picture did not come out (state $state)" >&2
  exit 1
fi
ps -axo command | grep -q "^$app/Contents/Resources/tools/ffmpeg" || { echo 'not the bundled ffmpeg' >&2; exit 1; }

# Unplug the iPhone: the Android phone takes over, through the bundled adb.
kill "$phone"
seen=
for _ in $(seq 40); do
  sleep 1
  seen=$(curl -sf -m 3 http://127.0.0.1:47800/api/status | node -p 'const s = JSON.parse(fs.readFileSync(0)); `${s.device?.platform} ${s.state}`' 2>/dev/null || true)
  [ "$seen" = 'android STREAMING' ] && break
done
sleep 3
last=$(/tmp/feed-dump 47801 1280 720 30 3 | tail -1)
echo "$seen $last"
if [ "$seen" != 'android STREAMING' ] || ! node -e 'const f=JSON.parse(process.argv[1]); process.exit(f.standby||f.result!==1||f.u<170||f.v>100?1:0)' "$last"; then
  tail -60 "$log"
  echo "the Android phone's picture did not come out" >&2
  exit 1
fi
ps -axo command | grep "[a]db" || true
ps -axo command | grep -q "^$app/Contents/Resources/tools/adb\|^adb .*fork-server" || { echo 'the bundled adb is not running' >&2; exit 1; }

# Quitting must not leave anything behind.
osascript -e 'tell application "Webcamo" to quit' 2>/dev/null || kill "$pid"
for _ in $(seq 10); do pgrep -f "$app" >/dev/null || break; sleep 1; done
if pgrep -fl "$app" || pgrep -xl adb; then echo 'still running after quit' >&2; exit 1; fi
echo 'MAC APP: PASS'
