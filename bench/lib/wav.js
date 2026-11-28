'use strict'

// Minimal PCM16 WAV reader/writer for the encoder benchmark. Returns/accepts
// per-channel Float64 arrays normalised to [-1, 1].

const fs = require('fs')

function read (filePath) {
  const buf = fs.readFileSync(filePath)
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`Not a RIFF/WAVE file: ${filePath}`)
  }

  let fmt = null
  let dataOffset = -1
  let dataSize = 0
  let offset = 12
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14)
      }
    } else if (id === 'data') {
      dataOffset = body
      dataSize = size
    }
    offset = body + size + (size % 2)
  }

  if (!fmt || dataOffset < 0) throw new Error(`Missing fmt/data chunk: ${filePath}`)
  if (fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16) {
    throw new Error(`Only PCM16 supported (got format ${fmt.audioFormat}, ${fmt.bitsPerSample}-bit): ${filePath}`)
  }

  const { channels, sampleRate } = fmt
  const frames = Math.floor(dataSize / (2 * channels))
  const out = Array.from({ length: channels }, () => new Float64Array(frames))
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const s = buf.readInt16LE(dataOffset + (i * channels + c) * 2)
      out[c][i] = s / 32768
    }
  }
  return { sampleRate, channels, frames, data: out }
}

function write (filePath, { sampleRate, data }) {
  const channels = data.length
  const frames = data[0].length
  const dataSize = frames * channels * 2
  const buf = Buffer.alloc(44 + dataSize)

  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * 2, 28)
  buf.writeUInt16LE(channels * 2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)

  let p = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      let v = Math.round(data[c][i] * 32767)
      if (v > 32767) v = 32767
      else if (v < -32768) v = -32768
      buf.writeInt16LE(v, p)
      p += 2
    }
  }
  fs.writeFileSync(filePath, buf)
}

module.exports = { read, write }
