const test = require('node:test')
const assert = require('node:assert')
const {
  parseTime, formatDuration, cueTime, buildListing, exportListing, parseListing, planTitles
} = require('../../src/renderer/tracklist')

const disc = {
  info: { title: 'Night Drive', device: 'Sony MZ-RH1' },
  tracks: [
    { no: 0, name: 'Intro', time: '00:01:30+256', format: 'SP' },
    { no: 1, name: 'Say "Hello", World', time: '00:03:42+000', format: 'LP2' },
    { no: 2, name: ' ', time: '00:00:59.50', format: 'SP' }
  ],
  groups: [{ name: 'Side A', tracks: [{ id: 0 }, { id: 1 }] }]
}

test('parses both engine time formats', () => {
  assert.strictEqual(parseTime('00:01:30+256'), 90.5)
  assert.strictEqual(parseTime('00:00:59.50'), 59.5)
  assert.strictEqual(parseTime('01:00:00+000'), 3600)
  assert.strictEqual(parseTime('3:42'), 222)
  assert.strictEqual(parseTime(''), 0)
  assert.strictEqual(formatDuration(222), '3:42')
  assert.strictEqual(formatDuration(3723), '1:02:03')
  assert.strictEqual(cueTime(90.5), '01:30:38')
  assert.strictEqual(cueTime(3600), '60:00:00')
})

test('builds a listing with groups and blank titles', () => {
  const listing = buildListing(disc)
  assert.strictEqual(listing.title, 'Night Drive')
  assert.deepStrictEqual(listing.tracks.map(t => t.group), ['Side A', 'Side A', ''])
  assert.strictEqual(listing.tracks[2].title, '')
})

test('CUE export has cumulative INDEX times and reads back', () => {
  const cue = exportListing(buildListing(disc), 'cue')
  assert.match(cue, /TITLE "Night Drive"/)
  assert.match(cue, /TRACK 01 AUDIO\r\n {4}TITLE "Intro"\r\n {4}INDEX 01 00:00:00/)
  assert.match(cue, /TRACK 02 AUDIO\r\n {4}TITLE "Say 'Hello', World"\r\n {4}INDEX 01 01:30:38/)
  assert.match(cue, /TRACK 03 AUDIO\r\n {4}INDEX 01 05:12:38/)
  const back = parseListing(cue, 'disc.cue')
  assert.strictEqual(back.format, 'cue')
  assert.strictEqual(back.title, 'Night Drive')
  assert.deepStrictEqual(back.tracks.map(t => t.title), ['Intro', "Say 'Hello', World", ''])
})

test('text export reads back, numbering and durations stripped', () => {
  const text = exportListing(buildListing(disc), 'txt')
  assert.strictEqual(text.split('\n')[2], '01. Intro (1:31)')
  const back = parseListing(text, 'list.txt')
  assert.strictEqual(back.title, 'Night Drive')
  assert.deepStrictEqual(back.tracks.map(t => t.title), ['Intro', 'Say "Hello", World', ''])
})

test('CSV export quotes fields and reads back', () => {
  const csv = exportListing(buildListing(disc), 'csv')
  assert.match(csv, /2,"Say ""Hello"", World",3:42,222.00,LP2,Side A/)
  const back = parseListing(csv, 'list.csv')
  assert.deepStrictEqual(back.tracks.map(t => t.title), ['Intro', 'Say "Hello", World', ''])
})

test('JSON export reads back', () => {
  const json = exportListing(buildListing(disc), 'json')
  const back = parseListing(json, 'list.json')
  assert.strictEqual(back.title, 'Night Drive')
  assert.deepStrictEqual(back.tracks.map(t => t.title), ['Intro', 'Say "Hello", World', ''])
  assert.deepStrictEqual(parseListing('["a","b"]', 'x.json').tracks.map(t => t.title), ['a', 'b'])
})

test('plain text without numbering keeps leading digits', () => {
  const back = parseListing('99 Problems\n1979\nSong 2\n', 'list.txt')
  assert.deepStrictEqual(back.tracks.map(t => t.title), ['99 Problems', '1979', 'Song 2'])
})

test('detects format from content when the extension is unknown', () => {
  const cue = 'PERFORMER "Band"\nTITLE "Album"\nFILE "a.flac" WAVE\n  TRACK 01 AUDIO\n    TITLE "One"\n    PERFORMER "Band"\n'
  const parsed = parseListing(cue, 'paste')
  assert.strictEqual(parsed.format, 'cue')
  assert.strictEqual(parsed.tracks[0].performer, 'Band')
})

test('plans title changes by position, with optional performer', () => {
  const imported = { tracks: [{ title: 'Intro' }, { title: 'New Two', performer: 'Band' }] }
  const plan = planTitles(disc.tracks, imported)
  assert.deepStrictEqual(plan.map(p => [p.next, p.changed]), [['Intro', false], ['New Two', true], ['', false]])
  const withArtist = planTitles(disc.tracks, imported, { includePerformer: true })
  assert.strictEqual(withArtist[1].next, 'Band - New Two')
})

test('a disc title that starts with a number is not taken for a track', () => {
  const read = text => parseListing(text, 'list.txt')
  for (const title of ['24 Hours', '1 Giant Leap']) {
    const back = read(exportListing(buildListing({ ...disc, info: { title } }), 'txt'))
    assert.strictEqual(back.title, title)
    assert.deepStrictEqual(back.tracks.map(t => t.title), ['Intro', 'Say "Hello", World', ''])
  }
  // Numbered lists without a title, one track long or starting at 0
  const single = read('01. Only (3:42)\n\n1 track, 3:42\n')
  assert.deepStrictEqual([single.title, single.tracks.map(t => t.title)], ['', ['Only']])
  assert.deepStrictEqual(read('0. Hidden\n1. First\n').tracks.map(t => t.title), ['Hidden', 'First'])
})

test('a blank title with a performer leaves the track as it is', () => {
  const [row] = planTitles([{ no: 0, name: 'Intro' }], { tracks: [{ title: '', performer: 'Band' }] }, { includePerformer: true })
  assert.deepStrictEqual([row.next, row.changed], ['Intro', false])
})
