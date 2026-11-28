#!/usr/bin/env bash
#
# Builds a self-contained WebAssembly atracdenc (atracdenc.js) from upstream
# sources. Runs INSIDE the emscripten/emsdk container (see build-in-docker.sh).
#
# Both atracdenc and libsndfile are LGPL-2.1; the produced atracdenc.js is a
# separate, replaceable module loaded at runtime, which keeps platinum-md's use
# within the LGPL. License texts are copied next to the artifact.
#
# Overridable pins (default to upstream so the encoder stays current):
#   ATRACDENC_REF   git ref of dcherednik/atracdenc        (default: master)
#   LIBSNDFILE_REF  git tag of libsndfile/libsndfile       (default: 1.2.2)
#
set -euo pipefail

ATRACDENC_REF="${ATRACDENC_REF:-master}"
LIBSNDFILE_REF="${LIBSNDFILE_REF:-1.2.2}"
WORK="/tmp/atracdenc-build"
OUT="/out"
JOBS="$(nproc)"

rm -rf "$WORK"
mkdir -p "$WORK" "$OUT"

echo "==> Building libsndfile ${LIBSNDFILE_REF} (static, WAV/PCM only) for wasm"
cd "$WORK"
git clone --depth 1 --branch "$LIBSNDFILE_REF" https://github.com/libsndfile/libsndfile.git
cd libsndfile
# Disable every optional codec/dependency - atracdenc only needs WAV/PCM I/O.
emcmake cmake -B build -G "Unix Makefiles" \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF \
  -DBUILD_PROGRAMS=OFF \
  -DBUILD_EXAMPLES=OFF \
  -DBUILD_TESTING=OFF \
  -DENABLE_EXTERNAL_LIBS=OFF \
  -DENABLE_MPEG=OFF \
  -DENABLE_CPACK=OFF \
  -DCMAKE_INSTALL_PREFIX="$WORK/sndfile-install"
emmake make -C build -j"$JOBS" install

echo "==> Building atracdenc ${ATRACDENC_REF} -> wasm (MODULARIZE, single file)"
cd "$WORK"
git clone --recursive https://github.com/dcherednik/atracdenc.git
cd atracdenc
git checkout "$ATRACDENC_REF"
git submodule update --init --recursive

# Emscripten link flags. We want a single self-contained .js (wasm embedded as
# base64 via SINGLE_FILE) exposing callMain + the in-memory FS, runnable from
# Node, a worker_thread, or a browser worker. main() is invoked manually.
# -g0 strips the DWARF debug info that upstream's CMakeLists force-adds (-g),
# and --closure 1 minifies the JS glue; together these shrink the artifact ~10x.
EMFLAGS="\
-Oz \
-g0 \
--closure 1 \
-sMODULARIZE=1 \
-sEXPORT_NAME=createAtracdenc \
-sSINGLE_FILE=1 \
-sALLOW_MEMORY_GROWTH=1 \
-sINVOKE_RUN=0 \
-sEXIT_RUNTIME=0 \
-sFORCE_FILESYSTEM=1 \
-sEXPORTED_RUNTIME_METHODS=callMain,FS \
-sEXPORTED_FUNCTIONS=_main \
-sENVIRONMENT=node,worker,web"

emcmake cmake . -B build \
  -DCMAKE_BUILD_TYPE=Release \
  -DATRACDENC_PCM_IO_BACKEND=libsndfile \
  -DLIBSNDFILE_INCLUDE_DIR="$WORK/sndfile-install/include" \
  -DSNDFILE_LIBRARY="$WORK/sndfile-install/lib/libsndfile.a" \
  -DCMAKE_EXE_LINKER_FLAGS="$EMFLAGS"
emmake make -C build -j"$JOBS" atracdenc

# The atracdenc target lives in the src/ subdirectory.
ATRACDENC_JS="$(find build -name 'atracdenc.js' -print -quit)"
if [ -z "$ATRACDENC_JS" ]; then
  echo "ERROR: atracdenc.js not produced" >&2
  exit 1
fi

cp "$ATRACDENC_JS" "$OUT/atracdenc.js"

# Record exact provenance for reproducibility / LGPL source-availability.
{
  echo "atracdenc  $(git -C "$WORK/atracdenc" rev-parse HEAD)  (ref ${ATRACDENC_REF})"
  echo "libsndfile ${LIBSNDFILE_REF}"
  echo "emscripten $(emcc --version | head -1)"
  echo "built      $(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "$OUT/BUILD_INFO.txt"

cp "$WORK/atracdenc/LICENSE" "$OUT/LICENSE.atracdenc"
cp "$WORK/libsndfile/COPYING" "$OUT/LICENSE.libsndfile"

echo "==> Done: $OUT/atracdenc.js ($(du -h "$OUT/atracdenc.js" | cut -f1))"
cat "$OUT/BUILD_INFO.txt"
