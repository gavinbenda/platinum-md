// The Plex service (src/main/plex.js) against a fake plex.tv and server.
// plexjs uses the global fetch, so the fake is installed there too.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function fakePlex ({ downloadStatus = 200 } = {}) {
  const calls = []
  const audio = Buffer.alloc(300000, 7)
  const handler = async (input, init = {}) => {
    const url = String(input.url || input)
    calls.push(url)
    if (url.includes('plex.tv/api/v2/resources')) {
      return json([
        {
          name: 'Den',
          clientIdentifier: 'srv1',
          provides: 'server',
          owned: true,
          presence: true,
          accessToken: 'srvtoken',
          connections: [
            { protocol: 'https', address: 'relay', port: 8443, uri: 'https://relay.example', local: false, relay: true, IPv6: false },
            { protocol: 'https', address: '10.0.0.9', port: 32400, uri: 'https://lan.example', local: true, relay: false, IPv6: false }
          ]
        }
      ])
    }
    if (url.startsWith('https://relay.example')) throw new Error('relay should not be tried first')
    if (url.endsWith('/identity')) return json({ MediaContainer: { machineIdentifier: 'srv1' } })
    if (url.endsWith('/library/sections')) return json({ MediaContainer: { Directory: [{ key: '3', title: 'Music', type: 'artist' }, { key: '1', title: 'Films', type: 'movie' }] } })
    if (url.includes('/library/sections/3/all?type=8')) return json({ MediaContainer: { Metadata: [{ ratingKey: '10', title: 'Artist A', thumb: '/t/10' }] } })
    if (url.includes('/library/metadata/10/children')) return json({ MediaContainer: { Metadata: [{ ratingKey: '20', title: 'Album B', parentTitle: 'Artist A', year: 2001, leafCount: 1 }] } })
    if (url.includes('/library/metadata/20/children')) {
      return json({
        MediaContainer: {
          Metadata: [{
            ratingKey: '30',
            title: 'Song C',
            index: 1,
            parentIndex: 1,
            duration: 61000,
            grandparentTitle: 'Artist A',
            originalTitle: 'Guest D',
            parentTitle: 'Album B',
            parentYear: 2001,
            Media: [{ Part: [{ key: '/library/parts/99/123/file.flac', container: 'flac', size: audio.length }] }]
          }]
        }
      })
    }
    if (url.includes('/library/parts/99/')) {
      if (downloadStatus !== 200) return new Response('no', { status: downloadStatus })
      return new Response(audio, { status: 200, headers: { 'content-length': String(audio.length) } })
    }
    return json({}, 404)
  }
  return { handler, calls, audio }
}

function memoryStore (initial = {}) {
  const mem = new Map(Object.entries(initial))
  return { get: (k, d) => mem.has(k) ? mem.get(k) : d, set: (k, v) => mem.set(k, v), delete: k => mem.delete(k) }
}

async function withFake (options, fn) {
  const fake = fakePlex(options)
  const original = global.fetch
  global.fetch = fake.handler
  try {
    const { createPlexService } = require('../../src/main/plex.js')
    const service = createPlexService({ store: memoryStore({ plexToken: 'usertoken' }), fetchImpl: fake.handler })
    await fn(service, fake)
  } finally {
    global.fetch = original
  }
}

test('lists servers and connects to the local address first', () => withFake({}, async service => {
  const servers = await service.listServers()
  assert.deepStrictEqual(servers.map(s => [s.id, s.name, s.owned]), [['srv1', 'Den', true]])
  const chosen = await service.connect('srv1')
  assert.strictEqual(chosen.uri, 'https://lan.example')
  assert.strictEqual(chosen.token, 'srvtoken')
}))

test('browses music libraries, artists, albums and tracks', () => withFake({}, async service => {
  assert.deepStrictEqual(await service.libraries('srv1'), [{ key: '3', title: 'Music' }])
  assert.deepStrictEqual((await service.artists('srv1', '3')).map(a => a.title), ['Artist A'])
  assert.deepStrictEqual((await service.albums('srv1', '10')).map(a => [a.title, a.year]), [['Album B', 2001]])
  const [track] = await service.tracks('srv1', '20')
  assert.strictEqual(track.title, 'Song C')
  assert.strictEqual(track.artist, 'Guest D', 'a compilation\'s track artist')
  assert.strictEqual(track.albumArtist, 'Artist A')
  assert.strictEqual(track.seconds, 61)
  assert.strictEqual(track.partKey, '/library/parts/99/123/file.flac')
  assert.strictEqual(track.container, 'flac')
}))

test('downloads the original file with progress', () => withFake({}, async (service, fake) => {
  const out = path.join(os.tmpdir(), 'pmd-plex-test.flac')
  const seen = []
  const result = await service.download({ serverId: 'srv1', partKey: '/library/parts/99/123/file.flac', out, size: fake.audio.length }, p => seen.push(p))
  assert.strictEqual(result.bytes, fake.audio.length)
  assert.ok(fs.readFileSync(out).equals(fake.audio))
  assert.strictEqual(seen[seen.length - 1], 100)
  fs.unlinkSync(out)
}))

test('a server that doesn\'t allow downloads says so', () => withFake({ downloadStatus: 403 }, async service => {
  await assert.rejects(service.download({ serverId: 'srv1', partKey: '/library/parts/99/123/file.flac', out: path.join(os.tmpdir(), 'x.flac') }), /hasn't allowed downloads/)
}))

test('a download that can\'t be written fails instead of crashing or waiting', { timeout: 3000 }, () => withFake({}, async service => {
  const out = path.join(os.tmpdir(), 'pmd-no-such-folder', 'x.flac')
  await assert.rejects(service.download({ serverId: 'srv1', partKey: '/library/parts/99/123/file.flac', out }), { code: 'ENOENT' })
}))
