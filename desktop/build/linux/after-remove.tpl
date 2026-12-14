#!/bin/bash
set -e

if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}' || true
else
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
    if hash apparmor_status 2>/dev/null && apparmor_status --enabled >/dev/null 2>&1; then
        if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
            apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
        fi
    fi
    rm -f "$APPARMOR_PROFILE_DEST"
fi

IS_CONTAINER=0
if [ -f /.dockerenv ] || [ -f /run/.containerenv ] || { [ -x /usr/bin/ischroot ] && /usr/bin/ischroot; }; then
    IS_CONTAINER=1
fi

if [ "$IS_CONTAINER" -eq 0 ]; then
    if hash udevadm 2>/dev/null; then
        udevadm control --reload-rules >/dev/null 2>&1 || true
    fi
    if hash modprobe 2>/dev/null; then
        modprobe -r v4l2loopback >/dev/null 2>&1 || true
    fi
fi

exit 0
