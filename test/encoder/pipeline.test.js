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
  '@/device/batch': require('../../src/renderer/device/batch'),
  '@/downloads': require('../../src/renderer/downloads'),
  '@/atracdenc': {},
  '@/netmd/engines': {},
  '@/spAlbum': require('../../src/renderer/spAlbum'),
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
  'electron-store': class Store { get (_key, fallback) { return fallback } set () {} has () { return false } }
}

test('failed conversion reaches the transfer error handler', { timeout: 3000 }, async () => {
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', {
    ...baseMocks,
    '@/common': { convertAudio: async () => { throw new Error('decoder failed') } }
  })
  const state = { ...component.data(), dir: '/music/', tempDirectory: os.tmpdir(), conversionMode: 'LP2', fetchSource: component.methods.fetchSource }
  assert.equal(state.atracEncoder, 'atrac-encoder')
  await assert.rejects(component.methods.convert.call(state, 'song.wav', { title: 'Song', artist: 'Artist' }), /decoder failed/)
})

test('MD and Hi-MD transfers use the same LP encoder preference and a dedicated Hi-SP/Hi-LP encoder', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-lp-pref-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const calls = []
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', {
    ...baseMocks,
    '@/common': { convertAudio: async (_source, dest) => fs.writeFileSync(dest, 'PCM') },
    '@/atracdenc': {
      encodeAtrac3: async (_wav, format, encoder) => {
        calls.push([format, encoder])
        return Buffer.alloc(format === 'LP2' ? 384 : 192)
      },
      encodeHiMdAtrac3plus: async (_wav, format) => {
        calls.push([format])
        return Buffer.from('RIFF')
      }
    }
  })
  const state = { ...component.data(), tempDirectory: temp, fetchSource: async () => 'track.wav' }
  async function convert (format) {
    if (state.mode === 'md') state.conversionMode = format
    else state.himdUploadFormat = format
    await component.methods.convert.call(state, 'track.wav', { title: 'Song', artist: 'Artist' })
  }
  for (const encoder of ['atrac-encoder', 'kai-h', 'atracdenc']) {
    if (encoder !== 'atrac-encoder') state.atracEncoder = encoder
    for (const mode of ['md', 'himd']) {
      state.mode = mode
      for (const format of ['LP2', 'LP4']) {
        await convert(format)
        assert.deepEqual(calls.shift(), [format, encoder])
      }
    }
  }
  for (const format of ['Hi-SP', 'Hi-LP']) {
    await convert(format)
    assert.deepEqual(calls.shift(), [format])
  }
})

test('NetMD 105 uses Platinum-ATRAC regardless of preference and matches Sony splitDC payload', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-105-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const { encodeAtrac3 } = require('../../src/main/atrac-encoder')
  const resources = path.resolve(__dirname, '../../resources')
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', {
    ...baseMocks,
    '@/common': {
      convertAudio: async (_, dest) => write(dest, {
        sampleRate: 44100,
        data: [8192, -8192].map(x => new Float64Array(32769).fill(x / 32767))
      })
    },
    '@/atracdenc': {
      encodeAtrac3: (wav, mode, encoder) => {
        assert.equal(encoder, 'atrac-encoder')
        return encodeAtrac3(resources, wav, mode, encoder)
      }
    }
  })
  const state = { ...component.data(), mode: 'md', conversionMode: 'LP2 105', atracEncoder: 'kai-h', tempDirectory: temp, fetchSource: async () => 'track.wav' }
  const file = await component.methods.convert.call(state, 'track.wav', { title: 'Song', artist: 'Artist' })
  const data = fs.readFileSync(file)
  assert.equal(data.length, 34 * 304)
  assert.equal(require('node:crypto').createHash('sha256').update(data).digest('hex'), 'c729df063d02b9b8993daa22c51d0ccfdce9c3741435b2cd56f189b0f8d924e3')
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

