'use strict'

// Platinum-MD adapter (not part of the upstream release): encodes several WAV
// files as ONE continuous ATRAC3 stream with the encoder's streaming API, for
// gapless LP2/LP4. The caller splits the frames into tracks
// (src/renderer/gapless.js, atrac3TrackFrames).
//   in:  { files: [path to 44.1 kHz 16-bit stereo WAV], kbps }
//   out: { ok, data: ArrayBuffer of all frames, frameBytes, trackSamples: [samples per channel] }

const fs = require('fs')
const { parentPort } = require('worker_threads')

function pcmOf (wav) {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file')
  let channels = 0
  let bits = 0
  let sampleRate = 0
  let format = 0
  for (let offset = 12; offset + 8 <= wav.length;) {
    const id = wav.toString('ascii', offset, offset + 4)
    const size = wav.readUInt32LE(offset + 4)
    const start = offset + 8
    if (start + size > wav.length) throw new Error('Truncated WAV chunk')
    if (id === 'fmt ') {
      if (size < 16) throw new Error('Truncated WAV format')
      format = wav.readUInt16LE(start)
      sampleRate = wav.readUInt32LE(start + 4)
      channels = wav.readUInt16LE(start + 2)
      bits = wav.readUInt16LE(start + 14)
    } else if (id === 'data') {
      if (channels !== 2 || bits !== 16) throw new Error('Expected 16-bit stereo WAV')
      if (sampleRate !== 44100 || format !== 1 || size % 4) throw new Error('Expected aligned 44.1 kHz PCM')
      const bytes = size
      // Copy so the Int16Array is aligned
      const copy = Buffer.from(wav.subarray(start, start + bytes))
      return new Int16Array(copy.buffer, copy.byteOffset, bytes / 2)
    }
    offset = start + size + (size % 2)
  }
  throw new Error('WAV has no audio data')
}

parentPort.once('message', async ({ files, kbps, encoder: selectedEncoder }) => {
  let encoder = null
  try {
    if (selectedEncoder === 'kai-h') {
      const { createAtrac3 } = await import('./atrac3.mjs')
      const codec = await createAtrac3()
      encoder = codec.createEncoder(kbps, 2)
    } else {
      const { createStereoStream } = require('./platinum-atrac')
      encoder = await createStereoStream(kbps)
    }
    const pieces = []
    const trackSamples = []
    for (const file of files) {
      const pcm = pcmOf(fs.readFileSync(file))
      trackSamples.push(pcm.length / 2)
      // Bound the encoder input allocation without flushing at track boundaries.
      for (let start = 0; start < pcm.length; start += 131072) {
        pieces.push(Buffer.from(encoder.write(pcm.subarray(start, start + 131072))))
      }
    }
    pieces.push(Buffer.from(encoder.finish()))
    const all = Buffer.concat(pieces)
    const data = all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength)
    parentPort.postMessage({ ok: true, data, frameBytes: encoder.frameBytes, trackSamples }, [data])
  } catch (error) {
    parentPort.postMessage({ ok: false, error: (error && error.message) || String(error) })
  } finally {
    if (encoder) encoder.free()
  }
})
