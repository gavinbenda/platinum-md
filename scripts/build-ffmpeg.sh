#!/usr/bin/env bash
# Builds the audio-only ffmpeg that ships with Platinum-MD.
#
#   scripts/build-ffmpeg.sh <target> [work-dir]
#   targets: mac-arm64 mac-x64 linux-x64 linux-arm64 win-x64
#
# Output: resources/ffmpeg/<target>/ffmpeg (ffmpeg.exe on Windows), plus
# BUILD_INFO.txt recording the sources and configure line.
#
# Licence: LGPL-2.1-or-later. No --enable-gpl / --enable-nonfree, no video
# codecs; LAME (MP3 encoding) is LGPL too. Sources are pinned by SHA-256.
#
# Runs on: macOS (both mac targets, cross-compiling as needed), Linux (linux
# target matching the host, and win-x64 via mingw-w64). CI: .github/workflows/build.yml.
set -euo pipefail

# Default: this machine's own target
HOST_TARGET="$(node -p "require('$(cd "$(dirname "$0")/.." && pwd)/src/renderer/ffmpeg-path').targetName()" 2>/dev/null || true)"
TARGET="${1:-$HOST_TARGET}"
[ -n "$TARGET" ] || { echo "usage: build-ffmpeg.sh <mac-arm64|mac-x64|linux-x64|linux-arm64|win-x64> [work-dir]" >&2; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
WORK="${2:-$ROOT/.ffmpeg-build}"
OUT="$ROOT/resources/ffmpeg/$TARGET"

FFMPEG_VERSION=7.1.1
FFMPEG_SHA256=733984395e0dbbe5c046abda2dc49a5544e7e0e1e2366bba849222ae9e3a03b1
LAME_VERSION=3.100
LAME_SHA256=ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e

JOBS="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"
mkdir -p "$WORK/dl" "$OUT"

fetch () { # url file sha256
  if [ ! -f "$WORK/dl/$2" ]; then curl -fsSL --retry 3 -o "$WORK/dl/$2.part" "$1" && mv "$WORK/dl/$2.part" "$WORK/dl/$2"; fi
  echo "$3  $WORK/dl/$2" | shasum -a 256 -c - >/dev/null || { echo "checksum mismatch: $2" >&2; exit 1; }
}
fetch "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "ffmpeg-$FFMPEG_VERSION.tar.xz" "$FFMPEG_SHA256"
fetch "https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz" "lame-$LAME_VERSION.tar.gz" "$LAME_SHA256"

# Per-target toolchain
CROSS=()
LAME_HOST=()
EXE=""
CFLAGS_EXTRA=""
LDFLAGS_EXTRA=""
case "$TARGET" in
  mac-arm64|mac-x64)
    ARCH=$([ "$TARGET" = mac-arm64 ] && echo arm64 || echo x86_64)
    export MACOSX_DEPLOYMENT_TARGET=11.0
    CFLAGS_EXTRA="-arch $ARCH -mmacosx-version-min=11.0"
    CROSS=(--enable-cross-compile --arch="$ARCH" --target-os=darwin --cc="clang -arch $ARCH")
    LAME_HOST=(--host="$([ "$ARCH" = arm64 ] && echo aarch64 || echo x86_64)-apple-darwin")
    ;;
  linux-x64|linux-arm64)
    CFLAGS_EXTRA="-fPIC"
    ;;
  win-x64)
    PREFIX=x86_64-w64-mingw32
    CROSS=(--enable-cross-compile --arch=x86_64 --target-os=mingw32 --cross-prefix="$PREFIX-")
    LAME_HOST=(--host="$PREFIX")
    EXE=".exe"
    LDFLAGS_EXTRA="-static"
    ;;
  *) echo "unknown target $TARGET" >&2; exit 1 ;;
esac

BUILD="$WORK/$TARGET"
PREFIX_DIR="$BUILD/prefix"
rm -rf "$BUILD" && mkdir -p "$BUILD" "$PREFIX_DIR"

