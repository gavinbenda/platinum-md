const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { setupUpdater } = require('../../src/main/updater')
const { macFiles } = require('../../src/main/mac-update')

const tag = 'v2.0.0-alpha.4'
const files = macFiles(tag, 'arm64')
function release () {
  const assets = [files.feed, files.zip].map(name => ({ name, state: 'uploaded', size: 100 }))
  return { tag_name: tag, prerelease: true, assets }
}

function fixture ({ signed = true, current = '2.0.0-alpha.3', arch = 'arm64' } = {}) {
  const ipc = {}
  const sender = { send: (_, status) => { env.status = status } }
  const win = { isDestroyed: () => false, webContents: sender }
  const env = { enabled: true, checks: 0, restarts: 0, resumed: 0, requests: 0, release: release(), ipc, sender }
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: ({ url }) => { env.url = url },
    checkForUpdates: () => { env.checks++ },
    quitAndInstall: () => { env.restarts++; if (env.installError) throw env.installError }
  })
  env.updater = updater
  setupUpdater(() => win, async () => { if (env.releasing) env.releasing(); return env.safe }, {
    resume: window => { assert.equal(window, win); env.resumed++ },
    electron: {
      app: { isPackaged: true, getVersion: () => current },
      autoUpdater: updater,
      shell: { openExternal: url => { env.page = url } },
      ipcMain: { handle: (key, fn) => { ipc[key] = fn } }
    },
    signedMac: () => signed,
    Store: class { get () { return env.enabled } },
    arch,
    fetch: async () => {
      env.requests++
      return { ok: true, json: async () => [env.release] }
    },
    timers: {
      setTimeout: (fn, ms) => { assert.equal(ms, 10000); env.start = fn },
      setInterval: (fn, ms) => { assert.equal(ms, 21600000); env.repeat = fn }
    }
  })
  env.accept = () => ipc['update-download']({ sender }, env.status.version)
  return env
}

test('only a matching signed Mac release is staged, once, then restart waits for recorder release', async () => {
  const f = fixture()
  const install = () => f.ipc['update-install']({ sender: f.sender })
  assert.equal(await install(), false)
  await f.start()
  assert.equal(f.status.state, 'available')
  await f.repeat()
  assert.equal(f.checks, 0)
  assert.equal(await f.ipc['update-download']({ sender: {} }, f.status.version), false)
  assert.equal(await f.ipc['update-download']({ sender: f.sender }, '2.0.0-alpha.2'), false)
  assert.equal(f.checks, 0)
  assert.equal(await f.accept(), true)
  assert.equal(await f.accept(), false)
  assert.equal(f.url, 'https://github.com/gavinbenda/platinum-md/releases/download/v2.0.0-alpha.4/Platinum-MD-2.0.0-alpha.4-mac-arm64.json')
  assert.equal(f.status.state, 'downloading')
  await f.repeat()
  assert.equal(f.checks, 1)
  assert.equal(await install(), false)
  f.updater.emit('update-downloaded')
  await f.repeat()
  assert.equal(f.status.state, 'ready')
  assert.equal(await f.ipc['update-install']({ sender: {} }), false)
  assert.equal(await install(), false)
  assert.equal(f.status.state, 'ready')
  assert.equal(f.restarts, 0)
  f.safe = true
  assert.deepEqual(await Promise.all([install(), install()]), [true, false])
  assert.equal(f.restarts, 1)
})

test('unsigned builds, other architectures and incomplete uploads retain the manual link', async () => {
  for (const opts of [{ signed: false }, { arch: 'x64' }, { arch: 'other' }, {}]) {
    const f = fixture(opts)
    if (!Object.keys(opts).length) f.release.assets.pop()
    await f.start()
    assert.equal(f.status.state, 'manual')
    assert.equal(f.checks, 0)
    f.ipc['update-open-releases']()
    assert.equal(f.page, 'https://github.com/gavinbenda/platinum-md/releases/tag/' + tag)
  }
  const intel = fixture({ arch: 'x64' })
  for (const item of intel.release.assets) item.name = item.name.replace('arm64', 'x64')
  await intel.start()
  await intel.accept()
  assert.match(intel.url, /mac-x64\.json$/)
})

test('disabled automatic checks do not download, and stable builds skip mislabelled alphas', async () => {
  const f = fixture()
  f.enabled = false
  await f.start()
  await f.repeat()
  assert.equal(f.requests, 0)
  await f.ipc['update-check']()
  assert.equal(f.status.state, 'available')
  assert.equal(f.checks, 0)
  assert.equal(await f.accept(), true)
  const stable = fixture({ current: '1.2.1' })
  stable.release.prerelease = false
  await stable.start()
  assert.equal(stable.status.state, 'none')
})

test('a failed native update offers the installer and permits retry', async () => {
  const f = fixture()
  await f.start()
  await f.accept()
  f.updater.emit('error', new Error('simulated update failure'))
  assert.equal(f.status.state, 'manual')
  await f.ipc['update-check']()
  assert.equal(f.checks, 1)
  await f.accept()
  assert.equal(f.checks, 2)
  f.updater.emit('update-not-available')
  assert.equal(f.status.state, 'manual')
})

test('a restart that fails after the recorder was released reconnects it, once', async () => {
  const failure = new Error('simulated install failure')
  const ready = async () => {
    const f = fixture()
    f.safe = true
    await f.start()
    await f.accept()
    f.updater.emit('update-downloaded')
    f.install = () => f.ipc['update-install']({ sender: f.sender })
    return f
  }
  // Reported later, as an event
  const late = await ready()
  assert.equal(await late.install(), true)
  assert.equal(late.resumed, 0)
  late.updater.emit('error', failure)
  late.updater.emit('error', failure)
  assert.equal(late.resumed, 1)
  assert.equal(late.status.state, 'manual')
  // Thrown straight away
  const thrown = await ready()
  thrown.installError = failure
  assert.equal(await thrown.install(), false)
  assert.equal(thrown.resumed, 1)
  // While the recorder was still being released: no restart, and reconnect
  const early = await ready()
  early.releasing = () => early.updater.emit('error', failure)
  assert.equal(await early.install(), false)
  assert.deepEqual([early.restarts, early.resumed, early.status.state], [0, 1, 'manual'])
  // Never released: nothing to reconnect
  const busy = await ready()
  busy.safe = false
  busy.releasing = () => busy.updater.emit('error', failure)
  assert.equal(await busy.install(), false)
  assert.deepEqual([busy.resumed, busy.status.state], [0, 'manual'])
})
