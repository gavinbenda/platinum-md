const { createHash, verify } = require('crypto')
const fs = require('fs')
const { promises: fsp } = fs
const path = require('path')
const { pipeline } = require('stream/promises')
const { promisify } = require('util')
const execFile = promisify(require('child_process').execFile)
const { RELEASES_URL } = require('./mac-update')
const { publicKey } = require('./linux-update-key.json')

function linuxPackage (app, platform = process.platform, arch = process.arch) {
  if (!app.isPackaged || platform !== 'linux' || arch !== 'x64' || process.env.SNAP || process.env.FLATPAK_ID) return null
  try {
    const image = process.env.APPIMAGE
    if (image) {
      if (!path.isAbsolute(image) || !fs.lstatSync(image).isFile()) return null
      fs.accessSync(path.dirname(image), fs.constants.W_OK | fs.constants.X_OK)
      return { format: 'AppImage', image }
    }
    if (fs.readFileSync(path.join(process.resourcesPath, 'package-type'), 'utf8').trim() !== 'deb') return null
    for (const binary of ['/usr/bin/pkexec', '/usr/bin/dpkg']) fs.accessSync(binary, fs.constants.X_OK)
    return { format: 'deb' }
  } catch {
    return null
  }
}

function linuxOffer (release, format) {
  if (!/^v\d+\.\d+\.\d+(-[a-zA-Z0-9]+(\.[a-zA-Z0-9]+)*)?$/.test(release.tag_name)) return null
  const name = 'Platinum-MD-' + release.tag_name.slice(1) + '-linux.' + format
  const asset = file => (release.assets || []).find(item => item.name === file && item.state === 'uploaded')
  const binary = asset(name)
  if (!binary || !Number.isSafeInteger(binary.size) || binary.size <= 0 || binary.size > 1024 ** 3 ||
      !asset(name + '.sig') || asset(name + '.sig').size !== 64) return null
  return { name, size: binary.size, url: RELEASES_URL + '/download/' + release.tag_name + '/' + name }
}

// Sign the filename too, so a valid signature cannot be replayed for a
// different version, architecture or installer format.
async function signingPayload (file, name) {
  const hash = createHash('sha512')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return Buffer.from(JSON.stringify(['platinum-md-linux-x64', name, hash.digest('hex')]))
}

async function authenticate (item, key) {
  const { size } = await fsp.stat(item.file)
  if (size !== item.size || !verify(null, await signingPayload(item.file, item.name), key, item.signature)) {
    throw new Error('Linux update signature or size mismatch')
  }
}

async function downloadLinux (offer, target, cache, request = fetch, key = publicKey) {
  // AppImage must be staged on the same filesystem for atomic replacement.
  const dir = await fsp.mkdtemp(path.join(target.image ? path.dirname(target.image) : cache, '.platinum-update-'))
  try {
    const file = path.join(dir, offer.name)
    const response = await request(offer.url + '.sig', { signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw new Error('Missing update signature')
    const signature = Buffer.from(await response.arrayBuffer())
    if (signature.length !== 64) throw new Error('Malformed update signature')
    const binary = await request(offer.url, { signal: AbortSignal.timeout(600000) })
    if (!binary.ok) throw new Error('Could not download package')
    let total = 0
    await pipeline(binary.body, async function * (source) {
      for await (const chunk of source) {
        total += chunk.length
        if (total > offer.size) throw new Error('Unexpected package size')
        yield chunk
      }
    }, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }))
    const item = { ...offer, file, dir, signature }
    await authenticate(item, key)
    return item
  } catch (error) {
    await fsp.rm(dir, { recursive: true, force: true })
    throw error
  }
}

async function installLinux (item, target, key = publicKey, run = execFile) {
  // Check again after the user has had time to dismiss the restart prompt.
  await authenticate(item, key)
  if (target.format === 'AppImage') {
    await fsp.chmod(item.file, 0o755)
    await fsp.rename(item.file, target.image)
  } else if (target.format === 'deb') {
    await run('/usr/bin/pkexec', ['/usr/bin/dpkg', '--install', item.file])
  } else {
    throw new Error('Unsupported package type')
  }
}

module.exports = { linuxPackage, linuxOffer, signingPayload, downloadLinux, installLinux }