# LAME, static
tar -xzf "$WORK/dl/lame-$LAME_VERSION.tar.gz" -C "$BUILD"
( cd "$BUILD/lame-$LAME_VERSION"
  # 3.100's export list names a symbol that no longer exists
  sed -i.bak '/lame_init_old/d' include/libmp3lame.sym
  CFLAGS="-O2 $CFLAGS_EXTRA" ./configure --prefix="$PREFIX_DIR" --disable-shared --enable-static \
    --disable-frontend --disable-decoder --disable-gtktest --disable-dependency-tracking "${LAME_HOST[@]}" >/dev/null
  make -j"$JOBS" >/dev/null && make install >/dev/null )

# ffmpeg: only what the app uses. Decoders/demuxers cover the files people
# drop in (MP3, AAC/ALAC, FLAC, Vorbis/Opus, WAV/AIFF, WMA, APE, WavPack,
# TTA, DSD) plus MiniDisc downloads (ATRAC1 .aea, ATRAC3 in WAV, ATRAC3plus .oma).
DECODERS=mp3,mp3float,mp2,mp2float,aac,aac_fixed,aac_latm,alac,flac,vorbis,opus,wmav1,wmav2,wmapro,ape,wavpack,tta,\
dsd_lsbf,dsd_msbf,dsd_lsbf_planar,dsd_msbf_planar,atrac1,atrac3,atrac3al,atrac3p,atrac3pal,\
pcm_s8,pcm_u8,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be,pcm_alaw,pcm_mulaw,pcm_s16le_planar
DEMUXERS=mp3,aac,flac,ogg,wav,w64,aiff,mov,matroska,asf,ape,wv,tta,dsf,iff,aea,oma,caf,pcm_s16le
tar -xJf "$WORK/dl/ffmpeg-$FFMPEG_VERSION.tar.xz" -C "$BUILD"
cd "$BUILD/ffmpeg-$FFMPEG_VERSION"
CONFIGURE=(
  --prefix="$PREFIX_DIR"
  --disable-everything --disable-autodetect --disable-doc --disable-debug
  --disable-ffplay --disable-ffprobe --disable-network --disable-x86asm
  --disable-avdevice --disable-swscale --disable-postproc
  --enable-static --disable-shared --enable-small
  --enable-avformat --enable-avcodec --enable-swresample --enable-avfilter
  --enable-libmp3lame
  --enable-protocol=file,pipe
  --enable-decoder="$DECODERS"
  --enable-demuxer="$DEMUXERS"
  --enable-parser=mpegaudio,aac,aac_latm,flac,vorbis,opus
  --enable-encoder=pcm_s16le,flac,libmp3lame
  --enable-muxer=wav,flac,mp3
  --enable-filter=aresample,aformat,anull,abuffer,abuffersink,atrim,asetnsamples
  --extra-cflags="-I$PREFIX_DIR/include $CFLAGS_EXTRA"
  --extra-ldflags="-L$PREFIX_DIR/lib $CFLAGS_EXTRA $LDFLAGS_EXTRA"
  --pkg-config-flags=--static
  "${CROSS[@]}"
)
./configure "${CONFIGURE[@]}" >/dev/null || { tail -30 ffbuild/config.log >&2; exit 1; }
make -j"$JOBS" >/dev/null
cp "ffmpeg$EXE" "$OUT/ffmpeg$EXE"
# Their licences travel with the binary (and into THIRD_PARTY_NOTICES.txt)
cp COPYING.LGPLv2.1 "$OUT/LICENSE.ffmpeg.txt"
cp "$BUILD/lame-$LAME_VERSION/COPYING" "$OUT/LICENSE.lame.txt"
case "$TARGET" in win-*) ;; *) strip "$OUT/ffmpeg" 2>/dev/null || true ;; esac

{
  echo "ffmpeg $FFMPEG_VERSION  https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz  sha256 $FFMPEG_SHA256"
  echo "lame   $LAME_VERSION    https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz  sha256 $LAME_SHA256"
  echo "target $TARGET"
  echo "licence LGPL-2.1-or-later (ffmpeg without --enable-gpl/--enable-nonfree; LAME is LGPL-2.0-or-later)"
  echo "configure ${CONFIGURE[*]}"
  echo "built $(date -u +%Y-%m-%dT%H:%M:%SZ) by scripts/build-ffmpeg.sh"
} > "$OUT/BUILD_INFO.txt"
echo "built $OUT/ffmpeg$EXE"