for (const failure of [false, true]) {
  test('WAV downloads keep existing recordings on conversion ' + (failure ? 'failure' : 'success'), async t => {
    const events = []
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-download-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    fs.writeFileSync(path.join(dir, 'Song.wav'), 'previous')
    const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', {
      ...baseMocks,
      '@/bus': { $emit: (_name, data) => events.push(data) },
      electron: { shell: { showItemInFolder: file => events.push({ reveal: file }) } },
      '@/common': {
        ensureDirSync () {},
        convertAudio: async (source, dest, _format, tags) => {
          assert.notEqual(source, dest)
          assert.deepEqual(tags, { title: 'Song', artist: 'Band', album: 'Disc', track: 1, tracks: 1 })
          await fs.promises.writeFile(dest, 'converted')
          if (failure) throw new Error('conversion failed')
        }
      }
    })
    await component.methods.downloadTracks.call({
      selected: [{ no: 0, name: 'Song', format: 'LP2' }],
      downloadDir: dir,
      info: { title: '' },
      downloadFormat: 'WAV',
      fetchTrack: async (stage, no, format) => {
        assert.equal(format, 'LP2')
        const file = path.join(stage, 'recording.wav')
        fs.writeFileSync(file, 'original')
        return file
      },
      downloadTags: () => ({ title: 'Song', artist: 'Band', album: 'Disc', track: 1, tracks: 1 })
    })
    const output = path.join(dir, 'Song (2).wav')
    assert.equal(fs.readFileSync(output, 'utf8'), failure ? 'original' : 'converted')
    assert.equal(fs.readFileSync(path.join(dir, 'Song.wav'), 'utf8'), 'previous')
    assert.ok(events.some(event => failure ? /conversion failed/.test(event.error) : event.reveal === output))
    assert.equal(events.at(-1).isBusy, false)
  })
}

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
    self.checkTarget = component.methods.checkTarget.bind(self)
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
  await component.methods.placeInGroup.call({}, { title: 'Side A', nth: 0 })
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
  self.checkTarget = component.methods.checkTarget.bind(self)
  self.deleteTracksKeepingGroups = component.methods.deleteTracksKeepingGroups.bind(self)
  await component.methods.deleteGroupWithTracks.call(self, 1)
  assert.deepEqual(calls, [
    ['delete', 4, 4], ['delete', 3, 3], ['delete', 2, 2],
    ['groups', [{ title: 'Side A', tracks: [0, 1] }, { title: 'Side B', tracks: [2] }]]
  ])
})

test('SP album uses one normal-speed send and applies marks only after success', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-sp-album-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const { writePcmWav, readPcmWav } = require('../../src/renderer/gapless')
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', {
    ...baseMocks,
    '@/common': { convertAudio: async (n, dest) => fs.writeFileSync(dest, writePcmWav(Buffer.alloc(n * 4))) }
  })
  const disc = fakeDevice.state.disc
  const engine = fakeDevice.engine
  t.after(() => { fakeDevice.engine = engine; fakeDevice.state.disc = disc; delete fakeDevice.checkDisc })
  const tracks = [{ title: 'A', n: 90500 }, { title: 'B', n: 93000 }]
  for (const outcome of ['lost', 'ready', 'reload', 'wrong']) {
    const interrupted = outcome === 'lost'
    fakeDevice.state.disc = disc
    const state = {
      batch: {},
      expectedDisc: disc,
      tempDirectory: fs.mkdtempSync(path.join(temp, 'job')),
      fetchSource: async track => track.n,
      formatTitle: track => track.title
    }
    const calls = []
    fakeDevice.engine = {
      checkSpAlbum () { calls.push('check') },
      sendTrack (file, token, progress, mode, options) {
        assert.equal(mode, 'SP')
        assert.equal(options.spAlbum, true)
        assert.equal(options.fasterSp, undefined)
        assert.equal(readPcmWav(fs.readFileSync(file)).length, 183500 * 4)
        calls.push(token)
        if (interrupted) throw new Error('USB lost')
      },
      markSpAlbum (token, samples, titles) {
        assert.equal(token, calls[1])
        assert.deepEqual(samples, [90500, 93000])
        assert.deepEqual([...titles], ['A', 'B'])
        calls.push('marked')
        const fresh = { tracks: [{ name: token, format: 'SP' }, { name: '', format: 'SP' }] }
        fakeDevice.state.disc = outcome === 'ready' ? fresh : { tracks: [{ name: token, format: 'SP' }] }
        fakeDevice.checkDisc = async () => { fakeDevice.state.disc = outcome === 'wrong' ? null : fresh }
        return 'verified map'
      },
      titleSpAlbum (token, map) {
        assert.equal(token, calls[1])
        assert.equal(map, 'verified map')
        calls.push('titled')
      }
    }
    const job = component.methods.sendSpAlbum.call(state, tracks)
    if (interrupted) await assert.rejects(job, /USB lost/)
    else if (outcome === 'wrong') await assert.rejects(job, /No titles/)
    else await job
    assert.equal(calls[0], 'check')
    assert.match(calls[1], /^PMD-/)
    assert.equal(calls.length, interrupted ? 2 : outcome === 'wrong' ? 3 : 4)
  }
})

