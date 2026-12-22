// Track listings: export a disc's titles and times, and read titles back from
// a file to apply to a disc. Pure functions, no Electron, so they can be tested
// in plain Node (test/tracklist/tracklist.test.js).
//
// Formats: CUE sheet, plain text, CSV, JSON. Importing only ever changes
// titles; audio is never touched.

// Track times come from the engines as "HH:MM:SS+FFF" (netmd-js, 512 parts per
// second) or "HH:MM:SS.FF" (hundredths). Returns seconds as a float.
function parseTime (value) {
  if (typeof value === 'number') return value
  if (!value || typeof value !== 'string') return 0
  const match = value.trim().match(/^(?:(\d+):)?(\d+):(\d+)(?:([+.])(\d+))?$/)
  if (!match) return 0
  const [, h, m, s, sep, frac] = match
  let seconds = (parseInt(h || '0', 10) * 3600) + (parseInt(m, 10) * 60) + parseInt(s, 10)
  if (frac) seconds += sep === '+' ? parseInt(frac, 10) / 512 : parseInt(frac, 10) / Math.pow(10, frac.length)
  return seconds
}

// 3:42, or 1:02:03 past an hour
function formatDuration (seconds) {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

// CUE INDEX times are MM:SS:FF with 75 frames per second, minutes unbounded
function cueTime (seconds) {
  const frames = Math.round(seconds * 75)
  const m = Math.floor(frames / (75 * 60))
  const s = Math.floor(frames / 75) % 60
  const f = frames % 75
  return [m, s, f].map(n => String(n).padStart(2, '0')).join(':')
}

function cueQuote (text) {
  return '"' + String(text).replace(/"/g, "'") + '"'
}

function cleanTitle (name) {
  return String(name == null ? '' : name).trim()
}

// Normalise what the UI holds (info + tracks + groups) into one listing
function buildListing ({ info = {}, tracks = [], groups = [] }) {
  const groupOf = {}
  for (const group of groups || []) {
    for (const track of group.tracks || []) {
      if (group.name && group.name !== 'All Tracks') groupOf[track.id] = group.name
    }
  }
  return {
    title: cleanTitle(info.title),
    device: info.device || '',
    tracks: tracks.map(track => ({
      number: track.no + 1,
      title: cleanTitle(track.name),
      seconds: parseTime(track.time),
      format: track.format || '',
      group: groupOf[track.no] || ''
    }))
  }
}

function toCue (listing, audioFile) {
  const lines = []
  if (listing.title) lines.push('TITLE ' + cueQuote(listing.title))
  // The file name is a placeholder: a disc has no single image file. Tools that
  // read titles from a CUE ignore it; tools that split audio need it changed.
  lines.push('FILE ' + cueQuote(audioFile || (listing.title || 'disc') + '.wav') + ' WAVE')
  let offset = 0
  for (const track of listing.tracks) {
    lines.push(`  TRACK ${String(track.number).padStart(2, '0')} AUDIO`)
    if (track.title) lines.push('    TITLE ' + cueQuote(track.title))
    lines.push('    INDEX 01 ' + cueTime(offset))
    offset += track.seconds
  }
  return lines.join('\r\n') + '\r\n'
}

function toText (listing) {
  const lines = []
  if (listing.title) lines.push(listing.title, '')
  const width = String(listing.tracks.length).length < 2 ? 2 : String(listing.tracks.length).length
  for (const track of listing.tracks) {
    lines.push(`${String(track.number).padStart(width, '0')}. ${track.title || 'Untitled'} (${formatDuration(track.seconds)})`)
  }
  const total = listing.tracks.reduce((sum, track) => sum + track.seconds, 0)
  if (listing.tracks.length) lines.push('', `${listing.tracks.length} ${listing.tracks.length === 1 ? 'track' : 'tracks'}, ${formatDuration(total)}`)
  return lines.join('\n') + '\n'
}

function csvField (value) {
  const text = String(value)
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

function toCsv (listing) {
  const rows = [['Track', 'Title', 'Duration', 'Seconds', 'Format', 'Group']]
  for (const track of listing.tracks) {
    rows.push([track.number, track.title, formatDuration(track.seconds), track.seconds.toFixed(2), track.format, track.group])
  }
  return rows.map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n'
}

function toJson (listing) {
  return JSON.stringify({
    format: 'platinum-md-tracklist',
    version: 1,
    title: listing.title,
    device: listing.device,
    tracks: listing.tracks.map(track => ({ ...track, seconds: Math.round(track.seconds * 100) / 100 }))
  }, null, 2) + '\n'
}

const EXPORTERS = {
  cue: { label: 'CUE sheet', extension: 'cue', write: toCue },
  txt: { label: 'Plain text', extension: 'txt', write: toText },
  csv: { label: 'CSV', extension: 'csv', write: toCsv },
  json: { label: 'JSON', extension: 'json', write: toJson }
}

function exportListing (listing, format) {
  const exporter = EXPORTERS[format]
  if (!exporter) throw new Error('Unknown track list format: ' + format)
  return exporter.write(listing)
}

// ---- Import -----------------------------------------------------------------
// Every parser returns { title, tracks: [{ number, title, performer? }] }.

function unquote (text) {
  const trimmed = text.trim()
  const match = trimmed.match(/^"(.*)"$/)
  return match ? match[1] : trimmed
}

function parseCue (content) {
  const result = { title: '', performer: '', tracks: [] }
  let current = null
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim()
    const match = line.match(/^(\S+)\s*(.*)$/)
    if (!match) continue
    const keyword = match[1].toUpperCase()
    const rest = match[2]
    if (keyword === 'TRACK') {
      const number = parseInt(rest, 10)
      current = { number, title: '', performer: '' }
      result.tracks.push(current)
    } else if (keyword === 'TITLE') {
      if (current) current.title = unquote(rest)
      else result.title = unquote(rest)
    } else if (keyword === 'PERFORMER') {
      if (current) current.performer = unquote(rest)
      else result.performer = unquote(rest)
    }
  }
  return result
}

// One CSV row into fields, honouring quotes
function splitCsvLine (line) {
  const fields = []
  let field = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { field += '"'; i++ } else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { fields.push(field); field = '' } else field += char
  }
  fields.push(field)
  return fields
}

function parseCsv (content) {
  const lines = content.split(/\r?\n/).filter(line => line.trim())
  if (!lines.length) return { title: '', tracks: [] }
  const header = splitCsvLine(lines[0]).map(cell => cell.trim().toLowerCase())
  const titleCol = header.indexOf('title')
  const numberCol = header.findIndex(cell => cell === 'track' || cell === 'no' || cell === '#' || cell === 'number')
  const hasHeader = titleCol >= 0
  const rows = (hasHeader ? lines.slice(1) : lines).map(splitCsvLine)
  return {
    title: '',
    tracks: rows.map((row, i) => ({
      number: numberCol >= 0 && parseInt(row[numberCol], 10) > 0 ? parseInt(row[numberCol], 10) : i + 1,
      // Without a header, take the first non-numeric column as the title
      title: (hasHeader ? row[titleCol] : row.find(cell => cell.trim() && !/^\d+$/.test(cell.trim())) || '').trim()
    }))
  }
}

function parseJson (content) {
  const data = JSON.parse(content)
  const list = Array.isArray(data) ? data : data.tracks || []
  return {
    title: Array.isArray(data) ? '' : cleanTitle(data.title),
    tracks: list.map((track, i) => typeof track === 'string'
      ? { number: i + 1, title: track.trim() }
      : { number: track.number || i + 1, title: cleanTitle(track.title || track.name) })
  }
}

// Plain text: one title per line. Strips leading "01.", "1 -", "1)" numbering
// and a trailing "(3:42)" or "3:42" duration, so our own export reads back in.
function parseText (content) {
  const lines = content.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    // Drop our own summary line ("12 tracks, 48:10")
    .filter(line => !/^\d+ tracks?, [\d:]+$/.test(line))
  const numbered = /^(\d{1,3})\s*[.):-]?\s+(.*)$/
  const isTrackLine = line => numbered.test(line)
  // A first line that isn't numbered, when the rest are, is the disc title
  let title = ''
  if (lines.length > 1 && !isTrackLine(lines[0]) && lines.slice(1).some(isTrackLine)) title = lines.shift()
  // So is one that starts with a number ("24 Hours"), when track 1 comes next
  const numberOf = line => isTrackLine(line) ? parseInt(line, 10) : null
  if (!title && lines.length > 1 && lines.every(isTrackLine) && numberOf(lines[0]) !== 0 && numberOf(lines[1]) === 1) title = lines.shift()
  const body = lines
  // Only treat leading digits as numbering when every line has them, so an
  // unnumbered "99 Problems" keeps its title
  const allNumbered = body.every(isTrackLine)
  return {
    title,
    tracks: body.map((line, i) => {
      const match = allNumbered ? line.match(numbered) : null
      const text = (match ? match[2] : line).replace(/\s*\(?\b\d{1,2}:\d{2}(?::\d{2})?\)?\s*$/, '').trim()
      // "Untitled" is what our export writes for a blank title
      return { number: match ? parseInt(match[1], 10) : i + 1, title: text === 'Untitled' ? '' : text }
    })
  }
}

