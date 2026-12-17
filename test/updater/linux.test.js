const test = require('node:test')
const assert = require('node:assert/strict')
const { generateKeyPairSync, sign } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { EventEmitter } = require('node:events')
const { linuxPackage, linuxOffer, signingPayload, downloadLinux, installLinux } = require('../../src/main/linux-update')
const { setupUpdater } = require('../../src/main/updater')

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const payload = Buffer.from('Platinum-MD test package')
function release (format) {
  const name = 'Platinum-MD-2.0.1-linux.' + format
  return {
    tag_name: 'v2.0.1',
    assets: [{ name, state: 'uploaded', size: payload.length }, { name: name + '.sig', state: 'uploaded', size: 64 }]
  }
}

async function fixture (t, format) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pmd-linux-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const offer = linuxOffer(release(format), format)
  const target = { format }
  if (format === 'AppImage') {
    target.image = path.join(dir, 'My player.AppImage')
    await fs.writeFile(target.image, 'previous')
  }
  const file = path.join(dir, 'binary')
  await fs.writeFile(file, payload)
  const sig = sign(null, await signingPayload(file, offer.name), privateKey)
  const request = async url => new Response(url.endsWith('.sig') ? sig : payload)
  return { target, offer, dir, request }
}

test('only published, signed Linux x64 packages qualify. Windows always stays manual', () => {
  const app = { isPackaged: true }
  assert.equal(linuxPackage(app, 'win32', 'x64'), null)
  assert.equal(linuxPackage(app, 'linux', 'arm64'), null)
  const item = release('deb')
  assert.equal(linuxOffer(item, 'AppImage'), null)
  item.assets.pop()
  assert.equal(linuxOffer(item, 'deb'), null)
})

test('AppImage is verified before atomic replacement and stays executable', async t => {
  const { offer, target, dir, request } = await fixture(t, 'AppImage')
  const item = await downloadLinux(offer, target, dir, request, publicKey)
  assert.equal(await fs.readFile(target.image, 'utf8'), 'previous')
  await installLinux(item, target, publicKey)
  assert.deepEqual(await fs.readFile(target.image), payload)
  if (process.platform !== 'win32') assert.ok((await fs.stat(target.image)).mode & 0o100)
})

test('rejects a renamed, corrupted or subsequently modified package before replacing anything', async t => {
  const { offer, target, dir, request } = await fixture(t, 'AppImage')
  const other = { ...offer, name: offer.name.replace('2.0.1', '2.0.2') }
  await assert.rejects(downloadLinux(other, target, dir, request, publicKey), /mismatch/)
  await assert.rejects(downloadLinux(offer, target, dir, request, generateKeyPairSync('ed25519').publicKey), /mismatch/)
  const item = await downloadLinux(offer, target, dir, request, publicKey)
  await fs.writeFile(item.file, Buffer.alloc(payload.length))
  await assert.rejects(installLinux(item, target, publicKey), /mismatch/)
  assert.equal(await fs.readFile(target.image, 'utf8'), 'previous')
})

test('DEB requests only the verified package through pkexec', async t => {
  const { offer, target, dir, request } = await fixture(t, 'deb')
  const item = await downloadLinux(offer, target, dir, request, publicKey)
  let args
  await installLinux(item, target, publicKey, (...params) => { args = params })
  assert.deepEqual(args, ['/usr/bin/pkexec', ['/usr/bin/dpkg', '--install', item.file]])
})

test('Linux needs explicit consent, blocks busy restart and recovers after declined authentication', async t => {
  const { target, dir, request } = await fixture(t, 'deb')
  const ipc = {}
  let state; let downloads = 0; let free = false; let resumed = false
  const sender = { send: (_, value) => { state = value.state } }
  const app = Object.assign(new EventEmitter(), { isPackaged: true, getPath: () => dir, getVersion: () => '2.0.0' })
  setupUpdater(() => ({ webContents: sender, isDestroyed: () => false }), async () => free, {
    electron: { app, ipcMain: { handle: (name, fn) => { ipc[name] = fn } } },
    signedMac: () => false,
    linuxPackage: () => target,
    Store: class {},
    timers: { setTimeout () {}, setInterval () {} },
    fetch: async () => ({ ok: true, json: async () => [release('deb')] }),
    downloadLinux: offer => {
      downloads++
      return downloadLinux(offer, target, dir, request, publicKey)
    },
    installLinux: async () => { throw new Error('Cancelled') },
    resume: () => { resumed = true }
  })
  await ipc['update-check']()
  assert.equal(state, 'available')
  assert.equal(downloads, 0)
  assert.equal(await ipc['update-download']({ sender }, '2.0.1'), true)
  assert.equal(state, 'ready')
  assert.equal(await ipc['update-install']({ sender }), false)
  assert.equal(state, 'ready')
  free = true
  assert.equal(await ipc['update-install']({ sender }), false)
  assert.equal(state, 'error')
  assert.equal(resumed, true)
  assert.deepEqual(await fs.readdir(dir), ['binary'])
})