// Exercise the Electron utility through its message port with real MDTrack framing.
function simulatedRecorder (compatible, fail = false, { status = async () => ({ state: 'ready' }), acquire = async () => {}, timer = setTimeout } = {}) {
  const netmd = require('netmd-js')
  const log = []
  const manager = {
    device: {},
    require: async () => log.push('enable'),
    unload: async () => log.push('disable')
  }
  let receive
  const mocks = {
    usb: { WebUSB: class {} },
    worker_threads: { Worker: class { async terminate () {} } },
    'netmd-js/dist/node-encrypt-worker': { makeGetAsyncPacketIteratorOnWorkerThread: () => () => {} },
    'netmd-exploits': {
      MonoSPUpload: 'mono',
      isCompatible: api => api === 'mono' && compatible,
      ExploitStateManager: { create: async () => manager }
    },
    'netmd-js': {
      ...netmd,
      openNewDevice: async () => ({
        factory: async () => ({}),
        netMd: { getDeviceName: () => 'Sony MZ-N910', device: { close () {}, releaseInterface () {} } },
        async release () {},
        async terminate () {},
        getPlaybackStatus2: async () => Uint8Array.from([0x12, 0x34]),
        sessionKeyForget: async () => { throw new Error('no session') },
        acquire,
        disableNewTrackProtection: async () => log.push('prepare')
      }),
      getDeviceStatus: status,
      MDSession: class {
        async init () {}
        async downloadTrack (track, progress, format) {
          log.push({ wire: track.getDataFormat(), format, frames: track.getFrameCount(), data: Buffer.from(track.data) })
          if (fail) throw new Error('interrupted')
        }

        async close () { log.push('close') }
      }
    }
  }
  const parentPort = {
    on: (_, fn) => { receive = fn },
    postMessage: msg => log.push(msg.payload.message || msg.type)
  }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../resources/netmd-upload-utility.js'), 'utf8'), {
    require: Object.assign(name => mocks[name] || require(name), { resolve: require.resolve }),
    process: { parentPort },
    Buffer,
    setTimeout: timer,
    clearTimeout,
    console
  })
  return async (file, conversionMode) => {
    await receive({ data: { type: 'upload-track', payload: { file, conversionMode, fasterSp: true } } })
    return log
  }
}

test('mono sends mixed big-endian PCM, checks support and cleans up after errors', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-mono-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'input.wav')
  write(file, { sampleRate: 44100, data: [[1, 0, -1], [-1, 0.5, -1]] })
  const { Wireformat, DiscFormat } = require('netmd-js')
  const sent = { wire: Wireformat.pcm, format: DiscFormat.spMono, frames: 1, data: Buffer.from('000000002000200080018001', 'hex') }
  for (const fail of [true, false]) {
    const log = await simulatedRecorder(true, fail)(file, 'SP Mono')
    assert.deepEqual(log, ['enable', 'prepare', sent, 'close', 'disable', fail ? 'interrupted' : 'upload-done'])
  }
  const rejected = await simulatedRecorder(false)(file, 'SP Mono')
  assert.equal(rejected.length, 1)
  assert.match(rejected[0], /SP Mono is unavailable/)
  assert.match((await simulatedRecorder(true)(file, 'LP2 105'))[0], /frame length/)
  fs.writeFileSync(file, Buffer.alloc(304))
  assert.deepEqual(await simulatedRecorder(false)(file, 'LP2 105'), [
    'prepare', { wire: Wireformat.l105kbps, format: undefined, frames: 2, data: Buffer.alloc(304) }, 'close', 'upload-done'
  ])
  assert.match((await simulatedRecorder(true)(file, 'SP Mono'))[0], /stereo PCM/)
  for (const mode of ['SP Mono', 'LP2 105']) {
    assert.equal(baseMocks['@/discspace'].planFit([], 4800, mode).available, 9600)
  }
})

