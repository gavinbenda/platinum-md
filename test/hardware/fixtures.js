// Short test tracks: a tone as WAV, and FLAC/MP3 copies with tags, made with
// the bundled ffmpeg. Files go in a temporary folder.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..', '..')

function ffmpegPath () {
  const platform = { darwin: 'mac', win32: 'win', linux: 'linux' }[process.platform]
  const file = path.join(ROOT, 'resources', 'ffmpeg', `${platform}-${process.arch}`, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  if (!fs.existsSync(file)) throw new Error('No bundled ffmpeg at ' + file + ' (run yarn build:ffmpeg)')
  return file
}

function tone (file, seconds, frequency, from = 0, frames = 44100 * seconds) {
  const b = Buffer.alloc(44 + frames * 4)
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 4, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24)
  b.writeUInt32LE(176400, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * 4, 40)
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin(2 * Math.PI * frequency * (from + i) / 44100) * 6000)
    b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4)
  }
  fs.writeFileSync(file, b)
}

function encode (source, target, tags) {
  const meta = Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`])
  execFileSync(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', source, ...meta, target])
}

// Tags of an audio file, read with the bundled ffmpeg
function readTags (file) {
  let out = ''
  try {
    execFileSync(ffmpegPath(), ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'] })
  } catch (error) {
    out = String(error.stderr || '')
  }
  const tags = {}
  for (const line of out.split('\n')) {
    const m = line.match(/^\s{4}(\w+)\s*:\s(.*)$/)
    if (m && !(m[1].toLowerCase() in tags)) tags[m[1].toLowerCase()] = m[2].trim()
  }
  const duration = (out.match(/Duration: (\d+):(\d+):([\d.]+)/) || [])
  tags.seconds = duration.length ? (+duration[1]) * 3600 + (+duration[2]) * 60 + parseFloat(duration[3]) : 0
  return tags
}

function makeFixtures () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-hw-'))
  const wav = path.join(dir, 'Tone A.wav')
  tone(wav, 12, 440)
  const files = { dir, wav }
  files.flac = path.join(dir, 'tone-b.flac')
  encode(wav, files.flac, { title: 'Tagged Flac', artist: 'Test Artist', album: 'Test Album' })
  files.mp3 = path.join(dir, 'tone-c.mp3')
  encode(wav, files.mp3, { title: 'Tagged Mp3', artist: 'Test Artist', album: 'Test Album' })
  // An album of three for batches (gapless, stop): same tags, track numbers
  files.album = [1, 2, 3].map(n => {
    const source = path.join(dir, `album-${n}.wav`)
    tone(source, 8, 330 + n * 110)
    const file = path.join(dir, `album-${n}.flac`)
    encode(source, file, { title: `Album Track ${n}`, artist: 'Test Artist', album: 'Test Album', track: `${n}/3` })
    return file
  })
  // One continuous 1 kHz tone cut into three tracks, each ending mid-frame,
  // for checking that gapless joins have no dip (joins.js)
  let from = 0
  files.toneCut = CUT_LENGTHS.map((frames, i) => {
    const file = path.join(dir, `Cut Tone ${i + 1}.wav`)
    tone(file, 0, 1000, from, frames)
    from += frames
    return file
  })
  return files
}

// Lengths of the cut tone's tracks in samples: none is a multiple of 512 or 1024
const CUT_LENGTHS = [308777, 312111, 299999]

module.exports = { makeFixtures, readTags, ffmpegPath }
