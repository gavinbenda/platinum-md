# Bundled ATRAC encoder

## Platinum-ATRAC

The default LP2/LP4 and gapless workers use the independent Rust encoder
compiled to standalone WebAssembly. In a [platinum-atrac](https://github.com/gavinbenda/platinum-atrac)
checkout run `./build-wasm.sh` with Node and the Rust wasm32-unknown-unknown target.
Copy `encoder/wasm/target/platinum/platinum-atrac.wasm` here along with
the Node wrapper from ATRACTool-Reloaded/wasm/platinum-atrac. The raw
NetMD transfer uses the complete track, ignoring embedded game loop points.

## Optional Kai encoder

Upstream ATRAC3 signal processing source: [kai-h/atrac-encoder v0.1.0](https://github.com/kai-h/atrac-encoder/releases/tag/v0.1.0), MIT licensed.

- Source commit: `1d52d4420cc1896049ba3c1e889435813b28345c`
- Release asset: `atrac3-wasm.zip`
- Asset SHA-256: `eaf618ed9c736e8e105debcbb8a81f956047e2d6cf8b76cf0356b10cfa4f4b1a`
- `atrac3.mjs`, `atrac3-core.mjs`, and `atrac3-core.wasm` are unmodified release files.
- `LICENSE` comes from the same tag. `worker.js` is Platinum-MD's adapter.

## Transfer and settings

The main process launches one Node worker per track. The adapter encodes stereo
44.1kHz PCM WAV at 132 kbps (LP2) or 66 kbps (LP4), then extracts raw ATRAC3 frames.
The transfer pipeline wraps these in the existing NetMD WAV header. Both this
directory and `resources/atracdenc-wasm` must be packaged and ASAR-unpacked.

NetMD also offers LP2 at 105 kbps. Platinum-ATRAC always handles this
mode. Its raw 304-byte frames go directly to the NetMD 105 kbps transport
as pairs of 152-byte units. The recorder lists the result as LP2.
Gapless and Hi-MD transfers retain their existing rates.

Settings → MD and Settings → Hi-MD share one LP2/LP4 encoder preference.
Platinum-ATRAC is the default. Its stored ID is `atrac-encoder`; existing
selections keep working. Kai’s ATRAC3 uses the separate stored ID `kai-h`. The
`atracdenc` option also remains available. Hi-SP and Hi-LP
always use the bundled ATRAC3plus worker. Classic SP is encoded by the recorder.
