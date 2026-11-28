const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { tocFromMacPlist, fakeBackend } = require('../../src/main/cd/backends')
const { createCdService, wavHeader } = require('../../src/main/cd')

// The shape of a real macOS .TOC.plist (cddafs), trimmed to the keys we read
const macPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Format 0x02 TOC Data</key><data>AAAA</data>
  <key>Sessions</key>
  <array>
    <dict>
      <key>First Track</key><integer>1</integer>
      <key>Last Track</key><integer>3</integer>
      <key>Leadout Block</key><integer>121973</integer>
      <key>Session Number</key><integer>1</integer>
      <key>Track Array</key>
      <array>
        <dict><key>Data</key><false/><key>Point</key><integer>1</integer><key>Start Block</key><integer>150</integer></dict>
        <dict><key>Data</key><false/><key>Point</key><integer>2</integer><key>Start Block</key><integer>14581</integer></dict>
        <dict><key>Data</key><true/><key>Point</key><integer>3</integer><key>Start Block</key><integer>37632</integer></dict>
      </array>
    </dict>
  </array>
</dict>
</plist>`

test('reads a macOS .TOC.plist (blocks include the 150-sector pregap)', () => {
  const toc = tocFromMacPlist(macPlist)
  assert.deepStrictEqual(toc.tracks, [
    { number: 1, lba: 0, audio: true },
    { number: 2, lba: 14431, audio: true },
    { number: 3, lba: 37482, audio: false }
  ])
  assert.strictEqual(toc.leadoutLba, 121823)
})

function makeFakeCd () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-fakecd-'))
  // Two tracks of 1.5 s and 0.75 s of a recognisable ramp
  const lengths = [66150, 33075]
  lengths.forEach((frames, i) => {
    const pcm = Buffer.alloc(frames * 4)
    for (let f = 0; f < frames; f++) { pcm.writeInt16LE((f + i * 1000) % 30000, f * 4); pcm.writeInt16LE(-((f + i * 1000) % 30000), f * 4 + 2) }
    fs.writeFileSync(path.join(dir, `0${i + 1} track.wav`), Buffer.concat([wavHeader(pcm.length), pcm]))
  })
  return dir
}

test('lists a disc, computes its ID and rips a track sample-exact', async () => {
  const dir = makeFakeCd()
  const service = createCdService({ backend: fakeBackend(dir), userAgent: 'test' })
  const [disc] = await service.listDiscs()
  assert.strictEqual(disc.tracks.length, 2)
  assert.strictEqual(disc.tracks[0].sectors, Math.ceil(66150 * 4 / 2352))
  assert.match(disc.discId, /^[A-Za-z0-9._-]{27}-$/)

  const out = path.join(dir, 'rip.wav')
  const progress = []
  const result = await service.rip({ drive: disc.drive, lba: disc.tracks[0].lba, sectors: disc.tracks[0].sectors, out }, p => progress.push(p))
  assert.strictEqual(result.unreadable, 0)
  assert.strictEqual(progress[progress.length - 1], 100)
  const ripped = fs.readFileSync(out)
  assert.strictEqual(ripped.readUInt32LE(40), disc.tracks[0].sectors * 2352)
  const original = fs.readFileSync(path.join(dir, '01 track.wav')).subarray(44)
  assert.ok(ripped.subarray(44, 44 + original.length).equals(original))
})

test('unreadable sectors become silence and are counted', async () => {
  const dir = makeFakeCd()
  const backend = fakeBackend(dir)
  const open = backend.open
  backend.open = id => {
    const reader = open(id)
    return { ...reader, read: async (lba, count) => { if (lba <= 5 && lba + count > 5) throw new Error('bad sector'); return reader.read(lba, count) } }
  }
  const service = createCdService({ backend, userAgent: 'test' })
  const [disc] = await service.listDiscs()
  const result = await service.rip({ drive: disc.drive, lba: 0, sectors: 20, out: path.join(dir, 'bad.wav') })
  assert.strictEqual(result.unreadable, 1)
})

test('lookups identify the app and retry when MusicBrainz is busy', async () => {
  const calls = []
  let busy = 1
  const fetchImpl = async (url, options) => {
    calls.push({ url, agent: options.headers['User-Agent'] })
    if (busy-- > 0) return { status: 503, ok: false }
    return { status: 200, ok: true, json: async () => require('./fixtures/discid-lookup.json') }
  }
  const service = createCdService({ backend: null, userAgent: 'Platinum-MD/2.0.0 ( https://github.com/gavinbenda/platinum-md )', fetchImpl })
  const disc = { discId: 'eesK3_f3SLa0sPfca3B8t4oTMn8-', toc: { first: 1, last: 6, offsets: [150, 14581, 37632, 60496, 81619, 107244], leadout: 121973 } }
  const releases = await service.lookup(disc)
  assert.strictEqual(releases[0].title, 'Dark Side of the Moon')
  assert.strictEqual(calls.length, 2)
  assert.match(calls[0].url, /discid\/eesK3_f3SLa0sPfca3B8t4oTMn8-\?toc=1\+6\+121973\+150/)
  assert.match(calls[0].agent, /^Platinum-MD\//)
})

test('cover art falls back to the album when the edition has none', async () => {
  const urls = []
  const fetchImpl = async url => {
    urls.push(url)
    if (url.includes('/release-group/')) return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer, headers: { get: () => 'image/jpeg' } }
    return { ok: false, status: 404 }
  }
  const service = createCdService({ backend: null, userAgent: 'test', fetchImpl })
  const art = await service.cover({ id: 'rel', cover: false, releaseGroup: 'rg' })
  assert.deepStrictEqual(urls, ['https://coverartarchive.org/release-group/rg/front-500'])
  assert.deepStrictEqual([...art.data], [1, 2, 3])
  assert.strictEqual(await service.cover({ id: 'rel', cover: false, releaseGroup: '' }), null)
})
