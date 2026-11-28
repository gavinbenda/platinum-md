// Preparing titles for a NetMD disc. Pure functions, tested in
// test/tracklist/titles.test.js.
//
// A NetMD track has two titles: a half-width one (ASCII plus half-width kana,
// which every player shows) and an optional full-width one (Shift-JIS, which
// Japanese-capable players show instead). netmd-js sanitises both when it writes
// them; here we pick what to write.

// Typographic punctuation the half-width sanitiser would otherwise turn into
// spaces: "Half‐Decade" became "Half Decade", “Quote” became " Quote ".
const PUNCTUATION = [
  [/[\u2010-\u2015\u2212\uFE58\uFE63]/g, '-'],
  [/[\u2018\u2019\u201A\u201B\u2032]/g, "'"],
  [/[\u201C\u201D\u201E\u201F\u2033]/g, '"'],
  [/\u2026/g, '...'],
  [/[\u00A0\u2000-\u200B\u202F\u205F]/g, ' ']
]

// Kana, CJK ideographs, and full-width forms: worth a full-width title.
const NEEDS_FULL_WIDTH = /[\u3000-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/

function halfWidthTitle (title) {
  let text = String(title == null ? '' : title)
  for (const [pattern, replacement] of PUNCTUATION) text = text.replace(pattern, replacement)
  return text
}

// '' when the half-width title says it all. An empty full-width title is still
// written on rename, to clear one left over from an earlier Japanese title.
function fullWidthTitle (title) {
  const text = String(title == null ? '' : title)
  return NEEDS_FULL_WIDTH.test(text) ? text : ''
}

// The title a track is sent as, from the user's format ("%title% - %artist%").
// A separator only survives between two parts that both have a value, so a
// missing artist gives "Title", not "Title - " (or "Title - No Artist").
function formatTrackTitle (format, { title = '', artist = '', trackNo = '' } = {}) {
  const values = {
    '%title%': String(title || ''),
    '%artist%': artist === 'No Artist' ? '' : String(artist || ''),
    '%trackno%': trackNo === 0 ? '' : String(trackNo || '')
  }
  const parts = String(format || '%title%').split(/(%title%|%artist%|%trackno%)/)
  if (parts.length === 1) return parts[0]
  const last = parts.length - 2 // index of the final placeholder
  let out = ''
  let kept = -1
  for (let i = 1; i < parts.length; i += 2) {
    const value = values[parts[i]].trim()
    if (!value) continue
    // The text before this part: the template's lead-in if it's the first
    // placeholder, otherwise the separator that followed the previous kept part
    out += kept === -1 ? (i === 1 ? parts[0] : '') : parts[kept + 1]
    out += value
    kept = i
  }
  if (kept === last) out += parts[last + 1]
  return out.trim()
}

// The reverse of formatTrackTitle, for tagging downloads: split a disc track
// title back into { title, artist, trackNo } using the same format. A title
// that doesn't fit the format is returned whole as the title.
function parseTrackTitle (format, text) {
  const value = String(text || '').trim()
  const parts = String(format || '%title%').split(/(%title%|%artist%|%trackno%)/)
  const keys = []
  const pattern = parts.map((part, i) => {
    if (i % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    keys.push(part)
    return part === '%trackno%' ? '(\\d+)' : '(.+?)'
  }).join('')
  const match = value.match(new RegExp('^' + pattern + '$'))
  if (!match || !keys.includes('%title%')) return { title: value, artist: '', trackNo: '' }
  const found = {}
  keys.forEach((key, i) => { found[key] = match[i + 1].trim() })
  return { title: found['%title%'] || value, artist: found['%artist%'] || '', trackNo: found['%trackno%'] || '' }
}

// A name for a disc that just got one album: "Artist - Album" (just the album
// when its tracks are by several artists), or null when they aren't one album
function suggestedDiscName (tracks) {
  const unique = values => [...new Set(values.map(v => String(v || '').trim()).filter(v => v && v !== '-' && v !== 'No Artist'))]
  const albums = unique(tracks.map(t => t.album))
  if (albums.length !== 1) return null
  const artists = unique(tracks.map(t => t.albumArtist || t.artist))
  return artists.length === 1 ? `${artists[0]} - ${albums[0]}` : albums[0]
}

module.exports = { halfWidthTitle, fullWidthTitle, formatTrackTitle, parseTrackTitle, suggestedDiscName }
