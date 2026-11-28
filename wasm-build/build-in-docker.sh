#!/usr/bin/env bash
#
# Host-side wrapper: builds the WASM atracdenc inside a pinned emscripten/emsdk
# container and drops the artifact into resources/atracdenc-wasm/.
#
# Usage:
#   ./wasm-build/build-in-docker.sh
#   ATRACDENC_REF=v1.0 LIBSNDFILE_REF=1.2.2 ./wasm-build/build-in-docker.sh
#
set -euo pipefail

EMSDK_IMAGE="${EMSDK_IMAGE:-emscripten/emsdk:3.1.74}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/.." && pwd)"
OUT_DIR="$REPO_ROOT/resources/atracdenc-wasm"

mkdir -p "$OUT_DIR"

docker run --rm \
  -v "$HERE:/build:ro" \
  -v "$OUT_DIR:/out" \
  -e ATRACDENC_REF="${ATRACDENC_REF:-master}" \
  -e LIBSNDFILE_REF="${LIBSNDFILE_REF:-1.2.2}" \
  "$EMSDK_IMAGE" \
  bash /build/build.sh

echo ""
echo "Artifact written to: $OUT_DIR/atracdenc.js"
