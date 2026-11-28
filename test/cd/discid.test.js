const test = require('node:test')
const assert = require('node:assert')
const { discId, tocParam, tocFromTracks, parseLookup } = require('../../src/main/cd/discid')

// A real disc from MusicBrainz: its offsets, lead-out and published ID
const real = { first: 1, last: 6, offsets: [150, 14581, 37632, 60496, 81619, 107244], leadout: 121973 }

test('disc ID matches the one MusicBrainz publishes', () => {
  assert.strictEqual(discId(real), 'eesK3_f3SLa0sPfca3B8t4oTMn8-')
  assert.strictEqual(tocParam(real), '1+6+121973+150+14581+37632+60496+81619+107244')
})

test('a TOC from drive data adds the 150-sector pregap', () => {
  const tracks = real.offsets.map((offset, i) => ({ number: i + 1, lba: offset - 150, audio: true }))
  assert.deepStrictEqual(tocFromTracks(tracks, real.leadout - 150), real)
})

test('an Enhanced CD ends at the last audio track', () => {
  const tracks = [
    { number: 1, lba: 0, audio: true },
    { number: 2, lba: 20000, audio: true },
    { number: 3, lba: 60000, audio: false }
  ]
  const toc = tocFromTracks(tracks, 90000)
  assert.strictEqual(toc.last, 2)
  assert.strictEqual(toc.leadout, 60000 - 11400 + 150)
})

test('parses a lookup into releases with track titles', () => {
  const releases = parseLookup(require('./fixtures/discid-lookup.json'), 'eesK3_f3SLa0sPfca3B8t4oTMn8-')
  assert.ok(releases.length >= 1)
  const release = releases[0]
  assert.strictEqual(release.title, 'Dark Side of the Moon')
  assert.strictEqual(release.artist, 'Dune')
  assert.strictEqual(release.tracks.length, 6)
  assert.strictEqual(release.tracks[0].title, 'Dark Side of the Moon (radio mix)')
  assert.strictEqual(release.tracks[0].artist, 'Dune')
})
