const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const vm = require('node:vm')
const { transformSync } = require('@babel/core')
const { read, write } = require('../../bench/lib/wav')

function loadSource (filename, mocks) {
  let source = fs.readFileSync(path.resolve(__dirname, '../../', filename), 'utf8')
  if (filename.endsWith('.vue')) source = source.split('<script>')[1].split('</script>')[0]
  const { code } = transformSync(source, {
    babelrc: false,
    configFile: false,
    presets: [['@babel/preset-env', { targets: { node: '18' } }]]
  })
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    // Image imports resolve to a URL under webpack; any string will do here
    require: name => Object.prototype.hasOwnProperty.call(mocks, name) ? mocks[name] : name.startsWith('@/assets/') ? name : require(name),
    console,
    Buffer,
    setTimeout,
    clearTimeout
  }, { filename })
  return module.exports.default || module.exports
}

const bus = { $emit () {} }
// A stand-in for the orchestrator (src/renderer/device): runs the work at once
// against whatever engine the test sets
const fakeDevice = {
  engine: {},
  state: { disc: null, status: 'ready' },
  run: async (_label, work) => work(fakeDevice.engine, () => {})
}
const baseMocks = {
  '@/device': { device: fakeDevice, start () {}, discLocked: () => false },
  '@/bus': bus,
  '@/atracdenc': {},
  '@/netmd/engines': {},
  '@/gapless': require('../../src/renderer/gapless'),
  '@/history': { history: () => ({ record () {} }) },
  './TrackListModal': {},
  '@/tracklist': require('../../src/renderer/tracklist'),
  '@/discspace': require('../../src/renderer/discspace'),
  '@/titles': require('../../src/renderer/titles'),
  '@/sources': require('../../src/renderer/sources'),
  '@/groups': require('../../src/renderer/groups'),
  '@/deviceIDs': {},
  '@/usb-device-monitor': {},
  '@electron/remote': {},
  'electron-store': class Store { get (_key, fallback) { return fallback } }
}

test('failed conversion reaches the transfer error handler', { timeout: 3000 }, async () => {
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', {
    ...baseMocks,
    '@/common': { convertAudio: async () => { throw new Error('decoder failed') } }
  })
  const state = { ...component.data(), dir: '/music/', conversionMode: 'LP2', fetchSource: component.methods.fetchSource }
  assert.equal(state.atracEncoder, 'atrac-encoder')
  await assert.rejects(component.methods.convert.call(state, 'song.wav', { title: 'Song', artist: 'Artist' }), /decoder failed/)
})

test('failed uploads are attempted only once', async () => {
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', { ...baseMocks, '@/common': {} })
  let attempts = 0
  await assert.rejects(component.methods.sendToPlayer.call({
    sendCommand: async () => { attempts++; throw new Error('connection lost') }
  }, 'song.wav', 'Song'), /connection lost/)
  assert.equal(attempts, 1)
})

test('mono audio is converted to stereo 44.1kHz PCM before encoding', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-convert-test-'))
  try {
    const input = path.join(temp, 'mono.wav')
    const output = path.join(temp, 'stereo.wav')
    write(input, { sampleRate: 22050, data: [Float64Array.from({ length: 22050 }, (_, i) => 0.4 * Math.sin(i / 10))] })
    const common = loadSource('src/renderer/common.js', { '@/bus': bus, './ffmpeg-path': require('../../src/renderer/ffmpeg-path') })
    await common.convertAudio(input, output)
    const wav = read(output)
    assert.equal(wav.channels, 2)
    assert.equal(wav.sampleRate, 44100)
    assert.deepEqual(wav.data[0], wav.data[1])
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('ATRAC WAV downloads finish conversion before replacing the original', async () => {
  const events = []
  const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', {
    ...baseMocks,
    'fs-extra': { move: async (...args) => events.push(['move', ...args]) },
    electron: { shell: { showItemInFolder: file => events.push(['reveal', file]) } },
    '@/common': {
      ensureDirSync () {},
      convertAudio: async (source, dest, _format, tags) => {
        assert.notEqual(source, dest)
        assert.deepEqual(tags, { title: 'Song', artist: 'Band', album: 'Disc', track: 1, tracks: 1 })
        await new Promise(resolve => setTimeout(resolve, 5))
        events.push(['converted', source, dest])
      }
    }
  })
  await component.methods.downloadTracks.call({
    selected: [{ no: 0, name: 'Song', format: 'LP2' }],
    downloadDir: '/downloads',
    info: { title: 'Disc' },
    downloadFormat: 'WAV',
    fetchTrack: async (_dir, _no, _name, format) => {
      assert.equal(format, 'LP2')
      return '/downloads/Disc/Song.wav'
    },
    downloadTags: () => ({ title: 'Song', artist: 'Band', album: 'Disc', track: 1, tracks: 1 })
  })
  assert.deepEqual(events.map(event => event[0]), ['converted', 'move', 'reveal'])
  assert.equal(events[2][1], '/downloads/Disc/Song.wav') // the converted file, selected in its folder
  assert.equal(events[1][1], events[0][2])
  assert.equal(events[1][2], '/downloads/Disc/Song.wav')
})

