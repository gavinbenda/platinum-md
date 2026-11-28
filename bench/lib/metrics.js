'use strict'

// Quality metrics comparing a decoded signal to the original PCM. Because the
// codec introduces delay and a slight gain change, we align (by cross-
// correlation) and least-squares gain-match before measuring.

const { fft, hann } = require('./dsp')

function downmix (channels, length) {
  const m = new Float64Array(length)
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c]
    for (let i = 0; i < length; i++) m[i] += ch[i]
  }
  const inv = 1 / channels.length
  for (let i = 0; i < length; i++) m[i] *= inv
  return m
}

// Find delay D >= 0 such that decoded[n+D] best lines up with orig[n].
function estimateDelay (orig, dec, maxDelay) {
  const win = Math.min(1 << 14, orig.length - 1)
  const base = Math.min(orig.length >> 2, Math.max(0, ((orig.length - win) >> 1)))
  let bestD = 0
  let bestScore = -Infinity
  for (let d = 0; d <= maxDelay; d++) {
    if (base + win + d > dec.length) break
    let dot = 0
    let e = 0
    for (let i = 0; i < win; i++) {
      const a = orig[base + i]
      const b = dec[base + i + d]
      dot += a * b
      e += b * b
    }
    // Normalised correlation favours the true alignment over louder lags.
    const score = e > 1e-12 ? (dot * dot) / e : -Infinity
    if (score > bestScore) {
      bestScore = score
      bestD = d
    }
  }
  return bestD
}

function gainMatch (orig, dec) {
  let num = 0
  let den = 0
  for (let i = 0; i < orig.length; i++) {
    num += orig[i] * dec[i]
    den += dec[i] * dec[i]
  }
  return den > 1e-12 ? num / den : 1
}

function overallSnr (orig, dec) {
  let sig = 0
  let noise = 0
  for (let i = 0; i < orig.length; i++) {
    sig += orig[i] * orig[i]
    const e = orig[i] - dec[i]
    noise += e * e
  }
  if (noise < 1e-12) return Infinity
  return 10 * Math.log10(sig / noise)
}

// Segmental SNR: per-frame SNR clamped to [-10, 35] dB and averaged over
// non-silent frames. Correlates with perceived quality far better than global SNR.
function segmentalSnr (orig, dec, frame = 1024) {
  let sum = 0
  let count = 0
  const silence = 1e-6
  for (let f = 0; f + frame <= orig.length; f += frame) {
    let sig = 0
    let noise = 0
    for (let i = 0; i < frame; i++) {
      const o = orig[f + i]
      sig += o * o
      const e = o - dec[f + i]
      noise += e * e
    }
    if (sig / frame < silence) continue
    let snr = 10 * Math.log10(sig / Math.max(noise, 1e-12))
    if (snr > 35) snr = 35
    else if (snr < -10) snr = -10
    sum += snr
    count++
  }
  return count ? sum / count : 0
}

// Log-spectral distance (dB), Hann-windowed, 50% overlap, averaged over
// non-silent frames. Lower is better.
function logSpectralDistance (orig, dec, n = 1024) {
  const w = hann(n)
  const half = n / 2
  const reO = new Float64Array(n)
  const imO = new Float64Array(n)
  const reD = new Float64Array(n)
  const imD = new Float64Array(n)
  let sum = 0
  let count = 0
  const hop = n / 2
  for (let f = 0; f + n <= orig.length; f += hop) {
    let energy = 0
    for (let i = 0; i < n; i++) {
      const o = orig[f + i] * w[i]
      const d = dec[f + i] * w[i]
      reO[i] = o; imO[i] = 0
      reD[i] = d; imD[i] = 0
      energy += orig[f + i] * orig[f + i]
    }
    if (energy / n < 1e-6) continue
    fft(reO, imO)
    fft(reD, imD)
    let acc = 0
    for (let k = 1; k <= half; k++) {
      const po = reO[k] * reO[k] + imO[k] * imO[k]
      const pd = reD[k] * reD[k] + imD[k] * imD[k]
      const dbO = 10 * Math.log10(po + 1e-12)
      const dbD = 10 * Math.log10(pd + 1e-12)
      const diff = dbO - dbD
      acc += diff * diff
    }
    sum += Math.sqrt(acc / half)
    count++
  }
  return count ? sum / count : 0
}

// Compare two decoded WAV signals (channel arrays) against the original.
function compare (orig, dec, sampleRate) {
  const channels = Math.min(orig.length, dec.length)
  const maxDelay = Math.min(1 << 13, dec[0].length - 1)
  const mOrig = downmix(orig.slice(0, channels), Math.min(orig[0].length, dec[0].length))
  const mDec = downmix(dec.slice(0, channels), dec[0].length)
  const delay = estimateDelay(mOrig, mDec, maxDelay)

  const results = []
  for (let c = 0; c < channels; c++) {
    const len = Math.min(orig[c].length, dec[c].length - delay)
    const o = orig[c].subarray(0, len)
    const dRaw = dec[c].subarray(delay, delay + len)
    const g = gainMatch(o, dRaw)
    const d = new Float64Array(len)
    for (let i = 0; i < len; i++) d[i] = dRaw[i] * g
    results.push({
      snr: overallSnr(o, d),
      segSnr: segmentalSnr(o, d),
      lsd: logSpectralDistance(o, d)
    })
  }

  const avg = (k) => results.reduce((s, r) => s + r[k], 0) / results.length
  return {
    delaySamples: delay,
    snr: avg('snr'),
    segSnr: avg('segSnr'),
    lsd: avg('lsd')
  }
}

module.exports = { compare }
