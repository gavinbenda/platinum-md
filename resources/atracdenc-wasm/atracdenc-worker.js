'use strict'

// Node worker_thread entry that runs the WebAssembly atracdenc encoder off the
// renderer UI thread. The emscripten module is NOT re-entrant (main() can only
// run once per instance), so the renderer spawns a fresh worker per encode.

const path = require('path')
const { parentPort } = require('worker_threads')

const createAtracdenc = require(path.join(__dirname, 'atracdenc.js'))

parentPort.once('message', async (msg) => {
  try {
    const { wav, bitrate } = msg
    // Silence the encoder's stdout progress spam.
    const Module = await createAtracdenc({ print () {}, printErr () {} })

    Module.FS.writeFile('in.wav', new Uint8Array(wav))
    const rc = Module.callMain([
      '-e', 'atrac3',
      '-i', 'in.wav',
      '-o', 'out.raw',
      '--bitrate', String(bitrate),
      '--container', 'raw'
    ])
    if (rc !== 0) {
      throw new Error('atracdenc exited with code ' + rc)
    }

    const raw = Module.FS.readFile('out.raw') // Uint8Array of raw ATRAC3
    const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
    parentPort.postMessage({ ok: true, data: buffer }, [buffer])
  } catch (error) {
    parentPort.postMessage({ ok: false, error: (error && error.message) ? error.message : String(error) })
  }
})