test('preparing an upload allows for decks without acquire, and never waits forever', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-prepare-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'input.raw')
  fs.writeFileSync(file, Buffer.alloc(304))
  const { NetMDNotImplemented, NetMDRejected } = require('netmd-js/dist/netmd-shared-objects')
  const send = options => simulatedRecorder(true, false, options)(file, 'LP2 105')
  const refuse = error => async () => { throw error }

  assert.equal((await send({ acquire: refuse(new NetMDNotImplemented('Not implemented')) })).at(-1), 'upload-done')
  assert.deepEqual(await send({ acquire: refuse(new NetMDRejected('Rejected')) }), ['Rejected'], 'a refusal still stops the upload')

  // The 60 s limit, sped up
  const timer = (fn, ms) => setTimeout(fn, ms / 1000)
  let polls = 0
  assert.equal((await send({ timer, status: async () => ({ state: ++polls < 3 ? 'unknown' : 'ready' }) })).at(-1), 'upload-done')
  const stuck = await send({ timer, status: async () => ({ state: 'unknown' }) })
  assert.equal(stuck.length, 1)
  assert.match(stuck[0], /didn't get ready to record \(its status: unknown 1234\)/)
  assert.match((await send({ timer, status: () => new Promise(() => {}) }))[0], /its status: no answer/)
})

test('a model missing from netmd-js\'s name is added when plugged in', () => {
  const { identifyDevice, displayName } = loadSource('src/renderer/deviceIDs.js', {})
  assert.equal(identifyDevice(0x054c, 0xca).name, 'Sony MZ-NE410/N420D/NF520D')
  assert.equal(identifyDevice(0x054c, 0xc7).name, 'Sony MZ-N910')
  assert.equal(displayName('Sony MZ-N910'), 'Sony MZ-N910')
})

test('a disc with neither used nor free space is not ready, not full', async () => {
  const netmd = require('netmd-js')
  const warnings = []
  let left = 0
  class Iface {
    constructor () { this.netMd = { getDeviceName: () => 'Sony MZ-NE410/NF520D', device: { async releaseInterface () {}, async close () {} } } }
    async sendQuery () { return Uint8Array.from([0xab]).buffer }
    async getDiscCapacity () { await this.sendQuery(Uint8Array.from([0x18]).buffer) }
    async getStatus () {}
    async terminate () {}
    async _getDiscTitle () { return '' }
  }
  const iface = new Iface()
  const { createNetMdJsEngine } = loadSource('src/renderer/netmd/engines/netmdJsEngine.js', {
    'netmd-js': {
      ...netmd,
      openNewDevice: async () => iface,
      getDeviceStatus: async () => ({ discPresent: true }),
      listContent: async () => ({ title: '', fullWidthTitle: '', used: 0, left, groups: [] })
    },
    '../../deviceIDs': loadSource('src/renderer/deviceIDs.js', {}),
    '../../downloads': require('../../src/renderer/downloads'),
    '../../groups': require('../../src/renderer/groups'),
    '../../titles': require('../../src/renderer/titles'),
    usb: { WebUSB: class {} }
  })
  const engine = createNetMdJsEngine()
  const warn = console.warn
  console.warn = text => warnings.push(text)
  try {
    const zero = await engine.readDisc()
    assert.equal(zero.busy, true)
    assert.match(zero.reason, /no used or free space/)
  } finally {
    console.warn = warn
  }
  assert.match(warnings[0], /18 -> ab/)
  assert.ok(!Object.hasOwn(iface, 'sendQuery'), 'the logging is taken off again')
  left = 80 * 60 * 512
  const blank = await engine.readDisc()
  assert.equal(blank.info.availableTime, '01:20:00+000')
  assert.equal(blank.deviceName, 'Sony MZ-NE410/N420D/NF520D')
  await engine.disconnect()
})

test('Hi-LP encoding errors identify the unsent track before USB upload', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-hi-error-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', {
    ...baseMocks,
    '@/common': { convertAudio: async (_, dest) => fs.writeFileSync(dest, 'PCM') },
    '@/atracdenc': {
      encodeHiMdAtrac3plus: async () => {
        throw new Error("Error invoking remote method 'himd-atrac3plus-encode': Error: Unsupported PCM signal")
      }
    }
  })
  const state = { ...component.data(), tempDirectory: temp, mode: 'himd', himdUploadFormat: 'Hi-LP', fetchSource: async () => 'song.flac' }
  await assert.rejects(component.methods.convert.call(state, 'song.flac', { title: 'Song', artist: 'Artist' }), {
    himdEncoding: true,
    message: 'Could not encode “Song” as Hi-LP. This track was not sent. Unsupported PCM signal.'
  })
  assert.ok(!fs.readdirSync(temp).some(file => file.endsWith('.at3')))
})

