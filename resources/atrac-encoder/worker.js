'use strict'

const { parentPort } = require('worker_threads')

parentPort.once('message', async ({ wav, bitrate, encoder }) => {
  try {
    if (bitrate !== 132 && bitrate !== 66 && !(bitrate === 105 && encoder === 'atrac-encoder')) throw new Error('Unsupported classic MiniDisc bitrate')
    let encoded
    if (encoder === 'kai-h') {
      const { createAtrac3 } = await import('./atrac3.mjs')
      const codec = await createAtrac3()
      encoded = codec.encodeWav(new Uint8Array(wav), bitrate)
    } else {
      const { encodeFile } = require('./platinum-atrac')
      encoded = await encodeFile(wav, bitrate, { loop: 'off' })
    }
    const at3 = Buffer.from(encoded)
    // Walk the RIFF chunks instead of assuming the header is always 80 bytes.
    if (at3.toString('ascii', 0, 4) !== 'RIFF' || at3.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Encoder returned an invalid ATRAC3 container')
    }
    for (let offset = 12; offset + 8 <= at3.length;) {
      const size = at3.readUInt32LE(offset + 4)
      const start = offset + 8
      if (start + size > at3.length) throw new Error('Truncated ATRAC3 container')
      const id = at3.toString('ascii', offset, offset + 4)
      if (id === 'fmt ' && at3.readUInt16LE(start + 2) !== 2) throw new Error('LP2/LP4 uploads require stereo PCM')
      if (id === 'data') {
        const data = at3.buffer.slice(at3.byteOffset + start, at3.byteOffset + start + size)
        parentPort.postMessage({ ok: true, data }, [data])
        return
      }
      offset = start + size + (size % 2)
    }
    throw new Error('ATRAC3 container has no audio data')
  } catch (error) {
    parentPort.postMessage({ ok: false, error: error.message || String(error) })
  }
})
