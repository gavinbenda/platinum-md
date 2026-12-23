import fs from 'fs'
import { displayName } from '../../deviceIDs'

const {
  DevicesIds,
  DiscFlag,
  DiscFormat,
  Channels,
  Encoding,
  TrackFlag,
  formatTimeFromFrames,
  getDeviceStatus,
  getTracks,
  listContent,
  openNewDevice,
  renameDisc: netmdRenameDisc,
  rewriteDiscGroups,
  upload
} = require('netmd-js')
// netmd-js throws NetMDRejected when the recorder refuses a command (as while a
// disc is loading). The class isn't exported from the package's main module,
// and importing its file directly gets webpack's own copy (only the package
// name is external), so match it by name.
const isRefusal = error => !!error && error.constructor && error.constructor.name === 'NetMDRejected'
const { recoveryInterface } = require('../../downloads')
const { sanitizeFullWidthTitle } = require('netmd-js/dist/utils')
const { discNameFrom, renamedFullWidth } = require('../../groups')
const { halfWidthTitle, fullWidthTitle } = require('../../titles')
const { WebUSB } = require('usb')

// How long a single USB control transfer (a command or a reply poll) may take.
// It used to be about 17 minutes, which with netmd-js polling for replies
// meant a recorder that stopped answering held everything up indefinitely.
// Each exchange is short; the orchestrator limits whole operations.
const USB_TIMEOUT_MS = 15000

function createWebUsb () {
  return new WebUSB({
    allowedDevices: DevicesIds.map(({ deviceId, vendorId }) => ({ vendorId, productId: deviceId })),
    deviceTimeout: USB_TIMEOUT_MS
  })
}

// Cached device connection to avoid reconnecting on every operation
let cachedIface = null
let releaseTimer = null
const IDLE_TIMEOUT = 30000

function scheduleRelease () {
  if (releaseTimer) {
    clearTimeout(releaseTimer)
  }
  releaseTimer = setTimeout(() => {
    releaseTimer = null
    enqueueDeviceOp(() => releaseDevice())
  }, IDLE_TIMEOUT)
}

// Close the cached connection and free the USB interface. Must complete
// before another process (e.g. the upload utility) can claim the device.
async function releaseDevice () {
  if (releaseTimer) {
    clearTimeout(releaseTimer)
    releaseTimer = null
  }
  if (!cachedIface) {
    return
  }
  const iface = cachedIface
  cachedIface = null
  try {
    await iface.terminate()
  } catch (error) {
    // best effort
  }
  await closeUsb(iface)
}

// netmd-js's terminate() and release() are MiniDisc protocol commands: they
// end the session but leave the USB interface claimed and the device open, so
// another process (the upload helper) can't claim it (LIBUSB_ERROR_ACCESS).
// Release the interface and close the device. (netMd.finalize() would also
// do this, but it USB-resets the recorder first, which can make it reconnect.)
async function closeUsb (iface) {
  const netMd = iface && iface.netMd
  if (!netMd || !netMd.device) return
  try {
    await netMd.device.releaseInterface(netMd.iface)
  } catch (error) {
    // Not claimed
  }
  try {
    await netMd.device.close()
  } catch (error) {
    // Already closed
  }
}

// Serialize all device operations - interleaving USB exchanges on the same
// connection (e.g. a hotplug-triggered readDisc during a delete loop) corrupts
// the NetMD protocol exchange.
let deviceQueue = Promise.resolve()

function enqueueDeviceOp (fn) {
  const run = deviceQueue.then(fn)
  deviceQueue = run.then(() => {}, () => {})
  return run
}

function withDevice (fn) {
  return enqueueDeviceOp(() => connectAndRun(fn))
}

// Right after a transfer the upload utility may still be letting go of the
// device, and the claim fails with ACCESS/BUSY. That used to leave the list
// un-refreshed until a manual refresh; wait for the device instead.
const CLAIM_RETRIES = 8
const CLAIM_RETRY_MS = 500

async function openWithRetry () {
  for (let attempt = 0; ; attempt++) {
    try {
      const iface = await openNewDevice(createWebUsb())
      if (!iface) throw new Error('No NetMD devices found')
      return iface
    } catch (error) {
      const busy = /LIBUSB_ERROR_(ACCESS|BUSY)/.test(String(error && error.message))
      if (!busy || attempt >= CLAIM_RETRIES) throw error
      await new Promise(resolve => setTimeout(resolve, CLAIM_RETRY_MS))
    }
  }
}

