'use strict'

// Gapless SP transfers.
//
// NetMD sends SP audio as 16-bit stereo PCM in 2048-byte frames (512 samples,
// one 11.6 ms SP sound group). netmd-js zero-pads a track's final partial frame,
// so every track boundary normally gains up to 11.6 ms of silence.
//
// To avoid that, each track except the last is cut down to a whole number of
// frames, and the leftover samples are moved to the start of the next track.
// No audio is dropped or added; a track marker moves earlier by under 11.6 ms.
// Only the final track of a run is padded, at the very end, where it is harmless.
//
// This module is CommonJS so the Node test runner can require it directly.

const SP_FRAME_BYTES = 2048
const WAV_HEADER_BYTES = 44

function readPcmWav (buffer) {
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Gapless SP: input is not a RIFF/WAVE file')
  }
  let fmt = null
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buffer.readUInt16LE(body),
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        bitsPerSample: buffer.readUInt16LE(body + 14)
      }
    } else if (id === 'data') {
      if (!fmt || fmt.audioFormat !== 1 || fmt.channels !== 2 || fmt.sampleRate !== 44100 || fmt.bitsPerSample !== 16) {
        throw new Error('Gapless SP: expected 16-bit stereo 44.1kHz PCM WAV')
      }
      // ffmpeg writing to a pipe can leave a 0 or 0xFFFFFFFF size; clamp to the file
      const end = Math.min(buffer.length, body + size)
      const usable = (end - body) - ((end - body) % 4)
      return buffer.subarray(body, body + usable)
    }
    offset = body + size + (size % 2)
  }
  throw new Error('Gapless SP: WAV has no data chunk')
}

function writePcmWav (pcm) {
  const header = Buffer.alloc(WAV_HEADER_BYTES)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(2, 22) // stereo
  header.writeUInt32LE(44100, 24)
  header.writeUInt32LE(44100 * 4, 28)
  header.writeUInt16LE(4, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/**
 * Align one track of a gapless run to SP frame boundaries.
 *
 * @param {Buffer} wavBuffer  16-bit stereo 44.1kHz WAV for this track
 * @param {Buffer} carry      PCM left over from the previous track (empty for the first)
 * @param {boolean} isLast    last track of the run: keep everything, nothing carries on
 * @returns {{ wav: Buffer, carry: Buffer, carriedIn: number, carriedOut: number }}
 *          wav to upload, PCM for the next track, and the sample counts moved in/out
 */
function alignSpTrack (wavBuffer, carry = Buffer.alloc(0), isLast = false) {
  const pcm = Buffer.concat([carry, readPcmWav(wavBuffer)])
  let keep = pcm.length - (pcm.length % SP_FRAME_BYTES)
  // A track shorter than one frame would otherwise vanish entirely; send it padded.
  if (isLast || keep === 0) keep = pcm.length
  return {
    wav: writePcmWav(pcm.subarray(0, keep)),
    carry: Buffer.from(pcm.subarray(keep)),
    carriedIn: carry.length / 4,
    carriedOut: (pcm.length - keep) / 4
  }
}

// ---- Gapless LP2/LP4 --------------------------------------------------------
// The tracks of an album are encoded as one continuous ATRAC3 stream (the
// bundled encoder's streaming mode), then cut into per-track pieces at the
// frame nearest each track boundary. Played back to back, the pieces are
// exactly the continuous stream, so nothing is padded or restarted between
// tracks.
//
// trackSamples: samples per channel of each track, in order. totalFrames: how
// many frames the stream produced. The encoder's output lags its input by
// `delay` samples (1093 for at3tool-compatible framing), so input sample s
// sits at output sample s + delay. LP4 stores two frames per MiniDisc sound
// group, so each LP4 track gets an even number of frames where possible (an
// odd count would be padded with a frame of silence).
const ATRAC3_FRAME_SAMPLES = 1024
const ATRAC3_DELAY = 1093

function atrac3TrackFrames (trackSamples, totalFrames, { delay = ATRAC3_DELAY, evenFrames = false } = {}) {
  // Only the final track can end on a partial LP4 sound group.
  const step = evenFrames ? 2 : 1
  if (!trackSamples.length || !Number.isSafeInteger(totalFrames) ||
    totalFrames < (trackSamples.length - 1) * step + 1 ||
    trackSamples.some(n => !Number.isSafeInteger(n) || n < 1)) {
    throw new Error('Gapless LP: insufficient audio for non-empty tracks')
  }
  const bounds = [0]
  let start = 0
  for (let i = 1; i < trackSamples.length; i++) {
    start += trackSamples[i - 1]
    const exact = (start + delay) / ATRAC3_FRAME_SAMPLES
    const nearest = Math.round(exact / step) * step
    // Leave one group per remaining split and at least one final frame.
    const last = Math.floor((totalFrames - 1) / step) * step
    const latest = last - (trackSamples.length - i - 1) * step
    bounds.push(Math.min(Math.max(nearest, bounds[i - 1] + step), latest))
  }
  bounds.push(totalFrames)
  return bounds.slice(0, -1).map((first, i) => ({ first, count: Math.max(0, bounds[i + 1] - first) }))
}

function savedLpEncoder (value) {
  return ['atrac-encoder', 'kai-h', 'atracdenc'].includes(value) ? value : 'atrac-encoder'
}

function supportsGaplessLp (encoder) {
  return encoder === 'atrac-encoder' || encoder === 'kai-h'
}

module.exports = { savedLpEncoder, supportsGaplessLp, SP_FRAME_BYTES, alignSpTrack, readPcmWav, writePcmWav, atrac3TrackFrames, ATRAC3_FRAME_SAMPLES, ATRAC3_DELAY }
