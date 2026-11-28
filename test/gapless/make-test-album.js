#!/usr/bin/env node
'use strict'

// Writes a short "album" for testing gapless SP transfers on a real deck.
//
//   node test/gapless/make-test-album.js <output-dir>
//
// One continuous, phase-continuous tone is split into four WAV files at
// boundaries that are deliberately NOT multiples of 512 samples. Played back
// from the disc, any gap or click at a track change is easy to hear.
// Left channel: a steady 1 kHz tone. Right channel: a slow 200→800 Hz sweep.

const fs = require('fs')
const path = require('path')
const { writePcmWav } = require('../../src/renderer/gapless')

const outDir = process.argv[2]
if (!outDir) {
  console.error('usage: node test/gapless/make-test-album.js <output-dir>')
  process.exit(1)
}

const RATE = 44100
const lengths = [RATE * 8 + 137, RATE * 6 + 389, RATE * 7 + 1, RATE * 5 + 255]
const total = lengths.reduce((a, b) => a + b, 0)

const pcm = Buffer.alloc(total * 4)
let sweepPhase = 0
for (let i = 0; i < total; i++) {
  const left = Math.sin(2 * Math.PI * 1000 * i / RATE)
  sweepPhase += 2 * Math.PI * (200 + 600 * i / total) / RATE
  const right = Math.sin(sweepPhase)
  pcm.writeInt16LE(Math.round(left * 0.4 * 32767), i * 4)
  pcm.writeInt16LE(Math.round(right * 0.4 * 32767), i * 4 + 2)
}

fs.mkdirSync(outDir, { recursive: true })
let offset = 0
lengths.forEach((n, i) => {
  const file = path.join(outDir, `0${i + 1} Gapless Test ${i + 1}.wav`)
  fs.writeFileSync(file, writePcmWav(pcm.subarray(offset * 4, (offset + n) * 4)))
  console.log(`${file}  (${n} samples, ${n % 512} past a 512-sample boundary)`)
  offset += n
})