// The file panel's methods on a plain object, with a recorder that accepts anything
function filePanel (t, mocks = {}, extra = {}) {
  const component = loadSource('src/renderer/components/LandingPage/DirectoryListing.vue', { ...baseMocks, '@/common': {}, ...mocks })
  const panel = { ...component.data(), $set: (o, k, v) => { o[k] = v }, $bvModal: { msgBoxConfirm: async () => true, msgBoxOk: async () => {} } }
  for (const [name, method] of Object.entries(component.methods)) panel[name] = method.bind(panel)
  Object.defineProperty(panel, 'queue', { get: () => component.computed.queue.call(panel) })
  const disc = fakeDevice.state.disc
  t.after(() => { fakeDevice.state.disc = disc })
  fakeDevice.state.disc = { info: { title: 'Mix' }, tracks: [], groups: [] }
  return Object.assign(panel, extra)
}

test('clicking rows or changing settings mid-transfer does not change what is sent', async t => {
  const settings = { conversionMode: 'LP2' }
  const panel = filePanel(t, {
    'electron-store': class { get (key, fallback) { return key in settings ? settings[key] : fallback } has (key) { return key in settings } }
  })
  const files = ['A', 'B', 'C'].map(title => ({ title, fileName: title + '.wav', time: 1 }))
  Object.assign(panel, { files, selected: files.slice(), conversionMode: 'LP2', titleFormat: '%title%' })
  const sent = []
  panel.convert = async (_name, file) => {
    const mode = panel.conversionMode
    panel.toggleSelect(2, {})
    settings.conversionMode = 'SP'
    // What the config-update handler does
    if (panel.uploading) panel.configChanged = true
    else panel.readConfig()
    return file.title + ' as ' + mode
  }
  panel.sendToPlayer = async (file, title) => sent.push([file, title, panel.conversionMode])
  await panel.upload()
  assert.deepEqual(sent, ['A', 'B', 'C'].map(x => [x + ' as LP2', x, 'LP2']))
  assert.equal(panel.conversionMode, 'SP', 'the new setting applies afterwards')
  assert.ok(files.every(file => file._transferred))
})

test('temporary files do not depend on the length of the title', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-long-'))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const panel = filePanel(t, { '@/common': { convertAudio: async (_source, dest) => fs.writeFileSync(dest, 'PCM') } },
    { tempDirectory: temp, conversionMode: 'SP', fetchSource: async () => 'song.flac' })
  const file = { title: '長'.repeat(200), artist: 'AC/DC' }
  const outputs = [await panel.convert('song.flac', file), await panel.convert('song.flac', file)]
  assert.ok(outputs.every(output => fs.existsSync(output)))
  assert.notEqual(outputs[0], outputs[1])
})

test('switching to Plex during a folder scan stops the scan', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-scan-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const name of ['1', '2', '3']) write(path.join(dir, name + '.wav'), { sampleRate: 44100, data: [new Float64Array(4410), new Float64Array(4410)] })
  let watched = 0
  const panel = filePanel(t, {}, { dir, watchFolders: () => { watched++ }, setAlbumArt () {} })
  await panel.readDirectory()
  assert.equal(panel.files.length, 3)
  assert.equal(watched, 1)
  const browsed = []
  panel.browseTo = () => browsed.push(true)
  const scan = panel.readDirectory()
  while (!panel.files.length) await new Promise(resolve => setImmediate(resolve))
  panel.openBrowser('plex')
  panel.files = [{ title: 'From Plex' }]
  await scan
  assert.deepEqual(panel.files.map(file => file.title), ['From Plex'])
  assert.equal(browsed.length, 1)
  assert.equal(watched, 1, 'the folder is not watched again')
})

test('titles keep their slashes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-slash-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'song.wav')
  write(file, { sampleRate: 44100, data: [new Float64Array(4410), new Float64Array(4410)] })
  const panel = filePanel(t, {
    'music-metadata': { parseFile: async () => ({ common: { title: 'AC/DC/Live?', artist: 'A/B', track: {} }, format: {} }) }
  })
  const entry = await panel.readEntry(file)
  assert.equal(entry.title, 'AC/DC/Live?')
  assert.equal(entry.artist, 'A/B')
})

