#!/usr/bin/env bash
# Builds the small ffmpeg that ships inside the Windows and macOS apps, from the
# official source, LGPL only. It can do what FfmpegArgs.ts asks for and nothing
# else, so it is a few MB instead of a hundred.
#
#   build-ffmpeg.sh win-x64      on Linux, with mingw-w64 and nasm
#   build-ffmpeg.sh mac          on macOS, universal, with nasm
#   build-ffmpeg.sh linux-x64    for tests (Linux packages use the system's ffmpeg)
#
# Output: desktop/tools/<target>/ffmpeg[.exe] with its licence and how it was built.
set -euo pipefail

VERSION=8.1.4
SHA256=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
TARGET="${1:?target: win-x64, mac or linux-x64}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="${FFMPEG_WORK:-$ROOT/.cache/ffmpeg}"
OUT="$ROOT/desktop/tools/$TARGET"
URL="https://ffmpeg.org/releases/ffmpeg-$VERSION.tar.xz"

OPTIONS=(
  --disable-everything --disable-autodetect --disable-doc --disable-debug
  --disable-ffplay --disable-ffprobe --disable-avdevice
  --enable-protocol=http,tcp,pipe,file
  --enable-demuxer=mov,mjpeg,mpjpeg
  --enable-decoder=h264,hevc,mjpeg
  --enable-parser=h264,hevc,mjpeg
  --enable-encoder=rawvideo,wrapped_avframe
  --enable-muxer=rawvideo,null
  --enable-filter=scale,pad,format,null,hflip,vflip,transpose,lutyuv,vignette
)

mkdir -p "$WORK" "$OUT"
cd "$WORK"
[ -f "ffmpeg-$VERSION.tar.xz" ] || curl -fsSL -o "ffmpeg-$VERSION.tar.xz" "$URL"
if command -v sha256sum >/dev/null; then sum=$(sha256sum "ffmpeg-$VERSION.tar.xz"); else sum=$(shasum -a 256 "ffmpeg-$VERSION.tar.xz"); fi
[ "${sum%% *}" = "$SHA256" ] || { echo "ffmpeg source checksum mismatch" >&2; exit 1; }
[ -d "ffmpeg-$VERSION" ] || tar xf "ffmpeg-$VERSION.tar.xz"
jobs=$(getconf _NPROCESSORS_ONLN)

build() { # name, extra configure options...
  local dir="$WORK/build-$1"
  shift
  rm -rf "$dir" && mkdir -p "$dir" && cd "$dir"
  "$WORK/ffmpeg-$VERSION/configure" "${OPTIONS[@]}" "$@" || { tail -30 ffbuild/config.log >&2; exit 1; }
  make -j"$jobs" >make.log 2>&1 || { tail -40 make.log >&2; exit 1; }
}

case "$TARGET" in
  win-x64)
    build win-x64 --arch=x86_64 --target-os=mingw32 --cross-prefix=x86_64-w64-mingw32- --enable-cross-compile \
      --pkg-config=false --extra-ldflags='-static'
    cp ffmpeg.exe "$OUT/ffmpeg.exe"
    ;;
  mac)
    for arch in arm64 x86_64; do
      build "mac-$arch" --arch="$arch" --target-os=darwin --enable-cross-compile --cc="clang -arch $arch" \
        --extra-cflags='-mmacosx-version-min=13.0' --extra-ldflags='-mmacosx-version-min=13.0'
    done
    lipo -create -output "$OUT/ffmpeg" "$WORK/build-mac-arm64/ffmpeg" "$WORK/build-mac-x86_64/ffmpeg"
    ;;
  linux-x64)
    asm=(); command -v nasm >/dev/null || asm=(--disable-x86asm)
    build linux-x64 "${asm[@]}"
    cp ffmpeg "$OUT/ffmpeg"
    ;;
  *) echo "unknown target $TARGET" >&2; exit 1 ;;
esac

cp "$WORK/ffmpeg-$VERSION/COPYING.LGPLv2.1" "$OUT/ffmpeg-LICENSE.txt"
{
  echo "FFmpeg $VERSION, https://ffmpeg.org, under the GNU LGPL 2.1 or later (ffmpeg-LICENSE.txt)."
  echo "Unchanged source: $URL (sha256 $SHA256)"
  echo "configure ${OPTIONS[*]}"
  echo "It is a separate program; you may replace it with your own build."
} > "$OUT/ffmpeg-SOURCE.txt"
ls -l "$OUT"
