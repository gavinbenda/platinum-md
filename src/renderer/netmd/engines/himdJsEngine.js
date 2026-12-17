import fs from 'fs'

const {
  BLOCK_SIZE,
  HIMD_AUDIO_SIZE,
  getBytesPerFrame,
  DevicesIds,
  HiMD,
  HiMDKBPSToFrameSize,
  HiMDSecureSession,
  NativeHiMDFilesystem,
  UMSCHiMDFilesystem,
  addGroup: addHiMdGroup,
  deleteGroup: deleteHiMdGroup,
  deleteTracks,
  dumpTrack,
  generateCodecInfo,
  getAllTracks,
  getGroups,
  moveTrack: moveHiMdTrack,
  renameDisc: renameHiMdDisc,
  renameTrack: renameHiMdTrack,
  uploadMP3Track,
  uploadMacDependent
} = require('himd-js')
const { usb, WebUSBDevice } = require('usb')
const { connectHelper, ProxyUSBDevice } = require('./usb-proxy')

export const HIMD_ACCESS_FILESYSTEM = 'filesystem'
export const HIMD_ACCESS_DIRECT = 'direct'

// Map himd-js codec names to the labels the UI's download logic expects
const hiMdFormat = require('./himd-format')
const openAppendStream = require('./himd-append')
const DUMP_EXTENSIONS = { MP3: 'mp3', WAV: 'wav', OMA: 'oma' }

function secondsToTime (seconds) {
  const value = Math.max(0, seconds || 0)
  const hh = String(Math.floor(value / 3600)).padStart(2, '0')
  const mm = String(Math.floor((value % 3600) / 60)).padStart(2, '0')
  const ss = String(value % 60).padStart(2, '0')
  return hh + ':' + mm + ':' + ss + '.00'
}

function formatBytes (bytes) {
  if (!bytes || bytes <= 0) return '0 MB'
  const mb = bytes / (1024 * 1024)
  if (mb >= 1024) {
    return (mb / 1024).toFixed(2) + ' GB'
  }
  return Math.round(mb) + ' MB'
}

function toArrayBuffer (buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
}

function extractWavData (buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF') {
    return { rawData: buffer, littleEndian: false }
  }

  let offset = 12
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4)
    const chunkSize = buffer.readUInt32LE(offset + 4)
    const chunkDataStart = offset + 8

    if (chunkId === 'data') {
      return {
        rawData: buffer.slice(chunkDataStart, chunkDataStart + chunkSize),
        littleEndian: true
      }
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2)
  }

  return { rawData: buffer, littleEndian: false }
}

function convertPcm16LeToBe (buffer) {
  const converted = Buffer.from(buffer)
  for (let i = 0; i + 1 < converted.length; i += 2) {
    const low = converted[i]
    converted[i] = converted[i + 1]
    converted[i + 1] = low
  }
  return converted
}

function formatTrack (track) {
  return {
    no: track.index,
    name: track.title || ' ',
    time: secondsToTime(track.duration),
    format: hiMdFormat(track),
    bitrate: track.bitrate ? track.bitrate + 'kbps' : '-',
    protect: 'UnProt'
  }
}

// ---------------------------------------------------------------------------
// Direct USB mode: claim the device's mass-storage interface so himd-js can
// issue SCSI commands itself. This unlocks ATRAC3/PCM uploads with proper DRM
// signing, which plain filesystem access cannot do.
// ---------------------------------------------------------------------------

// Cached direct-mode connection. Claiming the interface is slow and exclusive,
// so it is kept open across operations (the OS cannot mount the disc while we
// hold it, which also means no external changes can invalidate our state).
let directConnection = null

// Serialize all Hi-MD operations - interleaving filesystem/SCSI exchanges
// would corrupt the disc state.
let himdQueue = Promise.resolve()

function enqueueHiMdOp (fn) {
  const run = himdQueue.then(fn)
  himdQueue = run.then(() => {}, () => {})
  return run
}

function findHiMdUsbDevice () {
  return usb.getDeviceList().find((device) =>
    DevicesIds.some(({ vendorId, deviceId }) =>
      device.deviceDescriptor.idVendor === vendorId &&
      device.deviceDescriptor.idProduct === deviceId
    )
  )
}

// The OS's USB mass-storage driver owns the device by default and must be
// detached before the interface can be claimed. This works unprivileged on
// Linux; on macOS libusb can only capture the device when running as root.
function detachKernelDriver (legacyDevice) {
  legacyDevice.open()
  try {
    for (const iface of legacyDevice.interfaces) {
      try {
        if (iface.isKernelDriverActive()) {
          iface.detachKernelDriver()
        }
      } catch (error) {
        console.warn('himd-js: could not detach kernel driver:', error.message)
      }
    }
  } finally {
    legacyDevice.close()
  }
}

