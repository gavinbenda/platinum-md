// Will a transfer fit on the disc? Pure, tested in test/tracklist/discspace.test.js.
//
// NetMD reports free space as SP recording time. LP2 packs twice as much audio
// into the same space and LP4 four times. Each track also rounds up to whole
// disc sectors (11 sound groups, about 0.13 s of SP), so allow a little per track.
const MODE_FACTOR = { SP: 1, 'SP Mono': 2, LP2: 2, 'LP2 105': 2, LP4: 4 }
const PER_TRACK_SECONDS = 0.25

// tracks: [{ seconds }] in transfer order; freeSeconds: SP time left on the disc.
// Returns { needed, available, fit, overflow } with needed/available in the
// chosen mode's playing time, and fit/overflow as indices into tracks. A track
// that's too long is left out; shorter ones after it can still fit.
function planFit (tracks, freeSeconds, mode = 'SP') {
  const factor = MODE_FACTOR[mode] || 1
  const available = Math.max(0, freeSeconds) * factor
  let needed = 0
  let used = 0
  const fit = []
  const overflow = []
  tracks.forEach((track, i) => {
    const length = (track.seconds || 0) + PER_TRACK_SECONDS
    needed += length
    if (used + length <= available) {
      used += length
      fit.push(i)
    } else overflow.push(i)
  })
  return { needed, available, fit, overflow }
}

// Hi-MD stores whole frames per block. Allow a block for metadata and
// allocation rounding. MP3 has variable frames, up to 1441 bytes at 32 kHz.
function checkHiMdSpace (bytes, free, frameBytes, blockSize, audioSize, pcm = false) {
  if (!Number.isFinite(free)) throw new Error('Could not verify free space on the Hi-MD disc.')
  const payload = frameBytes
    ? Math.floor((audioSize - (pcm ? 0 : 1)) / frameBytes) * frameBytes
    : audioSize - 1441
  const required = (Math.ceil(bytes / payload) + 1) * blockSize
  if (required > free) throw new Error('Not enough space on the Hi-MD disc for this track.')
}

// Hi-MD reports filesystem bytes. Rounded MB labels lose precision and can
// have different units. NetMD uses SP playing time for both quantities.
function storageMeter (info) {
  const { parseTime, formatDuration } = require('./tracklist')
  const bytes = 'freeBytes' in info
  const used = bytes ? info.usedBytes : parseTime(info.recordedTime)
  const free = bytes ? info.freeBytes : parseTime(info.availableTime)
  const valid = Number.isFinite(used) && Number.isFinite(free) && used >= 0 && free >= 0 && used + free > 0
  const percent = valid ? Math.round(100 * used / (used + free)) : null
  const label = bytes ? info.availableTime : info.availableTime && formatDuration(free)
  return { percent, freeText: label ? label + ' free' : '' }
}

module.exports = { storageMeter, planFit, MODE_FACTOR, checkHiMdSpace }