// The orchestrator gave up on an operation (time limit). Forget the connection
// and the queue without waiting: the stuck operation may never finish. The
// handle isn't closed here, because closing one with a USB transfer still in
// flight can abort the app; it's released when the recorder is unplugged
// (which also makes the stuck operation fail and end).
function abandonDevice () {
  if (releaseTimer) {
    clearTimeout(releaseTimer)
    releaseTimer = null
  }
  if (cachedIface) abandoned = { iface: cachedIface, at: Date.now(), reading: downloadInProgress }
  // The stuck operation may never reach its own clean-up
  downloadInProgress = false
  cachedIface = null
  deviceQueue = Promise.resolve()
  if (uploadInProgress) {
    uploadInProgress = false
    try {
      require('electron').ipcRenderer.invoke('netmdjs-upload-abandon').catch(() => {})
    } catch (error) {
      // No main process to ask (tests)
    }
  }
}
let uploadInProgress = false
let downloadInProgress = false
// The connection given up on, until it can be closed safely
let abandoned = null

// Before opening a new connection, close the abandoned one so the recorder
// can be claimed again ("Try again" without unplugging). By USB_TIMEOUT_MS
// after giving up, any command it was sending has ended. A download's bulk
// read has no such limit, so that connection is left alone: only unplugging
// ends it.
async function closeAbandoned () {
  if (!abandoned) return
  const { iface, at, reading } = abandoned
  abandoned = null
  if (reading) {
    stuckDownload = true
    return
  }
  const wait = at + USB_TIMEOUT_MS + 1000 - Date.now()
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
  await closeUsb(iface)
}
let stuckDownload = false

