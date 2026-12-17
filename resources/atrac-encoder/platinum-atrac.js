'use strict'

// One instance per job. Output must be copied before reusing WASM memory.
const { readFile } = require('node:fs/promises')
const path = require('node:path')

async function load () {
  const wasm = await readFile(path.join(__dirname, 'platinum-atrac.wasm'))
  const { instance } = await WebAssembly.instantiate(wasm)
  return instance.exports
}

function failure (api) {
  const message = new TextDecoder().decode(new Uint8Array(api.memory.buffer, api.error_ptr() >>> 0, api.error_len()))
  return new Error('Platinum-ATRAC: ' + (message || 'encoding failed'))
}

function put (api, bytes) {
  const input = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes)
  const p = api.alloc(input.length) >>> 0
  if (!p) throw failure(api)
  new Uint8Array(api.memory.buffer, p, input.length).set(input)
}

function take (api, status) {
  if (status) throw failure(api)
  const p = api.output_ptr() >>> 0
  return api.memory.buffer.slice(p, p + api.output_len())
}

async function encodeFile (wav, bitrate, { loop = 'auto', start = 0, end = 0 } = {}) {
  const mode = ['auto', 'off', 'whole', 'region'].indexOf(loop)
  if (mode < 0 || ![start, end].every(x => Number.isInteger(x) && x >= 0 && x <= 0xffffffff)) {
    throw new Error('Invalid loop options')
  }
  if (![52, 66, 105, 132].includes(bitrate)) throw new Error('Invalid classic bitrate')
  const api = await load()
  try {
    put(api, wav)
    return take(api, api.encode_wav_options(bitrate, mode, start, end, 0))
  } finally {
    api.free()
  }
}

async function createStereoStream (bitrate) {
  if (![132, 105, 66].includes(bitrate)) throw new Error('Unsupported stereo bitrate')
  const api = await load()
  if (api.stream_start(2, bitrate)) throw failure(api)
  let ended = false
  return {
    frameBytes: { 132: 384, 105: 304, 66: 192 }[bitrate],
    write (pcm) {
      if (ended) throw new Error('Stream already closed')
      if (!pcm.byteLength) return new ArrayBuffer(0)
      put(api, pcm)
      return take(api, api.stream_write())
    },
    finish () {
      if (ended) throw new Error('Stream already closed')
      ended = true
      return take(api, api.stream_finish())
    },
    free () {
      ended = true
      api.free()
    }
  }
}

module.exports = { encodeFile, createStereoStream }
