'use strict'

// Encode a WAV file to ATRAC3 (OMA container) using a WASM atracdenc build.
// The wasm path is configurable so we can A/B different encoder versions.

const fs = require('fs')
const path = require('path')

const DEFAULT_WASM = path.join(__dirname, '..', 'resources', 'atracdenc-wasm', 'atracdenc.js')

async function encodeAtrac3 (wavPath, omaPath, bitrate, wasmPath = DEFAULT_WASM) {
  const createAtracdenc = require(path.resolve(wasmPath))
  const wav = fs.readFileSync(wavPath)
  const Module = await createAtracdenc({ print () {}, printErr () {} })
  Module.FS.writeFile('in.wav', new Uint8Array(wav))
  const rc = Module.callMain([
    '-e', 'atrac3',
    '-i', 'in.wav',
    '-o', 'out.oma',
    '--bitrate', String(bitrate),
    '--container', 'oma'
  ])
  if (rc !== 0) throw new Error(`atracdenc exited ${rc} for ${wavPath}`)
  const oma = Module.FS.readFile('out.oma')
  fs.writeFileSync(omaPath, Buffer.from(oma.buffer, oma.byteOffset, oma.byteLength))
}

module.exports = { encodeAtrac3, DEFAULT_WASM }
