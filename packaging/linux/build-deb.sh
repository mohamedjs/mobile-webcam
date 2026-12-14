#!/usr/bin/env bash
# Package Webcamo as a self-contained .deb and .tar.gz for Linux.
#   packaging/linux/build-deb.sh 0.1.0 [amd64]
set -euo pipefail
VERSION="${1:-0.1.0}"
ARCH="${2:-amd64}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
DIST="$ROOT/dist/webcamo"

rm -rf "$DIST"
mkdir -p "$DIST/static"
cp "$ROOT/server/dist/webcamo-bundle.cjs" "$DIST/webcamo-bundle.cjs"
cp -r "$ROOT/server/dist/static/." "$DIST/static/"
cat <<'EOF' > "$DIST/webcamo"
#!/usr/bin/env bash
DIR="$(cd "$(dirname "$(readlink -f "$0" 2>/dev/null || echo "$0")")" && pwd)"
exec node "$DIR/webcamo-bundle.cjs" "$@"
EOF
chmod +x "$DIST/webcamo"

PKG="$(mktemp -d)/webcamo_${VERSION}_${ARCH}"
mkdir -p "$PKG/DEBIAN" "$PKG/opt" "$PKG/usr/bin" "$PKG/usr/share/applications" \
         "$PKG/usr/share/icons/hicolor/512x512/apps" "$PKG/usr/lib/systemd/user" \
         "$PKG/usr/share/doc/webcamo" \
         "$PKG/etc/modprobe.d" "$PKG/etc/modules-load.d" "$PKG/etc/udev/rules.d"

cp -a "$DIST" "$PKG/opt/webcamo"
ln -s /opt/webcamo/webcamo "$PKG/usr/bin/webcamo"
install -m644 "$HERE/webcamo.desktop" "$PKG/usr/share/applications/webcamo.desktop"
install -m644 "$HERE/webcamo.service" "$PKG/usr/lib/systemd/user/webcamo.service"
install -m644 "$ROOT/desktop/build/linux/webcamo-v4l2loopback.conf" "$PKG/etc/modprobe.d/webcamo.conf"
install -m644 "$ROOT/desktop/build/linux/webcamo-modules-load.conf" "$PKG/etc/modules-load.d/webcamo.conf"
install -m644 "$ROOT/desktop/build/linux/99-webcamo-v4l2.rules" "$PKG/etc/udev/rules.d/99-webcamo-v4l2.rules"
[ -f "$ROOT/packaging/icons/webcamo.png" ] && install -m644 "$ROOT/packaging/icons/webcamo.png" "$PKG/usr/share/icons/hicolor/512x512/apps/webcamo.png"

SIZE="$(du -sk "$PKG" | cut -f1)"
cat > "$PKG/DEBIAN/control" <<CONTROL
Package: webcamo
Version: $VERSION
Section: video
Priority: optional
Architecture: $ARCH
Installed-Size: $SIZE
Maintainer: Mohamed <mohamed@tripklik.com>
Homepage: https://github.com/mohamedjs/mobile-webcam
Depends: ffmpeg, v4l2loopback-dkms, v4l2loopback-utils, usbmuxd, libusbmuxd-tools, adb, nodejs (>= 20.0.0)
Description: Turn your iPhone or Android phone into a studio webcam over USB
 Webcamo streams pristine 4K & 1080p60 video from your phone over USB cable
 into a native virtual webcam (/dev/video9) on Linux.
 Zero cloud, hardware H.264 fMP4 encoded, low latency, camera-only.
CONTROL

cat > "$PKG/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications || true
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q /usr/share/icons/hicolor || true
if [ ! -f /.dockerenv ] && [ ! -f /run/.containerenv ] && ! { [ -x /usr/bin/ischroot ] && /usr/bin/ischroot; }; then
  command -v udevadm >/dev/null && udevadm control --reload-rules && udevadm trigger --subsystem-match=video4linux || true
  if command -v modprobe >/dev/null; then
    CURRENT_LABEL="$(cat /sys/devices/virtual/video4linux/video9/name 2>/dev/null || true)"
    if [ "$CURRENT_LABEL" != "Mobile Webcam" ]; then
      modprobe -r v4l2loopback 2>/dev/null || true
      modprobe v4l2loopback 2>/dev/null || echo "webcamo: could not load v4l2loopback automatically (check UEFI Secure Boot / dkms autoinstall)" >&2
    fi
  fi
  [ -e /dev/video9 ] && command -v v4l2loopback-ctl >/dev/null && v4l2loopback-ctl set-caps "YUYV:1920x1080@30" /dev/video9 2>/dev/null || true
fi
for u in $(loginctl list-users --no-legend 2>/dev/null | awk '{print $2}'); do
  systemctl --user -M "$u@" daemon-reload 2>/dev/null || true
  if grep -qx "$u" /run/webcamo-was-running 2>/dev/null; then
    systemctl --user -M "$u@" start webcamo.service 2>/dev/null || true
  fi
done
rm -f /run/webcamo-was-running
echo "Webcamo is installed. Launch from your applications menu or run: webcamo"
POSTINST

cat > "$PKG/DEBIAN/postrm" <<'POSTRM'
#!/bin/sh
set -e
if [ ! -f /.dockerenv ] && [ ! -f /run/.containerenv ] && ! { [ -x /usr/bin/ischroot ] && /usr/bin/ischroot; }; then
  command -v udevadm >/dev/null && udevadm control --reload-rules || true
  command -v modprobe >/dev/null && modprobe -r v4l2loopback 2>/dev/null || true
fi
exit 0
POSTRM

chmod 755 "$PKG/DEBIAN/postrm"

cat > "$PKG/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
for u in $(loginctl list-users --no-legend 2>/dev/null | awk '{print $2}'); do
  if systemctl --user -M "$u@" is-active -q webcamo.service 2>/dev/null; then
    echo "$u" >> /run/webcamo-was-running
    systemctl --user -M "$u@" stop webcamo.service 2>/dev/null || true
  fi
done
exit 0
PRERM

chmod 755 "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/prerm"

mkdir -p "$ROOT/dist"
dpkg-deb --build --root-owner-group "$PKG" "$ROOT/dist/webcamo_${VERSION}_${ARCH}.deb"
echo "Built dist/webcamo_${VERSION}_${ARCH}.deb"

tar -czf "$ROOT/dist/webcamo-linux-x86_64-${VERSION}.tar.gz" -C "$ROOT/dist/webcamo" .
echo "Built dist/webcamo-linux-x86_64-${VERSION}.tar.gz"
