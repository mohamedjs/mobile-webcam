#!/bin/bash
set -e

if type update-alternatives >/dev/null 2>&1; then
    if [ -L '/usr/bin/${executable}' -a -e '/usr/bin/${executable}' -a "$(readlink '/usr/bin/${executable}')" != '/etc/alternatives/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
    update-alternatives --install '/usr/bin/${executable}' '${executable}' '/opt/${sanitizedProductName}/${executable}' 100 || ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
else
    ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
fi

if ! { [[ -L /proc/self/ns/user ]] && unshare --user true 2>/dev/null; }; then
    chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
else
    chmod 0755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
fi

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

# Install AppArmor profile on Ubuntu 24+ when supported.
if hash apparmor_status 2>/dev/null && apparmor_status --enabled >/dev/null 2>&1; then
    APPARMOR_PROFILE_SOURCE='/opt/${sanitizedProductName}/resources/apparmor-profile'
    APPARMOR_PROFILE_TARGET='/etc/apparmor.d/${executable}'
    if [ -f "$APPARMOR_PROFILE_SOURCE" ] && apparmor_parser --skip-kernel-load --debug "$APPARMOR_PROFILE_SOURCE" >/dev/null 2>&1; then
        cp -f "$APPARMOR_PROFILE_SOURCE" "$APPARMOR_PROFILE_TARGET"
        if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
            apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE_TARGET" || true
        fi
    fi
fi

# Activate Webcamo virtual camera (v4l2loopback on /dev/video9).
IS_CONTAINER=0
if [ -f /.dockerenv ] || [ -f /run/.containerenv ] || { [ -x /usr/bin/ischroot ] && /usr/bin/ischroot; }; then
    IS_CONTAINER=1
fi

if [ "$IS_CONTAINER" -eq 0 ]; then
    if hash udevadm 2>/dev/null; then
        udevadm control --reload-rules >/dev/null 2>&1 || true
        udevadm trigger --subsystem-match=video4linux >/dev/null 2>&1 || true
    fi

    if hash modprobe 2>/dev/null; then
        CURRENT_LABEL="$(cat /sys/devices/virtual/video4linux/video9/name 2>/dev/null || true)"
        if [ "$CURRENT_LABEL" != "Mobile Webcam" ]; then
            modprobe -r v4l2loopback >/dev/null 2>&1 || true
            if ! modprobe v4l2loopback 2>/dev/null; then
                echo "webcamo: could not load v4l2loopback kernel module automatically." >&2
                echo "webcamo: if UEFI Secure Boot is enabled, enroll the DKMS MOK key or run:" >&2
                echo "         sudo dkms autoinstall && sudo modprobe v4l2loopback" >&2
            fi
        fi
    fi

    if [ -e /dev/video9 ] && hash v4l2loopback-ctl 2>/dev/null; then
        v4l2loopback-ctl set-caps "YUYV:1920x1080@30" /dev/video9 >/dev/null 2>&1 || true
    fi
else
    echo "webcamo: container/chroot detected — skipping live modprobe/udev activation."
fi

exit 0