test('dialogs pass on the disc they asked about', async t => {
  const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', { ...baseMocks, '@/common': {} })
  const before = { info: { title: 'Mix' }, tracks: [{ no: 0, name: 'A' }], groups: [] }
  const run = fakeDevice.run
  t.after(() => { fakeDevice.run = run; fakeDevice.state.disc = null })
  const asked = []
  fakeDevice.run = async (label, _work, options) => asked.push([label, options.expectedDisc])
  const panel = { ...component.data(), info: before.info, tracks: before.tracks, selected: before.tracks, logged: (_type, _details, work) => work() }
  for (const name of ['perform', 'namedGroups', 'checkTarget', 'deleteTracksKeepingGroups', 'eraseDisc', 'deleteTrackSingle', 'deleteSelectedTracks']) panel[name] = component.methods[name].bind(panel)
  // The disc is swapped while the dialog is open
  panel.confirmAction = async () => { fakeDevice.state.disc = { info: { title: 'Precious' }, tracks: [] }; return true }
  for (const action of ['eraseDisc', 'deleteTrackSingle', 'deleteSelectedTracks']) {
    fakeDevice.state.disc = before
    panel.selected = before.tracks
    await panel[action](0)
  }
  assert.equal(asked.length, 3)
  assert.ok(asked.every(([, disc]) => disc === before))
})

test('the transfer target follows its own group, not others with its name', async t => {
  const component = loadSource('src/renderer/components/LandingPage/NetMdListing.vue', { ...baseMocks, '@/common': {} })
  const disc = fakeDevice.state.disc
  t.after(() => { fakeDevice.state.disc = disc })
  const panel = {
    ...component.data(),
    groups: [{ name: 'New group', tracks: [{ id: 0 }] }, { name: '', tracks: [{ id: 1 }] }, { name: 'New group', tracks: [{ id: 2 }] }]
  }
  for (const [name, method] of Object.entries(component.methods)) panel[name] = method.bind(panel)
  panel.perform = async () => true
  panel.toggleTarget(2)
  assert.deepEqual([0, 1, 2].map(panel.isTarget), [false, false, true])
  // Saving the same name changes nothing; a new one is followed
  panel.groupDraft = { index: 1 }
  panel.groupNameDraft = 'New group'
  await panel.confirmGroupName()
  assert.equal(panel.isTarget(2), true)
  panel.groupNameDraft = 'Live'
  await panel.confirmGroupName()
  assert.equal(JSON.stringify(panel.transferTarget), '{"title":"Live","nth":0}')
  panel.setTarget({ title: 'New group', nth: 1 })
  await panel.ungroupGroup(0)
  assert.equal(panel.transferTarget, null)
})

test('disc renames write half- and full-width titles and keep the groups', async () => {
  const raw = { half: '0;Old//1-2;Side A//', full: '０；古い／／１－２；音楽／／' }
  const iface = {
    netMd: { getDeviceName: () => 'Sony MZ-N910' },
    getStatus: async () => {},
    getDiscTitle: async full => full ? '古い' : 'Old',
    _getDiscTitle: async full => full ? raw.full : raw.half,
    setDiscTitle: async (title, full) => { raw[full ? 'full' : 'half'] = title }
  }
  const module = loadSource('src/renderer/netmd/engines/netmdJsEngine.js', {
    'netmd-js': { ...require('netmd-js'), openNewDevice: async () => iface },
    'netmd-js/dist/utils': require('netmd-js/dist/utils'),
    '../../deviceIDs': loadSource('src/renderer/deviceIDs.js', {}),
    '../../downloads': require('../../src/renderer/downloads'),
    '../../groups': require('../../src/renderer/groups'),
    '../../titles': require('../../src/renderer/titles'),
    usb: { WebUSB: class {} }
  })
  const engine = module.createNetMdJsEngine()
  await engine.renameDisc('宇多田 Hikaru')
  assert.equal(raw.full, '０；宇多田　Ｈｉｋａｒｕ／／１－２；音楽／／')
  assert.match(raw.half, /Hikaru\/\/1-2;Side A\/\/$/)
  await engine.renameDisc('It’s “Live”')
  assert.equal(raw.half, '0;It\'s "Live"//1-2;Side A//')
  assert.equal(raw.full, '１－２；音楽／／')
  await engine.disconnect() // or its idle timer keeps the test running
})
