const test = require('node:test')
const assert = require('node:assert')
const { halfWidthTitle, fullWidthTitle, suggestedDiscName } = require('../../src/renderer/titles')
const { sanitizeHalfWidthTitle } = require('netmd-js/dist/utils')

test('typographic punctuation survives onto the disc', () => {
  assert.strictEqual(sanitizeHalfWidthTitle(halfWidthTitle('Half‐Decade Hangover')), 'Half-Decade Hangover')
  assert.strictEqual(sanitizeHalfWidthTitle(halfWidthTitle('Señor “Quote” – Don’t…')), 'Senor "Quote" - Don\'t...')
})

test('accented Latin stays half-width only', () => {
  assert.strictEqual(fullWidthTitle('Tårarna'), '')
  assert.strictEqual(sanitizeHalfWidthTitle(halfWidthTitle('Tårarna')), 'Tararna')
})

test('Japanese titles get a full-width title too', () => {
  assert.strictEqual(fullWidthTitle('東京事変 - 群青日和'), '東京事変 - 群青日和')
  assert.strictEqual(fullWidthTitle('Tweet! Tweet! スパゲッティなう！！'), 'Tweet! Tweet! スパゲッティなう！！')
  assert.strictEqual(fullWidthTitle('Plain title'), '')
})

test('track title format drops separators around missing parts', () => {
  const { formatTrackTitle } = require('../../src/renderer/titles')
  const f = '%title% - %artist%'
  assert.strictEqual(formatTrackTitle(f, { title: 'Lithium', artist: 'Nirvana' }), 'Lithium - Nirvana')
  assert.strictEqual(formatTrackTitle(f, { title: 'Lithium', artist: '' }), 'Lithium')
  assert.strictEqual(formatTrackTitle(f, { title: 'Lithium', artist: 'No Artist' }), 'Lithium')
  assert.strictEqual(formatTrackTitle('%trackno%. %title% - %artist%', { title: 'Polly', artist: 'Nirvana', trackNo: 6 }), '6. Polly - Nirvana')
  assert.strictEqual(formatTrackTitle('%trackno%. %title% - %artist%', { title: 'Polly', artist: 'Nirvana', trackNo: '' }), 'Polly - Nirvana')
  assert.strictEqual(formatTrackTitle('%trackno%. %title% - %artist%', { title: 'Polly', artist: '', trackNo: 6 }), '6. Polly')
  assert.strictEqual(formatTrackTitle('%artist% / %trackno% / %title%', { title: 'Breed', artist: 'Nirvana', trackNo: '' }), 'Nirvana / Breed')
  assert.strictEqual(formatTrackTitle('[%title%]', { title: 'Drain You' }), '[Drain You]')
  assert.strictEqual(formatTrackTitle('AC/DC - %title%', { title: 'Thunderstruck' }), 'AC/DC - Thunderstruck')
})

test('splits a disc title back into title and artist using the format', () => {
  const { parseTrackTitle } = require('../../src/renderer/titles')
  assert.deepStrictEqual(parseTrackTitle('%title% - %artist%', 'Lithium - Nirvana'), { title: 'Lithium', artist: 'Nirvana', trackNo: '' })
  // Titles that contain the separator themselves: the first part is the title
  assert.deepStrictEqual(parseTrackTitle('%title% - %artist%', 'Smells Like Teen Spirit - Nirvana'), { title: 'Smells Like Teen Spirit', artist: 'Nirvana', trackNo: '' })
  assert.deepStrictEqual(parseTrackTitle('%artist% / %title%', 'Nirvana / Polly'), { title: 'Polly', artist: 'Nirvana', trackNo: '' })
  assert.deepStrictEqual(parseTrackTitle('%trackno%. %title% - %artist%', '6. Polly - Nirvana'), { title: 'Polly', artist: 'Nirvana', trackNo: '6' })
  // Doesn't fit the format: the whole thing is the title
  assert.deepStrictEqual(parseTrackTitle('%title% - %artist%', 'Untitled1'), { title: 'Untitled1', artist: '', trackNo: '' })
  assert.deepStrictEqual(parseTrackTitle('%title% - %artist%', 'Note (1.5) [demo]'), { title: 'Note (1.5) [demo]', artist: '', trackNo: '' })
})

test('an album sent to an untitled disc suggests its name', () => {
  const track = (artist, album, albumArtist = '') => ({ artist, album, albumArtist })
  assert.strictEqual(suggestedDiscName([track('State Champs', 'The Finer Things'), track('State Champs', 'The Finer Things')]), 'State Champs - The Finer Things')
  // A compilation: the album artist, or just the album
  assert.strictEqual(suggestedDiscName([track('A', 'Hits', 'Various Artists'), track('B', 'Hits', 'Various Artists')]), 'Various Artists - Hits')
  assert.strictEqual(suggestedDiscName([track('A', 'Hits'), track('B', 'Hits')]), 'Hits')
  // Not one album: no suggestion
  assert.strictEqual(suggestedDiscName([track('A', 'One'), track('A', 'Two')]), null)
  assert.strictEqual(suggestedDiscName([track('No Artist', '-')]), null)
})
