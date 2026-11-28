const assert = require('node:assert/strict')
const { test } = require('node:test')
const { SP_FRAME_BYTES, alignSpTrack, readPcmWav, writePcmWav } = require('../../src/renderer/gapless')

// Stereo PCM whose every sample is unique, so any lost, duplicated or
// reordered sample shows up in a byte comparison.
function rampPcm (samples, start = 0) {
  const pcm = Buffer.alloc(samples * 4)
  for (let i = 0; i < samples; i++) {
    pcm.writeInt16LE(((start + i) % 65536) - 32768, i * 4)
    pcm.writeInt16LE(32767 - ((start + i) % 65536), i * 4 + 2)
  }
  return pcm
}

function splitAlbum (lengths) {
  const total = lengths.reduce((a, b) => a + b, 0)
  const source = rampPcm(total)
  const tracks = []
  let offset = 0
  for (const n of lengths) {
    tracks.push(writePcmWav(source.subarray(offset * 4, (offset + n) * 4)))
    offset += n
  }
  return { source, tracks }
}

function alignAll (tracks) {
  let carry = Buffer.alloc(0)
  return tracks.map((wav, i) => {
    const out = alignSpTrack(wav, carry, i === tracks.length - 1)
    carry = out.carry
    return out
  })
}

test('aligned tracks join back into the exact source audio', () => {
  const { source, tracks } = splitAlbum([44100 * 3 + 123, 44100 * 2 + 511, 44100 + 1, 9999])
  const joined = Buffer.concat(alignAll(tracks).map(t => readPcmWav(t.wav)))
  assert.equal(joined.length, source.length)
  assert.ok(joined.equals(source))
})

test('every track except the last is a whole number of SP frames', () => {
  const { tracks } = splitAlbum([1000, 3000, 70000, 5])
  const aligned = alignAll(tracks)
  for (const t of aligned.slice(0, -1)) {
    assert.equal(readPcmWav(t.wav).length % SP_FRAME_BYTES, 0)
  }
  assert.equal(aligned[aligned.length - 1].carry.length, 0)
})

test('carried samples are fewer than one sound group', () => {
  const { tracks } = splitAlbum([44100, 44100, 44100])
  for (const t of alignAll(tracks)) {
    assert.ok(t.carriedOut < SP_FRAME_BYTES / 4)
  }
})

test('a track shorter than one frame is not swallowed', () => {
  const { tracks } = splitAlbum([100, 44100])
  const aligned = alignAll(tracks)
  assert.equal(readPcmWav(aligned[0].wav).length, 100 * 4)
  assert.equal(aligned[0].carriedOut, 0)
})

test('reads ffmpeg-style WAVs with extra chunks and an unknown data size', () => {
  const pcm = rampPcm(600)
  const plain = writePcmWav(pcm)
  const list = Buffer.from('LIST\x04\x00\x00\x00INFO', 'binary')
  const wav = Buffer.concat([plain.subarray(0, 36), list, plain.subarray(36)])
  wav.writeUInt32LE(0xffffffff, 36 + list.length + 4)
  assert.ok(readPcmWav(wav).equals(pcm))
})

test('rejects anything other than 16-bit stereo 44.1kHz PCM', () => {
  const wav = writePcmWav(rampPcm(10))
  wav.writeUInt32LE(48000, 24)
  assert.throws(() => readPcmWav(wav), /16-bit stereo 44.1kHz/)
})

test('gapless LP: tracks are cut at the frame nearest each boundary, covering every frame once', () => {
  const { atrac3TrackFrames } = require('../../src/renderer/gapless')
  const tracks = [44100 * 3, 44100 * 2 + 517, 44100 * 4]
  const total = Math.ceil((tracks.reduce((a, b) => a + b) + 1093) / 1024) + 2
  const pieces = atrac3TrackFrames(tracks, total)
  assert.strictEqual(pieces[0].first, 0)
  assert.strictEqual(pieces.reduce((sum, p) => sum + p.count, 0), total)
  pieces.slice(1).forEach((p, i) => assert.strictEqual(p.first, pieces[i].first + pieces[i].count))
  // Track 2 starts at input sample 132300, output sample 133393 = frame 130.27
  assert.strictEqual(pieces[1].first, 130)
})

test('gapless LP4: every track but the last gets an even number of frames', () => {
  const { atrac3TrackFrames } = require('../../src/renderer/gapless')
  const tracks = [100000, 77777, 123456, 50000]
  const total = Math.ceil((tracks.reduce((a, b) => a + b) + 1093) / 1024) + 2
  const pieces = atrac3TrackFrames(tracks, total, { evenFrames: true })
  pieces.slice(0, -1).forEach(p => assert.strictEqual(p.count % 2, 0))
  assert.strictEqual(pieces.reduce((sum, p) => sum + p.count, 0), total)
  // Each cut is within one frame of the true boundary
  let start = 0
  pieces.slice(1).forEach((p, i) => {
    start += tracks[i]
    assert.ok(Math.abs(p.first - (start + 1093) / 1024) <= 1)
  })
})