// A page reload (View > Reload, or closing the window) keeps the same
// process, and the normal release is asynchronous: the page is gone before it
// finishes and the recorder stays claimed, so the upload helper then fails
// with LIBUSB_ERROR_ACCESS. Close the underlying device synchronously instead.
function releaseDeviceNow () {
  if (releaseTimer) {
    clearTimeout(releaseTimer)
    releaseTimer = null
  }
  const iface = cachedIface
  cachedIface = null
  try {
    const webusb = iface && iface.netMd && iface.netMd.device
    if (webusb && webusb.device && typeof webusb.device.close === 'function') webusb.device.close()
  } catch (error) {
    // Already closed
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', releaseDeviceNow)
}
// Development hot reloads replace this module; release the device first, or
// the old connection is orphaned and the USB module later aborts the window
if (typeof module !== 'undefined' && module.hot) {
  module.hot.dispose(() => { releaseDevice() })
}

async function connectAndRun (fn) {
  if (releaseTimer) {
    clearTimeout(releaseTimer)
    releaseTimer = null
  }

  // Validate the cached connection with a cheap status query rather than
  // retrying `fn` on failure - re-running a partially-applied operation
  // (e.g. a delete loop) against a fresh connection is not safe.
  if (cachedIface) {
    try {
      await cachedIface.getStatus()
    } catch (error) {
      await releaseDevice()
    }
  }

  if (!cachedIface) {
    await closeAbandoned()
    try {
      cachedIface = await openWithRetry()
      stuckDownload = false
    } catch (error) {
      if (stuckDownload && /LIBUSB_ERROR_(ACCESS|BUSY)/.test(String(error && error.message))) {
        throw new Error('The recorder is still tied up by the download that stopped. Unplug it and plug it back in.')
      }
      throw error
    }
  }

  try {
    return await fn(cachedIface)
  } finally {
    scheduleRelease()
  }
}

function encodingToText (encoding, channel) {
  switch (encoding) {
    case Encoding.sp:
      return channel === Channels.mono ? 'SP Mono' : 'SP'
    case Encoding.lp2:
      return 'LP2'
    case Encoding.lp4:
      return 'LP4'
    default:
      return 'UNKNOWN'
  }
}

function encodingToBitrate (encoding, channel) {
  switch (encoding) {
    case Encoding.sp:
      return channel === Channels.mono ? '146kbps' : '292kbps'
    case Encoding.lp2:
      return '132kbps'
    case Encoding.lp4:
      return '66kbps'
    default:
      return ''
  }
}

function mapDisc (disc, deviceName) {
  // getTracks concatenates groups, which can put ungrouped tracks last.
  const tracks = getTracks(disc).sort((a, b) => a.index - b.index)
  return {
    info: {
      // Like a track's name: the full-width (Japanese) title when it has one
      title: (disc.fullWidthTitle && disc.fullWidthTitle.trim()) || disc.title || '',
      device: deviceName || 'NetMD Device',
      availableTime: formatTimeFromFrames(disc.left),
      recordedTime: formatTimeFromFrames(disc.used),
      // The disc's record-protect tab is slid to "protect": the recorder
      // refuses every change to it
      writeProtected: !!disc.writeProtected
    },
    tracks: tracks.map((track) => {
      const format = encodingToText(track.encoding, track.channel)
      return {
        no: track.index,
        name: trackName(track),
        time: formatTimeFromFrames(track.duration),
        format,
        bitrate: encodingToBitrate(track.encoding, track.channel),
        protect: track.protected === TrackFlag.protected ? 'TrPROT' : 'UnProt'
      }
    })
  }
}

// A track's name for the list: its full-width title (Japanese) when it has
// one, which is what Japanese-capable players show, else the plain title
function trackName (track) {
  return (track.fullWidthTitle && track.fullWidthTitle.trim()) || track.title || ' '
}

// ---- Groups ----------------------------------------------------------------
// MiniDisc keeps groups in the disc title as track ranges ("0;Disc//1-3;Side A//").
// These helpers avoid netmd-js's group parser (listContent), which throws on a
// range that runs past the last track, e.g. after that group's tracks were
// deleted, so a bad range can't stop us fixing it.

// Write the disc's named groups ([{ title, tracks: [0-based] }]), keeping the
// disc's name and track titles. netmd-js compiles the raw titles.
async function writeGroups (iface, groups) {
  const count = await iface.getTrackCount()
  const tracks = []
  for (let index = 0; index < count; index++) {
    tracks.push({
      index,
      title: await iface.getTrackTitle(index).catch(() => ''),
      fullWidthTitle: await iface.getTrackTitle(index, true).catch(() => '')
    })
  }
  const byIndex = new Map(tracks.map(track => [track.index, track]))
  const named = groups
    .map(group => ({ ...group, tracks: group.tracks.filter(n => n < count) }))
    .filter(group => group.tracks.length)
  const grouped = new Set(named.flatMap(group => group.tracks))
  await rewriteDiscGroups(iface, {
    title: discNameFrom(await iface._getDiscTitle().catch(() => '')),
    fullWidthTitle: discNameFrom(await iface._getDiscTitle(true).catch(() => ''), true),
    groups: [
      { index: 0, title: null, fullWidthTitle: null, tracks: tracks.filter(track => !grouped.has(track.index)) },
      ...named.map((group, i) => ({
        index: i + 1,
        title: halfWidthTitle(group.title),
        fullWidthTitle: fullWidthTitle(group.title),
        tracks: group.tracks.map(n => byIndex.get(n))
      }))
    ]
  })
}

// The groups from the raw title, trimmed to the tracks that exist: a range
// running past the end is cut short, one with no tracks left is dropped, and
// a track claimed twice stays with its first group.
async function salvageGroups (iface) {
  const count = await iface.getTrackCount()
  const raw = await iface._getDiscTitle().catch(() => '')
  const taken = new Set()
  const groups = []
  for (const part of raw.split('//')) {
    if (part.startsWith('0;')) continue // the disc's own name, not a group
    const match = part.match(/^(\d+)(?:-(\d+))?;(.*)$/)
    if (!match) continue
    const first = parseInt(match[1], 10)
    const last = Math.min(parseInt(match[2] || match[1], 10), count)
    const tracks = []
    for (let n = first - 1; n < last; n++) if (n >= 0 && !taken.has(n)) tracks.push(n)
    tracks.forEach(n => taken.add(n))
    if (tracks.length) groups.push({ title: match[3], tracks })
  }
  return groups
}

// Recorders the standard NetMD download command works on
const STANDARD_DOWNLOAD = /MZ-RH1|MZ-M200/i

// netmd-exploits assembles small ARM patches; in a browser-like context it
// needs its assembler WebAssembly handed over rather than reading it itself
let assemblerReady = false
function loadAssembler (exploits) {
  if (assemblerReady) return
  // Webpack's require.resolve returns a numeric module ID in production.
  // Electron's native resolver returns the actual file inside app.asar.
  const wasm = fs.readFileSync(window.require.resolve('netmd-exploits/assembler.wasm'))
  exploits.Assembler.setWASMArrayBuffer(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength))
  assemblerReady = true
}

