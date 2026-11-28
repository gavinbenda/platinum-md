// MusicBrainz disc IDs and lookups for audio CDs. Plain CommonJS, tested in
// test/cd/discid.test.js.
//
// A TOC here is { first, last, offsets, leadout }: track numbers, each audio
// track's start sector, and the lead-out sector, all as MusicBrainz counts them
// (logical block address + 150, the 2-second pregap).
const crypto = require('crypto')

const hex = (value, width) => value.toString(16).toUpperCase().padStart(width, '0')

// https://musicbrainz.org/doc/Disc_ID_Calculation
function discId ({ first, last, offsets, leadout }) {
  let text = hex(first, 2) + hex(last, 2) + hex(leadout, 8)
  for (let i = 0; i < 99; i++) text += hex(offsets[i] || 0, 8)
  return crypto.createHash('sha1').update(text, 'ascii').digest('base64')
    .replace(/\+/g, '.').replace(/\//g, '_').replace(/=/g, '-')
}

// The "toc" parameter that lets MusicBrainz find a near match by track
// lengths when the exact disc ID isn't in its database
function tocParam ({ first, last, offsets, leadout }) {
  return [first, last, leadout, ...offsets].join('+')
}

// Build a TOC from drive data. tracks: [{ number, lba, audio }] in disc order,
// leadoutLba: where the last session ends. An Enhanced CD has a data track
// after the audio in a second session; MusicBrainz then ends the disc at the
// last audio track, 11400 sectors before that data track starts.
function tocFromTracks (tracks, leadoutLba) {
  const audio = tracks.filter(track => track.audio)
  if (!audio.length) return null
  const lastAudio = audio[audio.length - 1]
  const dataAfter = tracks.find(track => !track.audio && track.number > lastAudio.number)
  const leadout = (dataAfter ? dataAfter.lba - 11400 : leadoutLba) + 150
  return {
    first: audio[0].number,
    last: lastAudio.number,
    offsets: audio.map(track => track.lba + 150),
    leadout
  }
}

function artistName (credits) {
  return (credits || []).map(credit => credit.name + (credit.joinphrase || '')).join('')
}

// Turn a /ws/2/discid response into the releases that contain this disc:
// [{ id, title, artist, date, country, cover, releaseGroup, medium: { position, count }, tracks: [{ title, artist }] }]
function parseLookup (response, id) {
  const releases = []
  for (const release of response.releases || []) {
    const media = release.media || []
    const medium = media.find(m => (m.discs || []).some(disc => disc.id === id)) || media[0]
    if (!medium) continue
    const albumArtist = artistName(release['artist-credit'])
    releases.push({
      id: release.id,
      title: release.title,
      artist: albumArtist,
      date: release.date || '',
      country: release.country || '',
      cover: Boolean(release['cover-art-archive'] && release['cover-art-archive'].front),
      releaseGroup: (release['release-group'] && release['release-group'].id) || '',
      medium: { position: medium.position || 1, count: media.length, title: medium.title || '' },
      tracks: (medium.tracks || []).map(track => ({
        title: track.title || (track.recording && track.recording.title) || '',
        artist: artistName(track['artist-credit']) || albumArtist
      }))
    })
  }
  return releases
}

module.exports = { discId, tocParam, tocFromTracks, parseLookup }