// macOS: unless the app itself runs as root, Direct USB goes through the
// root helper (resources/himd-usb-helper.js), started with one password
// prompt per session. The connection to it is kept for the session.
let helperClient = null
const needsHelper = () => process.platform === 'darwin' && typeof process.getuid === 'function' && process.getuid() !== 0

let authorizing = null

export async function directReady () {
  if (directConnection || !needsHelper()) return true
  const recorder = findHiMdUsbDevice()
  return !!recorder && require('../../../../resources/himd-native').ready(recorder.deviceDescriptor.idProduct)
}

// Asking for permission must not claim a device. The orchestrator checks
// that the same mode is still selected before opening it.
export async function authorizeDirect () {
  if (!needsHelper() || (helperClient && !helperClient.closed)) return
  if (!authorizing) {
    const { ipcRenderer } = require('electron')
    authorizing = ipcRenderer.invoke('himd-helper-start')
      .then(connectHelper)
      .then(client => { helperClient = client })
      .finally(() => { authorizing = null })
  }
  await authorizing
}

async function openViaHelper () {
  await authorizeDirect()
  const device = await ProxyUSBDevice.open(helperClient)
  // The native helper already owns the interface. A USB device reset
  // here would invalidate its pipes and trigger another plug event.
  try {
    const filesystem = new UMSCHiMDFilesystem(device)
    await filesystem.init()
    return { device, filesystem }
  } catch (error) {
    await device.close().catch(() => {})
    throw error
  }
}

async function openDirectConnection () {
  if (directConnection) {
    return directConnection
  }
  if (needsHelper()) {
    directConnection = await openViaHelper()
    return directConnection
  }

  const legacyDevice = findHiMdUsbDevice()
  if (!legacyDevice) {
    throw new Error('No Hi-MD USB device found. Connect the device and make sure it is in disc mode.')
  }

  detachKernelDriver(legacyDevice)
  const device = await WebUSBDevice.createInstance(legacyDevice)
  try {
    await device.open()
    try {
      await device.reset()
    } catch (error) {
      // Some devices reject the reset; not fatal
    }
    const filesystem = new UMSCHiMDFilesystem(device)
    await filesystem.init()
    directConnection = { device, filesystem }
    return directConnection
  } catch (error) {
    try {
      await device.close()
    } catch (e) {
      // best effort
    }
    const message = String((error && error.message) || error)
    if (/LIBUSB_ERROR_ACCESS|LIBUSB_ERROR_BUSY|claimInterface/i.test(message)) {
      throw new Error(
        'Could not claim the Hi-MD USB interface (' + message + '). ' +
        'The OS mass-storage driver still owns the device. ' +
        (process.platform === 'darwin'
          ? 'Eject the Hi-MD disc in Finder and try again.'
          : 'Eject/unmount the disc and try again.')
      )
    }
    throw error
  }
}

// On page reload, close a Direct USB device synchronously (an asynchronous
// close doesn't finish before the page is gone, leaving the device claimed)
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    const connection = directConnection
    directConnection = null
    try {
      const legacy = connection && connection.device && connection.device.device
      if (legacy && typeof legacy.close === 'function') legacy.close()
    } catch (error) {
      // Already closed
    }
  })
}
// Development hot reloads replace this module; close the device first
if (typeof module !== 'undefined' && module.hot) {
  module.hot.dispose(() => { closeDirectConnection() })
}

async function closeDirectConnection () {
  if (!directConnection) {
    return
  }
  const { device } = directConnection
  directConnection = null
  try {
    await device.close()
  } catch (error) {
    // best effort
  }
}

// The orchestrator gave up on an operation (time limit): forget the
// connection and the queue without waiting for the stuck operation. The handle
// isn't closed while a transfer may be in flight; unplugging releases it.
function abandonHiMd () {
  directConnection = null
  himdQueue = Promise.resolve()
}

function withHiMd (himdPath, accessMode, fn) {
  return enqueueHiMdOp(async () => {
    if (accessMode === HIMD_ACCESS_DIRECT) {
      try {
        const { filesystem } = await openDirectConnection()
        const himd = await HiMD.init(filesystem)
        return await fn(himd, filesystem)
      } catch (error) {
        // The connection may be stale (device unplugged, SCSI error) - drop
        // it so the next operation reconnects from scratch.
        await closeDirectConnection()
        throw error
      }
    }

    if (!himdPath) {
      throw new Error('Hi-MD path is not set. Choose the mounted Hi-MD drive in Settings.')
    }
    const filesystem = new NativeHiMDFilesystem(himdPath)
    const himd = await HiMD.init(filesystem)
    return fn(himd, filesystem)
  })
}

