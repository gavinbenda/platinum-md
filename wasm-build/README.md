# WASM atracdenc build

Builds the alternative WebAssembly ATRAC3 encoder selectable in Settings → MD Options.
The default is now kai-h/atrac-encoder (see `resources/atrac-encoder/README.md`).
This alternative replaces the
old native `atracdenc` binary (which was per-arch, needed Rosetta on Apple Silicon,
and dynamically linked Homebrew libsndfile).

## Build

Requires Docker. From the repo root:

```bash
./wasm-build/build-in-docker.sh
```

This compiles, inside a pinned `emscripten/emsdk` container:

1. **libsndfile** (1.2.2, static, WAV/PCM only — all optional codecs disabled)
2. **atracdenc** (`dcherednik/atracdenc` master) linked against it, emitted as a
   self-contained `MODULARIZE` + `SINGLE_FILE` module.

Output lands in `resources/atracdenc-wasm/`:

- `atracdenc.js` — the encoder (wasm embedded as base64)
- `atracdenc-worker.js` — Node worker_thread wrapper (committed, not generated)
- `BUILD_INFO.txt` — exact source commits + emscripten version
- `LICENSE.atracdenc`, `LICENSE.libsndfile` — LGPL-2.1 texts

Pin different sources with env vars:

```bash
ATRACDENC_REF=<git-ref> LIBSNDFILE_REF=<tag> ./wasm-build/build-in-docker.sh
```

## License

Both atracdenc and libsndfile are **LGPL-2.1**. They are shipped as a separate,
replaceable module (`atracdenc.js`) loaded at runtime, with their license texts
included, which keeps platinum-md's overall MIT licensing within the LGPL terms.
To exercise the LGPL right to replace the component, rebuild with this script (or
your own atracdenc/libsndfile sources) and drop the resulting `atracdenc.js` in.

## Runtime

`src/renderer/atracdenc.js` invokes the main process via IPC.
`src/main/atrac-encoder.js` creates one worker per encode (the emscripten
module's `main()` is single-use) when the user selects atracdenc.
Invoked with `--container raw`, it returns headerless ATRAC3; the caller wraps it
in a standard ATRAC3 WAV header (`netmd-js` `createWavHeader`).
