'use strict'

const path = require('path')
const { Worker } = require('worker_threads')

// Electron renderers cannot create Node workers. Both encoders run here,
// outside the webpack bundle, using the same raw ATRAC3 output contract.
function encodeAtrac3 (resourcesPath, wavBuffer, mode, encoder = 'atrac-encoder') {
  return new Promise((resolve, reject) => {
    if (!['LP2', 'LP4'].includes(mode)) throw new Error('Unsupported ATRAC mode: ' + mode)
    const workers = {
      'atrac-encoder': ['atrac-encoder', 'worker.js'],
      atracdenc: ['atracdenc-wasm', 'atracdenc-worker.js']
    }
    if (!Object.prototype.hasOwnProperty.call(workers, encoder)) throw new Error('Unknown ATRAC encoder: ' + encoder)
    const wav = Uint8Array.from(wavBuffer).buffer
    const worker = new Worker(path.join(resourcesPath, ...workers[encoder]))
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
      const raw = Buffer.from(msg.data)
      const frameSize = mode === 'LP2' ? 384 : 192
      if (!raw.length || raw.length % frameSize) return finish(new Error('ATRAC encoder returned invalid frames'))
      finish(null, raw)
    })
    const bitrate = encoder === 'atracdenc' ? (mode === 'LP2' ? 128 : 64) : (mode === 'LP2' ? 132 : 66)
    worker.postMessage({ wav, bitrate }, [wav])
  })
}

// Gapless LP2/LP4: encode several WAV files as one continuous stream with the
// bundled encoder's streaming API (resources/atrac-encoder/stream-worker.js).
// Returns { frames, frameBytes, trackSamples }; the renderer splits the frames.
function encodeAtrac3Stream (resourcesPath, files, mode) {
  return new Promise((resolve, reject) => {
    if (!['LP2', 'LP4'].includes(mode)) throw new Error('Unsupported ATRAC mode: ' + mode)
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
    worker.postMessage({ files, kbps: mode === 'LP2' ? 132 : 66 })
  })
}

module.exports = { encodeAtrac3, encodeAtrac3Stream }
