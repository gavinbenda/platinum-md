'use strict'

// Each job gets one worker, one WASM instance and one transferable reply.
const { parentPort } = require('node:worker_threads')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

function loopArgs(loop) {
  if (loop === undefined) return [0, 0, 0]
  if (loop === 'whole') return [1, 0, 0]
  // Reject invalid values before the WASM boundary can truncate them to i32.
  const valid = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff
  if (loop && typeof loop === 'object' && !Array.isArray(loop) &&
      Object.keys(loop).length === 2 && valid(loop.start) && valid(loop.end)) {
    return [2, loop.start, loop.end]
  }
  throw new Error('Invalid loop selection')
}

function encode({ wav, bitrate, loop }) {
  if (bitrate !== 64 && bitrate !== 256) throw new Error('Expected Hi-LP or Hi-SP')
  const args = loopArgs(loop)
  const bytes = new Uint8Array(wav)
  if (!bytes.length) throw new Error('Empty WAV input')
  if (bytes.length > 0xffffffff) throw new Error('WAV input exceeds WASM address space')
  const mod = new WebAssembly.Module(readFileSync(join(__dirname, 'platinum-himd.wasm')))
  const api = new WebAssembly.Instance(mod).exports
  const input = api.atrac_input(bytes.length) >>> 0
  if (!input) throw new Error('Insufficient memory for Hi-MD encoding')
  try {
    new Uint8Array(api.memory.buffer, input, bytes.length).set(bytes)
    const status = api.atrac_encode_ordinary(bitrate, ...args)
    const p = api.atrac_output() >>> 0
    const n = api.atrac_output_len() >>> 0
    // Encoding may grow linear memory. Copy the result before releasing it.
    const data = api.memory.buffer.slice(p, p + n)
    if (status) throw new Error(new TextDecoder().decode(data))
    const view = new DataView(data)
    const width = bitrate === 64 ? 376 : 1488
    if (n < 34 || data.byteLength !== n || view.getUint32(4, true) + 8 !== n ||
        view.getUint16(32, true) !== width) {
      throw new Error('Invalid Hi-MD frame format')
    }
    return data
  } finally {
    api.atrac_release()
  }
}

parentPort.once('message', job => {
  try {
    const data = encode(job)
    parentPort.postMessage({ ok: true, data }, [data])
  } catch (error) {
    parentPort.postMessage({ ok: false, error: error.message })
  }
})