// Read a track through the recorder's factory mode (netmd-exploits' ATRAC
// recovery): Type-R, Type-S and Hi-MD chips. The exploit is unloaded
// afterwards, which restores the recorder.
// Returns the path written: .aea for SP, a WAV-wrapped ATRAC3 for LP2/LP4.
async function downloadViaFactoryMode (iface, track, downloadFile, onProgress) {
  const exploits = require('netmd-exploits')
  loadAssembler(exploits)
  try {
    await iface.stop()
  } catch (error) {
    // Not playing
  }
  const factory = await iface.factory()
  const manager = await exploits.ExploitStateManager.create(iface, factory)
  const Downloader = exploits.getBestSuited(exploits.AtracRecovery, manager.device)
  if (!Downloader) {
    throw new Error('Downloading isn\'t supported on this recorder (' + (iface.netMd.getDeviceName() || 'unknown model') + ').')
  }
  const downloader = await manager.require(Downloader)
  const original = downloader.iface
  try {
    downloader.iface = recoveryInterface(original)
    const { data, extension } = await downloader.downloadTrack(track, ({ read, total }) => {
      if (onProgress && total > 0) onProgress(Math.min(100, Math.floor((read / total) * 100)) + '%')
    })
    const outputPath = downloadFile.replace(/\.[^./\\]+$/, '') + '.' + (extension || 'aea')
    fs.writeFileSync(outputPath, Buffer.from(data))
    return outputPath
  } catch (error) {
    if (/Cannot jump to time|Cannot align|Invalid service-mode seek/.test(error.message)) {
      throw new Error('Could not locate the track. After the recorder stops, eject and reinsert the disc before downloading again.')
    }
    throw error
  } finally {
    downloader.iface = original
    await manager.unload(downloader)
  }
}

// Limit the initial trial to the recorder used for the SP album tests.
async function albumSession (iface, count) {
  if (iface.netMd.getDeviceName() !== 'Sony MZ-N910' || !(await getDeviceStatus(iface)).discPresent ||
      ((await iface.getDiscFlags()) & (DiscFlag.writable | DiscFlag.writeProtected)) !== DiscFlag.writable || await iface.getTrackCount() !== count) {
    throw new Error('Gapless SP requires a writable standard MD in an MZ-N910 with the expected track count.')
  }
  const api = require('netmd-exploits')
  loadAssembler(api)
  const factory = await iface.factory()
  const manager = await api.ExploitStateManager.create(iface, factory)
  if (manager.device.isHimd || !/^S/.test(manager.device.versionCode) || !api.isCompatible(api.ForceTOCEdit, manager.device)) {
    throw new Error('This recorder does not support SP album marks.')
  }
  return { factory, manager, api }
}

function formatForDownloadedTrack (format) {
  switch (format) {
    case DiscFormat.lp2:
    case DiscFormat.lp4:
      return 'wav'
    default:
      return 'aea'
  }
}

const toHex = data => Buffer.from(data).toString('hex')

// The recorder's raw answers to the capacity query. netmd-js ignores a refused
// "open" command before it, so this shows whether that's what went wrong.
async function rawCapacity (iface) {
  const answers = []
  iface.sendQuery = async function (query, ...rest) {
    try {
      const reply = await Object.getPrototypeOf(iface).sendQuery.call(iface, query, ...rest)
      answers.push(toHex(query) + ' -> ' + toHex(reply))
      return reply
    } catch (error) {
      answers.push(toHex(query) + ' -> ' + error.message)
      throw error
    }
  }
  try {
    await iface.getDiscCapacity()
  } catch (error) {
    // Already in the answers
  } finally {
    delete iface.sendQuery
  }
  return answers.join('\n')
}

