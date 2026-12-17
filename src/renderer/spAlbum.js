'use strict'

const fs = require('fs')
const { readPcmWav, writePcmWav } = require('./gapless')

function check (ok, reason) {
  if (!ok) throw new Error('Gapless SP: ' + reason)
}

function wantsSpAlbum (mode, format, enabled, count) {
  return mode === 'md' && format === 'SP' && enabled === true && count > 1
}

// Decode just one input at a time. Only the final recording may be padded.
async function joinAlbum (output, count, decode) {
  check(Number.isInteger(count) && count >= 2 && count <= 254, 'select 2–254 tracks')
  const samples = []
  const header = writePcmWav(Buffer.alloc(0))
  const fd = fs.openSync(output, 'wx')
  let bytes = 0
  try {
    for (let i = 0; i < count; i++) {
      const wav = await decode(i)
      const pcm = readPcmWav(wav)
      check(pcm.length >= 88200 * 4 && wav.readUInt32LE(pcm.byteOffset - wav.byteOffset - 4) === pcm.length,
        'each WAV must be complete and at least two seconds long')
      samples.push(pcm.length / 4)
      check(bytes + pcm.length <= 80 * 60 * 44100 * 4, 'album exceeds 80 minutes')
      check(fs.writeSync(fd, pcm, 0, pcm.length, header.length + bytes) === pcm.length, 'incomplete PCM write')
      bytes += pcm.length
    }
    header.writeUInt32LE(36 + bytes, 4)
    header.writeUInt32LE(bytes, 40)
    check(fs.writeSync(fd, header, 0, header.length, 0) === header.length, 'incomplete header')
    return samples
  } finally {
    fs.closeSync(fd)
  }
}

// https://github.com/Jo2003/netmd_plusplus#addressing-in-utoc
// Stereo group 5 spans both sectors. Track ends are inclusive.
function groupAt (address) {
  const sector = (address >> 4) & 63
  const group = address & 15
  check(sector < 32 && group <= 10 && (sector % 2 ? group >= 5 : group <= 5), 'invalid sound group')
  return (address >> 10) * 176 + (sector >> 1) * 11 + group
}

function addressOf (index, end) {
  const group = index % 11
  const sector = Math.floor(index % 176 / 11) * 2 + Number(group > 5 || (group === 5 && end))
  return Math.floor(index / 176) * 1024 + sector * 16 + group
}

const fragment = id => 0x130 + id * 8
function splitAlbum (sector, samples) {
  const out = Buffer.from(sector)
  check(out.length === 2352 && out[30] === 1 && out[31] === 1 && out[49] &&
    !out.subarray(50, 0x130).some(Boolean), 'expected only the joined recording')
  check(samples.length >= 2 && samples.length <= 254 &&
    samples.every(n => Number.isSafeInteger(n) && n >= 88200), 'invalid track lengths')
  const first = fragment(out[49])
  const mode = out[first + 3]
  check((mode & 0x1e) === 6 && !out[first + 7], 'expected one contiguous stereo SP recording')
  const start = groupAt(out.readUIntBE(first, 3))
  const lastAddress = out.readUIntBE(first + 4, 3)
  const length = groupAt(lastAddress) - start + 1
  const padding = length - Math.ceil(samples.reduce((a, b) => a + b, 0) / 512)
  check(padding >= 0 && padding <= 176, 'recorded length differs from the album')

  // Never allocate an audio, defect or free-space descriptor as an empty slot.
  const used = new Set([out[49]])
  const empty = []
  for (const head of [0x2d, 0x30, 0x2f]) {
    for (let id = out[head]; id; id = out[fragment(id) + 7]) {
      check(!used.has(id), 'overlapping or cyclic descriptor lists')
      used.add(id)
      if (head === 0x2f) empty.push(id)
    }
  }
  check(empty.length >= samples.length - 1, 'too few empty descriptors')
  out[31] = samples.length
  out[47] = empty[samples.length - 1] || 0
  let cumulative = 0
  for (let i = 0; i < samples.length; i++) {
    if (i) out[49 + i] = empty[i - 1]
    const offset = fragment(out[49 + i])
    if (i) out.writeUIntBE(addressOf(start + Math.round(cumulative / 512), false), offset, 3)
    cumulative += samples[i]
    const end = i === samples.length - 1 ? lastAddress : addressOf(start + Math.round(cumulative / 512) - 1, true)
    out[offset + 3] = mode
    out.writeUIntBE(end, offset + 4, 3)
    out[offset + 7] = 0
  }
  return out
}

// A successful cache write alone says nothing about what was recorded.
// Never issue a second commit, including when the original one times out.
async function applyMarks ({ before, after, verify, read, write, commit, tick }) {
  await verify()
  check((await read()).equals(before), 'disc layout changed before editing')
  tick()
  try {
    await write(after)
    check((await read()).equals(after), 'track map verification failed')
  } catch (error) {
    // Only restore while still connected to the same tagged recording.
    await verify()
    await write(before)
    check((await read()).equals(before), 'could not restore the joined map')
    throw error
  }
  tick()
  await commit()
  tick()
}

// The orchestrator polls the recorder while idle. A TOC commit can finish
// before NetMD starts reporting the new track list. Never repeat the write.
async function waitForSpMarks (device, token, count, stopped, onReload, delay = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; attempt <= 120; attempt++) {
    check(!stopped(), 'stopped before naming the album tracks')
    const { status, disc } = device.state
    if (status === 'ready' && disc) {
      const tracks = disc.tracks
      check(tracks.length && tracks[0].name === token && tracks.every(t => t.format === 'SP'),
        'unexpected disc. No titles were changed.')
      if (tracks.length === count) return disc
      check(tracks.length === 1, 'unexpected track count. No titles were changed.')
    } else {
      check(['working', 'connecting', 'absent', 'no-disc'].includes(status),
        'could not read the album. No titles were changed.')
    }
    if (attempt === 120) break
    if (attempt === 4) onReload()
    await delay(1000)
    if (stopped()) break
    // Catch a fast reload without racing a simultaneous USB operation.
    if (attempt === 0) await device.checkDisc()
  }
  throw new Error('Gapless SP: album naming stopped. Check the disc before recording again.')
}

module.exports = { waitForSpMarks, applyMarks, wantsSpAlbum, joinAlbum, splitAlbum, groupAt, addressOf }
