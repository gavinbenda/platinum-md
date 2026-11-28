// Will a transfer fit on the disc? Pure, tested in test/tracklist/discspace.test.js.
//
// NetMD reports free space as SP recording time. LP2 packs twice as much audio
// into the same space and LP4 four times. Each track also rounds up to whole
// disc sectors (11 sound groups, about 0.13 s of SP), so allow a little per track.
const MODE_FACTOR = { SP: 1, LP2: 2, LP4: 4 }
const PER_TRACK_SECONDS = 0.25

// tracks: [{ seconds }] in transfer order; freeSeconds: SP time left on the disc.
// Returns { needed, available, fit, overflow } with needed/available in the
// chosen mode's playing time, and fit/overflow as indices into tracks.
function planFit (tracks, freeSeconds, mode = 'SP') {
  const factor = MODE_FACTOR[mode] || 1
  const available = Math.max(0, freeSeconds) * factor
  let needed = 0
  const fit = []
  const overflow = []
  tracks.forEach((track, i) => {
    needed += (track.seconds || 0) + PER_TRACK_SECONDS
    if (needed <= available) fit.push(i)
    else overflow.push(i)
  })
  return { needed, available, fit, overflow }
}

module.exports = { planFit, MODE_FACTOR }