const { writeDump } = require('../../downloads')
const { checkHiMdSpace } = require('../../discspace')

async function spaceOnDisc (filesystem, accessMode, root) {
  if (accessMode === HIMD_ACCESS_DIRECT) return filesystem.statFilesystem()
  const { bavail, blocks, bfree, bsize } = await fs.promises.statfs(root)
  return { left: bavail * bsize, used: (blocks - bfree) * bsize }
}

function discId (himd) {
  return Buffer.from(himd.getDiscId()).toString('hex')
}

export function createHiMdJsEngine (himdPath, accessMode = HIMD_ACCESS_FILESYSTEM) {
  return {
    id: 'himd-js',
    abandon: abandonHiMd,
    disconnect: () => enqueueHiMdOp(() => closeDirectConnection()),
    async readDisc () {
      return withHiMd(himdPath, accessMode, async (himd, filesystem) => {
        const tracks = getAllTracks(himd).map(formatTrack)

        let freeBytes = null
        let usedBytes = null
        let availableTime = ''
        let recordedTime = ''
        try {
          const stat = await spaceOnDisc(filesystem, accessMode, himdPath)
          freeBytes = stat.left
          usedBytes = stat.used
          availableTime = formatBytes(stat.left)
          recordedTime = formatBytes(stat.used)
        } catch (error) {
          // Space stats are cosmetic; ignore failures
        }

        // Only present the grouped view when the disc actually uses groups
        const rawGroups = getGroups(himd)
        let groups = []
        if (rawGroups.length > 1 || (rawGroups.length === 1 && rawGroups[0].title)) {
          groups = rawGroups.map((group) => ({
            name: group.title || '', // the leftovers; the UI labels them Ungrouped
            tracks: (group.tracks || []).map((track) => ({
              id: track.index,
              name: track.title || ' ',
              artist: track.artist || '',
              time: secondsToTime(track.duration),
              type: hiMdFormat(track),
              bitrate: track.bitrate ? track.bitrate + 'kbps' : '-',
              protect: 'UnProt'
            }))
          }))
        }

        const deviceName = accessMode === HIMD_ACCESS_DIRECT
          ? 'Hi-MD: ' + himd.getDeviceName()
          : 'Hi-MD: ' + himdPath

        return {
          info: {
            title: himd.getDiscTitle() || '',
            device: deviceName,
            availableTime,
            freeBytes,
            usedBytes,
            discId: discId(himd),
            recordedTime
          },
          tracks,
          groups,
          deviceName
        }
      })
    },
    async deleteTrack (from, to) {
      await withHiMd(himdPath, accessMode, async (himd) => {
        const trackCount = getAllTracks(himd).length
        const last = Math.min(to, trackCount - 1)
        const indices = []
        for (let i = from; i <= last; i++) {
          indices.push(i)
        }
        if (indices.length === 0) return
        await deleteTracks(himd, indices)
      })
    },
    async renameTrack (trackNo, title) {
      await withHiMd(himdPath, accessMode, async (himd) => {
        renameHiMdTrack(himd, trackNo, { title: String(title) })
        await himd.flush()
      })
    },
    // Every track, then the disc title (deleteTracks saves its own changes).
    // Over direct USB the recorder formats the disc itself (Sony's Hi-MD
    // control command), which also clears anything the track list missed.
    async eraseDisc () {
      await withHiMd(himdPath, accessMode, async (himd) => {
        if (accessMode === HIMD_ACCESS_DIRECT) {
          await himd.wipe(true)
          return
        }
        const count = getAllTracks(himd).length
        if (count) await deleteTracks(himd, Array.from({ length: count }, (_, i) => i))
        for (let i = himd.getGroupCount() - 1; i >= 0; i--) deleteHiMdGroup(himd, i)
        renameHiMdDisc(himd, '')
        await himd.flush()
      })
    },
    // Replace the disc's named groups: [{ title, tracks: [0-based] }], each
    // consecutive. Existing groups are removed last-first (indices shift down
    // as each goes), then the new ones added in disc order.
    async setGroups (groups) {
      await withHiMd(himdPath, accessMode, async (himd) => {
        for (let i = himd.getGroupCount() - 1; i >= 0; i--) deleteHiMdGroup(himd, i)
        const ordered = [...groups].sort((a, b) => Math.min(...a.tracks) - Math.min(...b.tracks))
        for (const group of ordered) {
          const start = Math.min(...group.tracks)
          addHiMdGroup(himd, String(group.title), start, group.tracks.length)
        }
        await himd.flush()
      })
    },
    async renameDisc (title) {
      await withHiMd(himdPath, accessMode, async (himd) => {
        renameHiMdDisc(himd, String(title))
        await himd.flush()
      })
    },
    async moveTrack (from, to) {
      await withHiMd(himdPath, accessMode, async (himd) => {
        moveHiMdTrack(himd, from, to)
        await himd.flush()
      })
    },
    async runAction (action, trackNo = 0) {
      throw new Error('Playback actions are not supported in Hi-MD mode')
    },
    async sendTrack (file, trackTitle, onProgress, uploadFormat = 'MP3', { expectedId } = {}) {
      await withHiMd(himdPath, accessMode, async (himd, filesystem) => {
        if (expectedId && discId(himd) !== expectedId) throw new Error('Hi-MD disc changed before upload.')
        const { left } = await spaceOnDisc(filesystem, accessMode, himdPath)
        const fileBuffer = fs.readFileSync(file)
        const progressHandler = ({ byte, totalBytes }) => {
          if (!onProgress || !totalBytes) return
          onProgress(Math.min(100, Math.floor((byte / totalBytes) * 100)) + '%')
        }

        if (uploadFormat === 'MP3') {
          checkHiMdSpace(fileBuffer.length, left, null, BLOCK_SIZE, HIMD_AUDIO_SIZE)
          const writeStream = await openAppendStream(himd)
          await uploadMP3Track(himd, writeStream, toArrayBuffer(fileBuffer), { title: trackTitle }, progressHandler)
          await himd.flush()
          return
        }

        // ATRAC3/PCM tracks are DRM-signed; that needs the SCSI session only
        // available in direct USB mode.
        if (accessMode !== HIMD_ACCESS_DIRECT) {
          throw new Error('Hi-SP/Hi-LP/LP2/LP4/PCM uploads require Direct USB access mode (Settings > Device Mode). Filesystem mode supports MP3 only.')
        }

        const { rawData, littleEndian } = extractWavData(fileBuffer)
        let payload = rawData
        let codecInfo
        if (uploadFormat === 'PCM') {
          // Hi-MD stores LPCM big-endian; WAV input is little-endian
          payload = littleEndian ? convertPcm16LeToBe(rawData) : rawData
          codecInfo = generateCodecInfo('PCM', 64)
        } else if (uploadFormat === 'Hi-SP' || uploadFormat === 'Hi-LP') {
          const frameBytes = HiMDKBPSToFrameSize.atrac3plus[uploadFormat === 'Hi-LP' ? 64 : 256]
          if (!littleEndian || !rawData.length || rawData.length % frameBytes) {
            throw new Error('Invalid ' + uploadFormat + ' audio frames')
          }
          codecInfo = generateCodecInfo('A3+', frameBytes, 2, 44100)
        } else if (uploadFormat === 'LP2' || uploadFormat === 'LP4') {
          const kbps = uploadFormat === 'LP2' ? 132 : 66
          codecInfo = generateCodecInfo('AT3', HiMDKBPSToFrameSize.atrac3[kbps])
        } else {
          throw new Error('Unsupported Hi-MD upload format: ' + uploadFormat)
        }

        checkHiMdSpace(payload.length, left, getBytesPerFrame(codecInfo), BLOCK_SIZE, HIMD_AUDIO_SIZE, uploadFormat === 'PCM')
        const writeStream = await openAppendStream(himd)
        const session = new HiMDSecureSession(himd, filesystem.driver)
        await session.performAuthentication()
        await uploadMacDependent(himd, session, writeStream, toArrayBuffer(payload), codecInfo, { title: trackTitle }, progressHandler)
        await himd.flush()
        await session.finalizeSession()
      })
    },
    async recvTrack (trackNo, downloadFile, onProgress) {
      return withHiMd(himdPath, accessMode, async (himd) => {
        const slot = himd.trackIndexToTrackSlot(trackNo - 1)
        const dump = dumpTrack(himd, slot)
        const extension = DUMP_EXTENSIONS[dump.format] || 'bin'
        const outputPath = downloadFile.replace(/\.[^./\\]+$/, '') + '.' + extension
        await writeDump(outputPath, dump.data, BLOCK_SIZE, onProgress)
        return outputPath
      })
    }
  }
}
