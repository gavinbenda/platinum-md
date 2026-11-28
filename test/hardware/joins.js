// Gapless check on downloaded tracks: join their frames as recorded (so they
// decode as one stream, the way the recorder plays across tracks), decode once
// and find dips in what should be a continuous tone.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { ffmpegPath } = require('./fixtures')

const RATE = 44100

// The audio frames of a downloaded track: .aea (2048-byte header) or a WAV
// (WAV-wrapped ATRAC3, or decoded PCM)
function readFrames (file) {
  const b = fs.readFileSync(file)
  if (file.endsWith('.aea')) return { header: b.subarray(0, 2048), data: b.subarray(2048) }
  let fmt = null
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('ascii', o, o + 4)
    const size = b.readUInt32LE(o + 4)
    if (id === 'fmt ') fmt = b.subarray(o, o + 8 + size)
    if (id === 'data') return { fmt, data: b.subarray(o + 8, o + 8 + size) }
    o += 8 + size + (size & 1)
  }
  throw new Error('No audio data in ' + file)
}

// Join the tracks' frames into one file and decode it to mono samples
function decodeJoined (files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-joins-'))
  const parts = files.map(readFrames)
  let data = Buffer.concat(parts.map(p => p.data))
  let joined
  if (parts[0].header) {
    joined = Buffer.concat([parts[0].header, data])
  } else {
    const fmt = parts[0].fmt
    // Whole frames only (fmt's block align), or the decoder complains about the last one
    const block = fmt.readUInt16LE(20) || 1
    data = data.subarray(0, data.length - (data.length % block))
    const riff = Buffer.alloc(12)
    riff.write('RIFF', 0); riff.writeUInt32LE(4 + fmt.length + 8 + data.length, 4); riff.write('WAVE', 8)
    const head = Buffer.alloc(8)
    head.write('data', 0); head.writeUInt32LE(data.length, 4)
    joined = Buffer.concat([riff, fmt, head, data])
  }
  const source = path.join(dir, parts[0].header ? 'joined.aea' : 'joined.wav')
  fs.writeFileSync(source, joined)
  const decoded = path.join(dir, 'decoded.wav')
  execFileSync(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, '-acodec', 'pcm_s16le', '-ac', '1', '-ar', String(RATE), decoded], { stdio: ['ignore', 'ignore', 'pipe'] })
  const pcm = Buffer.from(readFrames(decoded).data)
  return new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1)
}

// Runs of 1 ms windows below a third of the tone's level, away from the ends
function findDips (samples) {
  const win = Math.round(RATE / 1000)
  const rms = []
  for (let i = 0; i + win <= samples.length; i += win) {
    let sum = 0
    for (let j = i; j < i + win; j++) sum += samples[j] * samples[j]
    rms.push(Math.sqrt(sum / win))
  }
  const level = [...rms].sort((a, b) => a - b)[rms.length >> 1]
  const dips = []
  const edge = 100
  for (let i = edge; i < rms.length - edge; i++) {
    if (rms[i] >= level / 3) continue
    let j = i
    while (j < rms.length - edge && rms[j] < level / 3) j++
    dips.push({ seconds: +(i / 1000).toFixed(3), ms: j - i })
    i = j
  }
  return dips
}

module.exports = { decodeJoined, findDips }