test('download failures release the busy state and preserve the source', async () => {
  const events = []
  const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', {
    ...baseMocks,
    '@/bus': { $emit: (_name, data) => events.push(data) },
    '@/common': {
      ensureDirSync () {},
      convertAudio: async () => { throw new Error('conversion failed') }
    },
    del: { sync: () => assert.fail('must preserve failed conversion input') },
    'fs-extra': { move: () => assert.fail('must not replace failed conversion input') }
  })
  await component.methods.downloadTracks.call({
    selected: [{ no: 0, name: 'Song', format: 'LP2' }],
    downloadDir: '/downloads',
    info: { title: 'Disc' },
    downloadFormat: 'WAV',
    fetchTrack: async () => '/downloads/Disc/Song.wav',
    downloadTags: () => ({})
  })
  assert.ok(events.some(event => event.error === 'conversion failed'))
  assert.equal(events.at(-1).isBusy, false)
})

test('deleting a single disc track asks first, and cancelling deletes nothing', async () => {
  const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', { ...baseMocks, '@/common': {} })
  const run = async answer => {
    const deleted = []
    const prompts = []
    const self = {
      tracks: [{ no: 0, name: 'Intro' }, { no: 1, name: 'Frozen - State Champs' }],
      groups: [],
      confirmAction: async message => { prompts.push(message); return answer },
      logged: (_type, _details, work) => work()
    }
    fakeDevice.engine = { deleteTrack: async (from, to) => deleted.push([from, to]) }
    self.perform = component.methods.perform.bind(self)
    self.namedGroups = component.methods.namedGroups.bind(self)
    self.deleteTracksKeepingGroups = component.methods.deleteTracksKeepingGroups.bind(self)
    await component.methods.deleteTrackSingle.call(self, 1)
    return { deleted, prompts }
  }
  const cancelled = await run(false)
  assert.deepEqual(cancelled.deleted, [])
  assert.match(cancelled.prompts[0], /Delete track 2, "Frozen - State Champs", from the disc\?/)
  const confirmed = await run(true)
  assert.deepEqual(confirmed.deleted, [[1, 1]])
})

test('a sent track is moved to the end of the target group and the group widened', async () => {
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', { ...baseMocks, '@/common': {} })
  const calls = []
  // The listing as re-read after the transfer: Side A = tracks 1-2, then two
  // ungrouped, then the new 5th track
  fakeDevice.state.disc = {
    tracks: [0, 1, 2, 3, 4].map(no => ({ no })),
    groups: [{ name: 'Side A', tracks: [{ id: 0 }, { id: 1 }] }, { name: '', tracks: [{ id: 2 }, { id: 3 }, { id: 4 }] }]
  }
  fakeDevice.engine = {
    moveTrack: async (from, to) => calls.push(['move', from, to]),
    setGroups: async groups => calls.push(['groups', groups])
  }
  await component.methods.placeInGroup.call({}, 'Side A')
  assert.deepEqual(calls, [['move', 4, 2], ['groups', [{ title: 'Side A', tracks: [0, 1, 2] }]]])
})

test('deleting a group deletes its tracks highest-first and shifts the later groups', async () => {
  const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', { ...baseMocks, '@/common': {} })
  const calls = []
  const self = {
    // Side A = 1-2, Live = 3-5, Side B = 6
    groups: [{ name: 'Side A', tracks: [{ id: 0 }, { id: 1 }] }, { name: 'Live', tracks: [{ id: 2 }, { id: 3 }, { id: 4 }] }, { name: 'Side B', tracks: [{ id: 5 }] }],
    confirmAction: async () => true,
    logged: (_type, _details, work) => work(),
    $bvModal: { msgBoxOk: async () => {} }
  }
  fakeDevice.engine = {
    deleteTrack: async (from, to) => calls.push(['delete', from, to]),
    setGroups: async groups => calls.push(['groups', groups])
  }
  self.perform = component.methods.perform.bind(self)
  self.namedGroups = component.methods.namedGroups.bind(self)
  self.deleteTracksKeepingGroups = component.methods.deleteTracksKeepingGroups.bind(self)
  await component.methods.deleteGroupWithTracks.call(self, 1)
  assert.deepEqual(calls, [
    ['delete', 4, 4], ['delete', 3, 3], ['delete', 2, 2],
    ['groups', [{ title: 'Side A', tracks: [0, 1] }, { title: 'Side B', tracks: [2] }]]
  ])
})
