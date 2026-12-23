'use strict'

const fs = require('fs')
const { Worker } = require('worker_threads')
const { WebUSB } = require('usb')
const {
  DevicesIds,
  DiscFormat,
  MDSession,
  MDTrack,
  Wireformat,
  getDeviceStatus,
  openNewDevice
} = require('netmd-js')
const { makeGetAsyncPacketIteratorOnWorkerThread } = require('netmd-js/dist/node-encrypt-worker')

function postMessage (type, payload) {
  if (process.parentPort) {
    process.parentPort.postMessage({ type, payload })
  }
}

function createWebUsb () {
  return new WebUSB({
    allowedDevices: DevicesIds.map(({ deviceId, vendorId }) => ({ vendorId, productId: deviceId })),
    deviceTimeout: 1000000
  })
}

function toArrayBuffer (buffer) {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
}

function extractWavData (buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF') {
    return { rawData: buffer, littleEndian: false }
  }

  let stereoPcm = false
  let offset = 12
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4)
    const chunkSize = buffer.readUInt32LE(offset + 4)
    const chunkDataStart = offset + 8

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkDataStart + chunkSize <= buffer.length) {
      stereoPcm = buffer.readUInt16LE(chunkDataStart) === 1 &&
        buffer.readUInt16LE(chunkDataStart + 2) === 2 &&
        buffer.readUInt32LE(chunkDataStart + 4) === 44100 &&
        buffer.readUInt16LE(chunkDataStart + 14) === 16
    }
    if (chunkId === 'data') {
      if (chunkDataStart + chunkSize > buffer.length) throw new Error('Truncated WAV data')
      return {
        rawData: buffer.slice(chunkDataStart, chunkDataStart + chunkSize),
        stereoPcm,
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

function normalizeUploadData (fileBuffer, conversionMode) {
  if (conversionMode === 'LP2 105') {
    if (!fileBuffer.length || fileBuffer.length % 304) throw new Error('Invalid LP2 105 frame length')
    return fileBuffer
  }
  if (conversionMode === 'SP Mono') {
    // PCM on the wire still has two channels. Send the same mix in both.
    const { rawData, stereoPcm } = extractWavData(fileBuffer)
    if (!stereoPcm || !rawData.length || rawData.length % 4) throw new Error('SP Mono requires 44.1 kHz 16-bit stereo PCM')
    const pcm = Buffer.allocUnsafe(rawData.length)
    for (let i = 0; i < rawData.length; i += 4) {
      const sample = Math.round((rawData.readInt16LE(i) + rawData.readInt16LE(i + 2)) / 2)
      pcm.writeInt16BE(sample, i)
      pcm.writeInt16BE(sample, i + 2)
    }
    return pcm
  }
  if (conversionMode === 'SP') {
    const { rawData, littleEndian } = extractWavData(fileBuffer)
    return littleEndian ? convertPcm16LeToBe(rawData) : rawData
  }
  const { rawData } = extractWavData(fileBuffer)
  return rawData
}

function toWireFormat (conversionMode) {
  switch (conversionMode) {
    case 'LP2':
      return Wireformat.lp2
    case 'LP4':
      return Wireformat.lp4
    case 'LP2 105':
      return Wireformat.l105kbps
    case 'SP':
    case 'SP Mono':
      return Wireformat.pcm
    default:
      throw new Error('Unsupported NetMD format: ' + conversionMode)
  }
}

// Faster SP transfers (Settings > MD, opt-in): on Type-S recorders,
// netmd-exploits' PCMFasterUpload patches two values in the recorder's
// firmware memory for quicker PCM uploads. Removed again straight after the
// upload (and gone on a power cycle anyway). Other recorders upload normally.
async function enableFasterSp (iface) {
  // Only Type-S portables can qualify; don't put anything else into factory
  // mode just to find out (RH1/M200, Hi-MD models, decks, other makes)
  const name = (iface.netMd.getDeviceName && iface.netMd.getDeviceName()) || ''
  if (!/^(Sony|Aiwa)\b/i.test(name) || /RH1|M200|NH\d|RH\d|DH10|LAM|CMT|MDS|DS-HMD|PCGA|NW-/i.test(name)) {
    console.info('[utility] faster SP: not for ' + (name || 'this recorder'))
    return null
  }
  try {
    const exploits = require('netmd-exploits')
    const manager = await exploits.ExploitStateManager.create(iface, await iface.factory())
    if (!exploits.isCompatible(exploits.PCMFasterUpload, manager.device)) {
      console.info('[utility] faster SP: not supported on this recorder')
      return null
    }
    await manager.require(exploits.PCMFasterUpload)
    console.info('[utility] faster SP: on')
    return async () => {
      await manager.unload(exploits.PCMFasterUpload)
      console.info('[utility] faster SP: off')
    }
  } catch (error) {
    console.warn('[utility] faster SP unavailable:', error && error.message)
    return null
  }
}

async function enableMonoSp (iface) {
  const name = iface.netMd.getDeviceName() || ''
  const unsupported = new Error('SP Mono is unavailable on ' + (name || 'this recorder') + '. Select SP stereo or LP2.')
  if (!/^(Sony MZ-(?:N(?!H)|S1)|Aiwa AM-N)/i.test(name)) throw unsupported
  const api = require('netmd-exploits')
  const manager = await api.ExploitStateManager.create(iface, await iface.factory())
  if (manager.device.isHimd || !api.isCompatible(api.MonoSPUpload, manager.device)) throw unsupported
  await manager.require(api.MonoSPUpload)
  return () => manager.unload(api.MonoSPUpload)
}

// Less than the app's own limit on a silent transfer (90 s), so its error,
// which says what the recorder was doing, is the one shown
const READY_TIMEOUT_MS = 60000
const RELEASE_TIMEOUT_MS = 5000

// netmd-js waits for a reply forever; give up after `ms`
function withLimit (work, ms, onLimit) {
  let timer
  const limit = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(onLimit())), ms)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

async function waitUntilReady (iface) {
  let last = 'no answer'
  let stopped = false
  const poll = async () => {
    while (!stopped) {
      const { state } = await getDeviceStatus(iface)
      if (state === 'ready' || state === 'discBlank') return
      let raw = ''
      try {
        raw = ' ' + Buffer.from(await iface.getPlaybackStatus2()).toString('hex')
      } catch (error) {
        // The state's name will have to do
      }
      if (state + raw !== last) console.info('[utility] waiting for the recorder:', state + raw)
      last = state + raw
      await new Promise(resolve => setTimeout(resolve, 200))
    }
  }
  try {
    await withLimit(poll(), READY_TIMEOUT_MS, () => 'The recorder didn\'t get ready to record (its status: ' + last + ').')
  } finally {
    stopped = true
  }
}

const notImplemented = error => !!error && !!error.constructor && error.constructor.name === 'NetMDNotImplemented'

// netmd-js's prepareDownload(), except that its wait for the recorder has no
// limit, and it fails on recorders without the "acquire" command (reported for
// the MDS-JE780), which can record without it.
async function prepareRecorder (iface) {
  await waitUntilReady(iface)
  try {
    await iface.sessionKeyForget()
    await iface.leaveSecureSession()
  } catch (error) {
    // No session was open
  }
  try {
    await iface.acquire()
  } catch (error) {
    if (!notImplemented(error)) throw error
    console.info('[utility] this recorder has no acquire command; continuing')
  }
  try {
    await iface.disableNewTrackProtection(1)
  } catch (error) {
    // Not supported on every recorder
  }
}

async function uploadTrack ({ id, file, trackTitle, fullWidthTitle, conversionMode, fasterSp, spAlbum }) {
  console.info('[utility] upload start', { id, trackTitle, conversionMode })
  const fileBuffer = fs.readFileSync(file)
  const rawData = normalizeUploadData(fileBuffer, conversionMode || 'SP')
  const wireformat = toWireFormat(conversionMode || 'SP')
  const total = rawData.byteLength

  let encrypted = 0
  let written = 0
  let writeTotal = total
  let lastPercent = -1
  // Progress is what has reached the recorder; encryption runs well ahead of it
  const emitProgress = () => {
    if (total <= 0) return
    const percent = Math.min(100, Math.floor((written / writeTotal) * 100))
    if (percent === lastPercent) return
    lastPercent = percent
    postMessage('upload-progress', { id, percent, encrypted, written, total })
  }

  const workerPath = require.resolve('netmd-js/dist/node-encrypt-worker.js')
  const worker = new Worker(workerPath)
  console.info('[utility] worker started', workerPath)
  const iteratorFactory = makeGetAsyncPacketIteratorOnWorkerThread(worker, ({ encryptedBytes }) => {
    encrypted = encryptedBytes || 0
    emitProgress()
  })
  const mdTrack = new MDTrack(trackTitle, wireformat, toArrayBuffer(rawData), 0x400, fullWidthTitle || undefined, iteratorFactory)

  let iface = null
  try {
    // The app may still be letting go of the device; give it a few seconds
    for (let attempt = 0; ; attempt++) {
      try {
        iface = await openNewDevice(createWebUsb())
        break
      } catch (error) {
        if (!/LIBUSB_ERROR_(ACCESS|BUSY)/.test(String(error && error.message)) || attempt >= 8) throw error
        await new Promise(resolve => setTimeout(resolve, 500))
      }
    }
    if (!iface) {
      throw new Error('No NetMD devices found (is another process using the device?)')
    }

    if (spAlbum && (conversionMode !== 'SP' || fasterSp || iface.netMd.getDeviceName() !== 'Sony MZ-N910' ||
        await iface.getTrackCount() !== 0 || ((await iface.getDiscFlags()) & require('netmd-js').DiscFlag.writeProtected))) {
      throw new Error('Gapless SP requires a blank writable MD in the MZ-N910.')
    }
    const mono = conversionMode === 'SP Mono'
    let operationError
    const disableMono = mono ? await enableMonoSp(iface) : null
    const disableFasterSp = fasterSp && (conversionMode || 'SP') === 'SP' ? await enableFasterSp(iface) : null
    try {
      console.info('[utility] prepare start')
      await prepareRecorder(iface)
      console.info('[utility] prepare done')
      const session = new MDSession(iface)
      console.info('[utility] session init start')
      await session.init()
      console.info('[utility] session init done, downloadTrack start')
      try {
        await session.downloadTrack(mdTrack, ({ writtenBytes, totalBytes }) => {
          written = writtenBytes || 0
          if (totalBytes) writeTotal = totalBytes
          emitProgress()
        }, mono ? DiscFormat.spMono : undefined)
        console.info('[utility] downloadTrack done')
      } finally {
        try {
          await session.close()
        } catch (error) {
          console.warn('[utility] session close failed:', error && error.message)
        }
      }
    } catch (error) {
      operationError = error
    } finally {
      if (disableMono) {
        try {
          await disableMono()
        } catch (error) {
          const context = operationError ? operationError.message + ' ' : ''
          operationError = new Error(context + 'SP Mono cleanup failed. Power cycle the recorder and check the disc before retrying. ' + error.message)
        }
      }
      if (disableFasterSp) await disableFasterSp().catch(error => console.warn('[utility] faster SP: could not remove:', error && error.message))
    }
    if (operationError) throw operationError
  } finally {
    // Fully release the device BEFORE reporting completion, so the renderer
    // can reconnect immediately without hitting a busy USB interface.
    try {
      await worker.terminate()
    } catch (error) {
      // best effort
    }
    if (iface) {
      try {
        await withLimit(iface.release(), RELEASE_TIMEOUT_MS, () => 'No answer')
      } catch (error) {
        // best effort
      }
      try {
        await withLimit(iface.terminate(), RELEASE_TIMEOUT_MS, () => 'No answer')
      } catch (error) {
        // best effort
      }
      // release()/terminate() only end the MiniDisc session; the USB
      // interface stays claimed until it's released and the device closed
      try {
        await iface.netMd.device.releaseInterface(iface.netMd.iface)
      } catch (error) {
        // Not claimed
      }
      try {
        await iface.netMd.device.close()
      } catch (error) {
        // Already closed
      }
    }
  }
  postMessage('upload-done', { id })
}

// Electron's parentPort delivers a MessageEvent: the payload is on `event.data`.
process.parentPort.on('message', async (event) => {
  const message = event && event.data !== undefined ? event.data : event
  if (!message || message.type !== 'upload-track') {
    return
  }
  console.info('[utility] message upload-track', message.payload && message.payload.id)
  try {
    await uploadTrack(message.payload)
  } catch (error) {
    postMessage('upload-error', {
      id: message.payload && message.payload.id,
      message: (error && error.message) ? error.message : String(error)
    })
  }
})