export function createNetMdJsEngine () {
  const engine = {
    id: 'netmd-js',
    abandon: abandonDevice,
    disconnect: () => enqueueDeviceOp(() => releaseDevice()),
    async readDisc () {
      return withDevice(async (iface) => {
        const deviceName = displayName(iface.netMd.getDeviceName())
        const status = await getDeviceStatus(iface)
        if (!status.discPresent) return { noDisc: true, deviceName: deviceName || 'NetMD Device' }
        let disc
        let repairedGroups = false
        try {
          disc = await listContent(iface)
        } catch (error) {
          // A group range that points past the last track (left by deleting
          // tracks) makes netmd-js's parser throw; trim it and read again
          if (!/Assertion failed|is in 2 groups/.test(String(error && error.message))) throw error
          console.warn('netmd-js: repairing group ranges:', error.message)
          await writeGroups(iface, await salvageGroups(iface))
          disc = await listContent(iface)
          repairedGroups = true
        }

        // No disc has neither used nor free space: some recorders (the
        // MDS-JE780 deck family) answer with zeros before they're ready
        if (!disc.used && !disc.left) {
          console.warn('netmd-js: no used or free space reported. Raw answers:\n' + await rawCapacity(iface))
          return { busy: true, reason: 'The recorder reports no used or free space on this disc. Take the disc out and put it back in, then try again.' }
        }

        // netmd-js getDiscTitle() returns empty for discs without the '0;' group
        // prefix in the raw title string. For non-grouped discs the raw title is
        // "DiscTitle//..." where the disc title is the text before the first '//'.
        if (!disc.title && !disc.fullWidthTitle) {
          try {
            const rawTitle = await iface._getDiscTitle()
            disc.title = discNameFrom(rawTitle)
          } catch (e) {
            console.warn('netmd-js _getDiscTitle fallback failed:', e.message)
          }
          if (!disc.fullWidthTitle) {
            try {
              const rawFullWidth = await iface._getDiscTitle(true)
              disc.fullWidthTitle = discNameFrom(rawFullWidth, true)
            } catch (e) {
              // best effort
            }
          }
        }

        const mapped = mapDisc(disc, deviceName)

        // Build groups array from disc.groups
        let groups = []
        if (disc.groups && disc.groups.length > 0) {
          groups = disc.groups.map((g) => ({
            // netmd-js reports tracks outside any group as a group with no title
            name: g.title || '',
            tracks: (g.tracks || []).map((t) => ({
              id: t.index,
              name: t.title || ' ',
              artist: '',
              time: formatTimeFromFrames(t.duration),
              type: encodingToText(t.encoding, t.channel),
              bitrate: encodingToBitrate(t.encoding, t.channel),
              protect: t.protected === TrackFlag.protected ? 'TrPROT' : 'UnProt'
            }))
          }))
        }

        return {
          info: mapped.info,
          tracks: mapped.tracks,
          groups,
          deviceName: deviceName || 'NetMD Device',
          repairedGroups,
          // Matches discSignature(): tells the orchestrator if the disc changes
          signature: mapped.tracks.length + '|' + (mapped.info.writeProtected ? 'locked|' : '') + await iface._getDiscTitle().catch(() => '')
        }
      })
    },
    async deleteTrack (from, to) {
      await withDevice(async (iface) => {
        // The UI's erase-disc flow passes tracks.length as the inclusive end
        // index, so clamp the range to what is actually on the disc.
        const count = await iface.getTrackCount()
        const last = Math.min(to, count - 1)
        for (let track = last; track >= from; track--) {
          await iface.eraseTrack(track)
        }
      })
    },
    // Returns the name as the recorder now has it (as readDisc shows it): the
    // recorder may store a title differently from what was typed
    async renameTrack (trackNo, title) {
      return withDevice(async (iface) => {
        await iface.setTrackTitle(trackNo, halfWidthTitle(title), false)
        // Japanese-capable players show the full-width title; always write it
        // so an old one doesn't outlive a rename
        try {
          await iface.setTrackTitle(trackNo, fullWidthTitle(title), true)
        } catch (error) {
          console.warn('netmd-js: could not set the full-width title:', error.message)
        }
        const stored = await iface.getTrackTitle(trackNo, false).catch(() => null)
        const storedFull = await iface.getTrackTitle(trackNo, true).catch(() => '')
        return stored === null && !storedFull ? null : trackName({ title: stored, fullWidthTitle: storedFull })
      })
    },
    // Whole-disc erase: the recorder's own erase command, then a blank raw
    // title so the disc name and any group definitions go too
    async eraseDisc () {
      await withDevice(async (iface) => {
        await iface.eraseDisc()
        for (const fullWidth of [false, true]) {
          try {
            await iface.setDiscTitle('', fullWidth)
          } catch (error) {
            console.warn('netmd-js: could not clear the disc title after erasing:', error.message)
          }
        }
      })
    },
    // A cheap check for a changed disc (a swap, or one taken out or put in):
    // whether a disc is in, and its track count and raw title. While a disc is
    // loading the recorder rejects these queries: that's { busy: true }, not
    // a failure.
    async discSignature () {
      return withDevice(async (iface) => {
        try {
          const status = await getDeviceStatus(iface)
          if (!status.discPresent) return { present: false, signature: 'none' }
          const count = await iface.getTrackCount()
          const title = await iface._getDiscTitle().catch(() => '')
          const flags = await iface.getDiscFlags()
          const locked = !!(flags & DiscFlag.writeProtected)
          return { present: true, signature: count + '|' + (locked ? 'locked|' : '') + title }
        } catch (error) {
          if (isRefusal(error)) return { busy: true }
          throw error
        }
      })
    },
    // Replace the disc's named groups: [{ title, tracks: [0-based] }], each
    // consecutive (src/renderer/groups.js). Groups live in the disc title as
    // track ranges; netmd-js writes the title back, keeping the disc's name.
    async setGroups (groups) {
      await withDevice(iface => writeGroups(iface, groups))
    },
    async renameDisc (title) {
      await withDevice(async (iface) => {
        await netmdRenameDisc(iface, halfWidthTitle(title))
        // As for tracks, always write the full-width title so an old one
        // doesn't outlive a rename. Not through netmd-js's renameDisc: it looks
        // for full-width groups in the half-width title, so it would drop them.
        // Sanitised first (twice: the fallback for characters it can't store
        // gives ASCII), as setDiscTitle measures the title before doing so.
        try {
          const name = sanitizeFullWidthTitle(sanitizeFullWidthTitle(fullWidthTitle(title)))
          await iface.setDiscTitle(renamedFullWidth(await iface._getDiscTitle(true), name), true)
        } catch (error) {
          console.warn('netmd-js: could not set the full-width disc title:', error.message)
        }
      })
    },
    async moveTrack (from, to) {
      await withDevice(async (iface) => {
        await iface.moveTrack(from, to)
      })
    },
    async runAction (action, trackNo = 0) {
      await withDevice(async (iface) => {
        switch (action) {
          case 'play':
            await iface.gotoTrack(trackNo)
            await iface.play()
            break
          case 'pause':
            await iface.pause()
            break
          case 'stop':
            await iface.stop()
            break
          case 'next':
            await iface.nextTrack()
            break
          case 'prev':
          case 'previous':
            await iface.previousTrack()
            break
          default:
            throw new Error('Unsupported action for netmd-js: ' + action)
        }
      })
    },
    async checkSpAlbum () {
      return withDevice(async iface => {
        await albumSession(iface, 0)
      })
    },
    async markSpAlbum (token, samples, titles, tick) {
      return withDevice(async iface => {
        const { factory, manager, api } = await albumSession(iface, 1)
        const verify = async () => {
          if (cachedIface !== iface || await iface.getTrackCount() !== 1 || await iface.getTrackTitle(0, false) !== token) {
            throw new Error('The recording changed. No track marks were applied.')
          }
        }
        await verify()
        const { readUTOCSector, writeUTOCSector } = require('netmd-js')
        const read = async () => Buffer.from(await readUTOCSector(factory, 0))
        const before = await read()
        const after = require('../../spAlbum').splitAlbum(before, samples)
        const path = require('path')
        const root = path.join(require('@electron/remote').app.getPath('userData'), 'SP backups')
        fs.mkdirSync(root, { recursive: true })
        const folder = fs.mkdtempSync(path.join(root, token + '-'))
        fs.writeFileSync(path.join(folder, 'joined.bin'), before)
        fs.writeFileSync(path.join(folder, 'marked.bin'), after)
        fs.writeFileSync(path.join(folder, 'tracks.json'), JSON.stringify({ samples, titles }))
        const editor = await manager.require(api.ForceTOCEdit)
        try {
          await require('../../spAlbum').applyMarks({
            before,
            after,
            verify,
            read,
            tick,
            write: data => writeUTOCSector(factory, 0, data),
            commit: () => editor.forceTOCEdit()
          })
        } finally {
          await manager.unload(editor)
        }
        if (cachedIface !== iface || await iface.getTrackTitle(0, false) !== token || !(await read()).equals(after)) {
          throw new Error('Could not verify the recorded album. Check the disc before continuing.')
        }
        // The N910 can report the old count until the disc is reloaded.
        // Return the verified map so that no retry can repeat the TOC edit.
        return after
      })
    },
    async titleSpAlbum (token, after, titles, tick) {
      return withDevice(async iface => {
        const { factory } = await albumSession(iface, titles.length)
        const current = Buffer.from(await require('netmd-js').readUTOCSector(factory, 0))
        if (!current.equals(after) || await iface.getTrackTitle(0, false) !== token) {
          throw new Error('The album or its track map changed. No titles were written.')
        }
        for (let i = titles.length - 1; i >= 0; i--) {
          tick()
          if (cachedIface !== iface || await iface.getTrackTitle(0, false) !== token) throw new Error('Disc changed during titling')
          await iface.setTrackTitle(i, halfWidthTitle(titles[i]), false)
          await iface.setTrackTitle(i, fullWidthTitle(titles[i]), true)
        }
      })
    },
    async sendTrack (file, trackTitle, onProgress, conversionMode = 'SP', { fasterSp = false, spAlbum = false } = {}) {
      return enqueueDeviceOp(async () => {
        const { ipcRenderer } = require('electron')
        if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') {
          throw new Error('Electron ipcRenderer unavailable for netmd-js utility upload')
        }

        // The upload utility process needs exclusive access to the USB device,
        // so drop the renderer's cached connection first (after any in-flight
        // device operation finishes).
        await releaseDevice()

        const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`
        console.info('[netmd-js renderer] utility upload start', { id, trackTitle, conversionMode })
        const progressHandler = (_event, payload) => {
          if (!payload || payload.id !== id || !onProgress) return
          if (payload.percent !== undefined && payload.percent !== null) {
            console.info('[netmd-js renderer] utility upload progress', { id, percent: payload.percent })
            onProgress(`${payload.percent}%`)
          }
        }

        ipcRenderer.on('netmdjs-upload-progress', progressHandler)
        uploadInProgress = true
        try {
          await ipcRenderer.invoke('netmdjs-upload-track', {
            id,
            file,
            trackTitle: halfWidthTitle(trackTitle),
            fullWidthTitle: fullWidthTitle(trackTitle) || undefined,
            spAlbum,
            fasterSp,
            conversionMode
          })
          console.info('[netmd-js renderer] utility upload done', { id })
        } finally {
          uploadInProgress = false
          ipcRenderer.removeListener('netmdjs-upload-progress', progressHandler)
        }
      })
    },
    // Downloads: the MZ-RH1 (and M200) support the standard NetMD download
    // command; other Sony/Aiwa portables can be read through their factory
    // (service) mode with netmd-exploits, when the user has turned that on.
    async recvTrack (trackNo, downloadFile, onProgress, { factoryMode = false } = {}) {
      return withDevice(async (iface) => {
        downloadInProgress = true
        try {
          const name = iface.netMd.getDeviceName() || ''
          if (factoryMode && !STANDARD_DOWNLOAD.test(name)) {
            // Awaited here, so downloadInProgress stays set until it ends
            return await downloadViaFactoryMode(iface, trackNo - 1, downloadFile, onProgress)
          }
          const [format, data] = await upload(iface, trackNo - 1, ({ readBytes, totalBytes }) => {
            if (!onProgress || totalBytes <= 0) return
            const percent = Math.floor((readBytes / totalBytes) * 100) + '%'
            onProgress(percent)
          })

          const outputPath = downloadFile.replace(/\.[^.]+$/, '') + '.' + formatForDownloadedTrack(format)
          fs.writeFileSync(outputPath, Buffer.from(data))
          return outputPath
        } finally {
          downloadInProgress = false
        }
      })
    }
  }
  // While a disc is loading the recorder refuses commands: reading the disc
  // then answers { busy: true }, and the orchestrator waits rather than fails
  const read = engine.readDisc
  engine.readDisc = async () => {
    try {
      return await read()
    } catch (error) {
      if (isRefusal(error)) return { busy: true }
      throw error
    }
  }
  return engine
}