function detectFormat (filename, content) {
  const extension = (filename || '').split('.').pop().toLowerCase()
  if (['cue', 'csv', 'json', 'txt'].includes(extension)) return extension
  const start = content.trimStart()
  if (start.startsWith('{') || start.startsWith('[')) return 'json'
  if (/^\s*(REM|TITLE|PERFORMER|FILE)\b/im.test(content) && /^\s*TRACK\s+\d+/im.test(content)) return 'cue'
  return 'txt'
}

function parseListing (content, filename) {
  const text = content.replace(/^\uFEFF/, '')
  const format = detectFormat(filename, text)
  const parsers = { cue: parseCue, csv: parseCsv, json: parseJson, txt: parseText }
  const parsed = parsers[format](text)
  return { format, ...parsed }
}

// Line up imported titles against the disc. Matching is by position (track
// numbers in the file are kept for display only), since a disc's order is what
// the user sees. includePerformer prefixes "Artist - " where the CUE has one.
function planTitles (discTracks, imported, { includePerformer = false } = {}) {
  return discTracks.map((track, i) => {
    const source = imported.tracks[i]
    let next = source ? source.title : ''
    if (next && includePerformer && source.performer) next = source.performer + ' - ' + next
    const current = cleanTitle(track.name)
    return {
      no: track.no,
      current,
      next: next || current,
      changed: Boolean(next) && next !== current
    }
  })
}

module.exports = {
  parseTime,
  formatDuration,
  cueTime,
  buildListing,
  exportListing,
  EXPORTERS,
  parseListing,
  planTitles
}
