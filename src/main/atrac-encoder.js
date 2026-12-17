'use strict'

const path = require('path')
const { Worker } = require('worker_threads')

// Run each encode in a fresh worker so the Electron UI and USB queue stay responsive.
function encodeInWorker (resourcesPath, workerFile, wavBuffer, bitrate, encoder) {
  return new Promise((resolve, reject) => {
    const wav = Uint8Array.from(wavBuffer).buffer
    const worker = new Worker(path.join(resourcesPath, workerFile))
    const finish = (error, data) => {
      clearTimeout(timeout)
      worker.removeAllListeners()
      worker.terminate().catch(() => {})
      if (error) reject(error)
      else resolve(data)
    }
    const timeout = setTimeout(() => finish(new Error('ATRAC encoding timed out')), 30 * 60 * 1000)
    worker.once('error', error => finish(error))
    worker.once('exit', code => finish(new Error('ATRAC encoder exited without a result (code ' + code + ')')))
    worker.once('message', msg => {
      if (!msg || !msg.ok) return finish(new Error((msg && msg.error) || 'ATRAC encoding failed'))
      finish(null, Buffer.from(msg.data))
    })
    worker.postMessage({ wav, bitrate, encoder }, [wav])
  })
}

async function encodeAtrac3 (resourcesPath, wavBuffer, mode, encoder = 'atrac-encoder') {
  if (mode === 'LP2 105') {
    if (encoder !== 'atrac-encoder') throw new Error('LP2 105 requires Platinum-ATRAC')
    const data = await encodeInWorker(resourcesPath, 'atrac-encoder/worker.js', wavBuffer, 105, encoder)
    if (!data.length || data.length % 304) throw new Error('Invalid 105 kbps ATRAC3 frames')
    return data
  }
  if (!['LP2', 'LP4'].includes(mode)) throw new Error('Unsupported ATRAC mode: ' + mode)
  const workers = {
    'atrac-encoder': 'atrac-encoder/worker.js',
    'kai-h': 'atrac-encoder/worker.js',
    atracdenc: 'atracdenc-wasm/atracdenc-worker.js'
  }
  if (!Object.prototype.hasOwnProperty.call(workers, encoder)) throw new Error('Unknown ATRAC encoder: ' + encoder)
  const bitrate = encoder === 'atracdenc' ? (mode === 'LP2' ? 128 : 64) : (mode === 'LP2' ? 132 : 66)
  const raw = await encodeInWorker(resourcesPath, workers[encoder], wavBuffer, bitrate, encoder)
  const frameSize = mode === 'LP2' ? 384 : 192
  if (!raw.length || raw.length % frameSize) throw new Error('ATRAC encoder returned invalid frames')
  return raw
}

async function encodeHiMdAtrac3plus (resourcesPath, wavBuffer, mode) {
  if (mode !== 'Hi-SP' && mode !== 'Hi-LP') throw new Error('Unsupported Hi-MD ATRAC3plus mode: ' + mode)
  return encodeInWorker(resourcesPath, 'hisp-encoder/worker.js', wavBuffer, mode === 'Hi-LP' ? 64 : 256)
}

function encodeHiSp (resourcesPath, wavBuffer) {
  return encodeHiMdAtrac3plus(resourcesPath, wavBuffer, 'Hi-SP')
}

// Gapless LP2/LP4: encode several WAV files as one continuous stream with the
// bundled encoder's streaming API (resources/atrac-encoder/stream-worker.js).
// Returns { frames, frameBytes, trackSamples }; the renderer splits the frames.
function encodeAtrac3Stream (resourcesPath, files, mode, encoder = 'atrac-encoder') {
  return new Promise((resolve, reject) => {
    if (!['LP2', 'LP4'].includes(mode)) throw new Error('Unsupported ATRAC mode: ' + mode)
    if (!['atrac-encoder', 'kai-h'].includes(encoder)) throw new Error('Unsupported gapless encoder: ' + encoder)
    const worker = new Worker(path.join(resourcesPath, 'atrac-encoder', 'stream-worker.js'))
    const finish = (error, data) => {
      clearTimeout(timeout)
      worker.removeAllListeners()
      worker.terminate().catch(() => {})
      if (error) reject(error)
      else resolve(data)
    }
    const timeout = setTimeout(() => finish(new Error('ATRAC encoding timed out')), 60 * 60 * 1000)
    worker.once('error', error => finish(error))
    worker.once('exit', code => finish(new Error('ATRAC encoder exited without a result (code ' + code + ')')))
    worker.once('message', msg => {
      if (!msg || !msg.ok) return finish(new Error((msg && msg.error) || 'ATRAC encoding failed'))
      const frames = Buffer.from(msg.data)
      if (!frames.length || frames.length % msg.frameBytes) return finish(new Error('ATRAC encoder returned invalid frames'))
      finish(null, { frames, frameBytes: msg.frameBytes, trackSamples: msg.trackSamples })
    })
    worker.postMessage({ files, encoder, kbps: mode === 'LP2' ? 132 : 66 })
  })
}

module.exports = { encodeAtrac3, encodeAtrac3Stream, encodeHiMdAtrac3plus, encodeHiSp }
