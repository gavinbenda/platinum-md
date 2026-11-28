'use strict'

const { parentPort } = require('worker_threads')

parentPort.once('message', async ({ wav, bitrate }) => {
  try {
    const { createAtrac3 } = await import('./atrac3.mjs')
    const encoder = await createAtrac3()
    const at3 = Buffer.from(encoder.encodeWav(new Uint8Array(wav), bitrate))
    // Walk the RIFF chunks instead of assuming the header is always 80 bytes.
    if (at3.toString('ascii', 0, 4) !== 'RIFF' || at3.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Encoder returned an invalid ATRAC3 container')
    }
    for (let offset = 12; offset + 8 <= at3.length;) {
      const size = at3.readUInt32LE(offset + 4)
      const start = offset + 8
      if (start + size > at3.length) throw new Error('Truncated ATRAC3 container')
      if (at3.toString('ascii', offset, offset + 4) === 'data') {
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
