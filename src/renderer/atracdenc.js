'use strict'

const { ipcRenderer } = require('electron')

/**
 * Gapless LP: encode several 44.1kHz/16-bit stereo WAV files as one continuous
 * ATRAC3 stream (bundled encoder only). Returns { frames, frameBytes, trackSamples }.
 */
export async function encodeAtrac3Stream (files, mode) {
  const result = await ipcRenderer.invoke('atrac-encode-stream', { files, mode })
  return { ...result, frames: Buffer.from(result.frames) }
}

/** Encode stereo 44.1kHz/16-bit WAV to headerless ATRAC3 for NetMD/Hi-MD. */
export async function encodeAtrac3 (wavBuffer, mode, encoder = 'atrac-encoder') {
  const raw = await ipcRenderer.invoke('atrac-encode', { wav: wavBuffer, mode, encoder })
  return Buffer.from(raw)
}
