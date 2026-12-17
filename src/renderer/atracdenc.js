'use strict'

const { ipcRenderer } = require('electron')

/**
 * Gapless LP: encode several 44.1kHz/16-bit stereo WAV files as one continuous
 * ATRAC3 stream using the selected LP encoder. Returns { frames, frameBytes, trackSamples }.
 */
export async function encodeAtrac3Stream (files, mode, encoder) {
  const result = await ipcRenderer.invoke('atrac-encode-stream', { files, mode, encoder })
  return { ...result, frames: Buffer.from(result.frames) }
}

export async function encodeHiMdAtrac3plus (wavBuffer, mode) {
  return Buffer.from(await ipcRenderer.invoke('himd-atrac3plus-encode', { wav: wavBuffer, mode }))
}

/** Encode a complete 256 kbps ATRAC3plus RIFF file for Hi-MD. */
export async function encodeHiSp (wavBuffer) {
  return Buffer.from(await ipcRenderer.invoke('hi-sp-encode', wavBuffer))
}

/** Encode stereo 44.1kHz/16-bit WAV to headerless ATRAC3 for NetMD/Hi-MD. */
export async function encodeAtrac3 (wavBuffer, mode, encoder = 'atrac-encoder') {
  const raw = await ipcRenderer.invoke('atrac-encode', { wav: wavBuffer, mode, encoder })
  return Buffer.from(raw)
}
