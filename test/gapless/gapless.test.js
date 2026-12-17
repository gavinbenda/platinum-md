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

test('gapless LP reserves frames for very short trailing tracks', () => {
  const { atrac3TrackFrames } = require('../../src/renderer/gapless')
  for (const evenFrames of [false, true]) {
    const pieces = atrac3TrackFrames([9700, 150, 150], 11, { evenFrames })
    assert.deepStrictEqual(pieces.map(p => p.count), evenFrames ? [8, 2, 1] : [9, 1, 1])
    assert.throws(() => atrac3TrackFrames([100, 100, 100], evenFrames ? 4 : 2, { evenFrames }), /insufficient audio/)
  }
})

const { wantsSpAlbum, joinAlbum, splitAlbum: markAlbum, groupAt, addressOf } = require('../../src/renderer/spAlbum')

test('album marks require an explicit standard MD SP batch', () => {
  assert.equal(wantsSpAlbum('md', 'SP', true, 3), true)
  for (const args of [['himd', 'SP', true, 3], ['md', 'LP2', true, 3], ['md', 'SP', true, 1], ['md', 'SP', false, 2]]) {
    assert.equal(wantsSpAlbum(...args), false)
  }
})

test('SP album joins off-frame WAVs sample for sample', async () => {
  const io = require('node:fs')
  const dir = io.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'sp-'))
  try {
    const lengths = [308777, 312111, 299999]
    const pcm = rampPcm(lengths.reduce((a, b) => a + b))
    let offset = 0
    const result = await joinAlbum(dir + '/test.wav', lengths.length, i => {
      const start = offset
      offset += lengths[i] * 4
      return writePcmWav(pcm.subarray(start, offset))
    })
    assert.deepEqual(result, lengths)
    assert.deepEqual(readPcmWav(io.readFileSync(dir + '/test.wav')), pcm)
    await assert.rejects(joinAlbum(dir + '/bad.wav', 2, () => writePcmWav(pcm).subarray(0, -4)), /complete/)
  } finally {
    io.rmSync(dir, { recursive: true })
  }
})

function joinedSector () {
  const b = Buffer.alloc(2352)
  b[30] = b[31] = b[49] = 1
  b[47] = 3
  b[48] = 2
  b.writeUIntBE(0x0400, 0x138, 3)
  b[0x13b] = 0xe6
  b.writeUIntBE(0x11fa, 0x13c, 3)
  for (let i = 3; i < 255; i++) b[0x137 + i * 8] = i + 1
  return b
}

test('SP splits preserve endpoints, flags and free audio, including shared group 5', () => {
  const b = joinedSector()
  const out = markAlbum(b, [181 * 512 + 240, 177 * 512 + 10, 170 * 512 + 12000])
  assert.deepEqual(b, joinedSector())
  assert.equal(out[31], 3)
  assert.deepEqual([...out.subarray(47, 52)], [5, 2, 1, 3, 4])
  assert.equal(out.subarray(0x138, 0x140).toString('hex'), '000400e600080400')
  assert.equal(out.subarray(0x148, 0x150).toString('hex'), '000805e6000c1500')
  assert.equal(out.subarray(0x150, 0x158).toString('hex'), '000c16e60011fa00')
  assert.deepEqual(out.subarray(0x140, 0x148), b.subarray(0x140, 0x148))
  for (let i = 0; i < 10000; i++) {
    assert.equal(groupAt(addressOf(i, true)), i)
    assert.equal(groupAt(addressOf(i, false)), i)
  }
})

test('SP marks reject stale, fragmented, non-SP, short or damaged layouts', () => {
  for (const [at, value] of [[31, 2], [50, 3], [0x13f, 2], [0x13b, 2], [0x13e, 11], [47, 2], [47, 0], [0x14f, 3], [0x13d, 4]]) {
    const b = joinedSector()
    b[at] = value
    assert.throws(() => markAlbum(b, [93000, 93000, 93000]), /Gapless SP/)
  }
})

test('SP verifies the cache and never retries an uncertain commit', async () => {
  const { applyMarks } = require('../../src/renderer/spAlbum')
  const before = joinedSector()
  const after = markAlbum(before, [93000, 93000, 93000])
  for (const failure of ['none', 'changed', 'corrupt', 'disconnect', 'timeout']) {
    let cache = before
    let commits = 0
    let writes = 0
    const pending = applyMarks({
      before,
      after,
      tick: () => {},
      verify () {
        if (failure === 'changed' || (writes && failure === 'disconnect')) throw new Error('changed')
      },
      read: () => cache,
      write (bytes) {
        writes++
        if (failure === 'disconnect') throw new Error('disconnected')
        cache = failure === 'corrupt' && writes === 1 ? Buffer.alloc(2352) : bytes
      },
      commit () {
        commits++
        if (failure === 'timeout') throw new Error('timeout')
      }
    })
    if (failure === 'none') await pending
    else await assert.rejects(pending, /changed|verification failed|timeout/)
    assert.equal(commits, Number(['none', 'timeout'].includes(failure)))
    assert.equal(writes, { none: 1, changed: 0, corrupt: 2, disconnect: 1, timeout: 1 }[failure])
    assert.deepEqual(cache, commits ? after : before)
  }
})

test('SP waits for a delayed listing or reinsert without another edit or manual confirmation', async () => {
  const { waitForSpMarks } = require('../../src/renderer/spAlbum')
  const track = { name: 'token', format: 'SP' }
  const stale = { status: 'ready', disc: { tracks: [track] } }
  const fresh = { status: 'ready', disc: { tracks: [track, { format: 'SP' }] } }
  for (const scenario of ['immediate', 'slow', 'reload', 'swap', 'cancel', 'timeout', 'wrong-count']) {
    let prompts = 0
    let elapsed = 0
    const device = { state: scenario === 'immediate' ? fresh : stale, checkDisc: async () => {} }
    const delay = async () => {
      elapsed++
      if (scenario === 'slow' && elapsed === 3) device.state = fresh
      if (elapsed === 5) device.state = { status: 'no-disc' }
      if (elapsed === 6) device.state = { status: 'working' }
      if (elapsed === 7) {
        if (scenario === 'reload') device.state = fresh
        if (scenario === 'swap') device.state = { status: 'ready', disc: { tracks: [{ ...track, name: 'other' }, track] } }
        if (scenario === 'wrong-count') device.state = { status: 'ready', disc: { tracks: [track, track, track] } }
      }
    }
    const job = waitForSpMarks(device, 'token', 2, () => scenario === 'cancel' && elapsed >= 5, () => prompts++, delay)
    if (['immediate', 'slow', 'reload'].includes(scenario)) assert.equal(await job, fresh.disc)
    else await assert.rejects(job, /No titles|stopped/)
    assert.equal(prompts, ['immediate', 'slow'].includes(scenario) ? 0 : 1)
    assert.ok(elapsed <= 120)
  }
})

test('unavailable saved LP encoders fall back to Platinum-ATRAC', () => {
  const { savedLpEncoder } = require('../../src/renderer/gapless')
  for (const value of ['atrac-encoder', 'kai-h', 'atracdenc']) assert.equal(savedLpEncoder(value), value)
  for (const value of [undefined, 'retired-encoder']) assert.equal(savedLpEncoder(value), 'atrac-encoder')
})
