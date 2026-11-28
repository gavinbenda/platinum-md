# Bundled ATRAC encoder

Default LP2/LP4 encoder: [kai-h/atrac-encoder v0.1.0](https://github.com/kai-h/atrac-encoder/releases/tag/v0.1.0), MIT licensed.

- Source commit: `1d52d4420cc1896049ba3c1e889435813b28345c`
- Release asset: `atrac3-wasm.zip`
- Asset SHA-256: `eaf618ed9c736e8e105debcbb8a81f956047e2d6cf8b76cf0356b10cfa4f4b1a`
- `atrac3.mjs`, `atrac3-core.mjs`, and `atrac3-core.wasm` are unmodified release files.
- `LICENSE` comes from the same tag. `worker.js` is Platinum-MD's adapter.

To update, download a pinned upstream WASM release, verify its published SHA-256,
replace those three files and the license, update this provenance, and run
`npm run test:encoder` and the production build. No network access is needed at runtime.

The main process launches one Node worker per track. The adapter encodes stereo
44.1kHz PCM WAV at 132 kbps (LP2) or 66 kbps (LP4), then extracts raw ATRAC3 frames.
The transfer pipeline wraps these in the existing NetMD WAV header. Both this
directory and `resources/atracdenc-wasm` must be packaged and ASAR-unpacked.

Settings → MD Options selects this encoder or the existing atracdenc alternative;
the setting also applies to Hi-MD LP2/LP4 uploads. SP/PCM/MP3 paths are unchanged.
Upstream also exposes 105 kbps and streaming/gapless APIs, but those require
additional transfer-mode and track-boundary handling and are not exposed here.
