'use strict'

// Generates a small synthetic test corpus (44.1kHz/16-bit stereo) that stresses
// the specific things an ATRAC3 encoder has to get right. Drop your own real
// music WAVs into bench/corpus/ alongside these for representative results.

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const FFMPEG = require('../src/renderer/ffmpeg-path').ffmpegPath()
const CORPUS = path.join(__dirname, 'corpus')

// Each entry is an ffmpeg lavfi filtergraph rendered to a stereo WAV.
const SIGNALS = {
  // Log sweep: exercises bit allocation across the whole band.
  sweep: 'aevalsrc=0.5*sin(2*PI*(20*exp(t*log(1000))*t)):d=6:s=44100:c=stereo',
  // Stacked pure tones: tonal content, stresses tonal/scale-factor coding.
  tones: 'aevalsrc=0.25*(sin(2*PI*440*t)+sin(2*PI*1320*t)+sin(2*PI*6600*t)):d=6:s=44100:c=stereo',
  // Band-limited noise: stresses noise allocation / spectral flatness handling.
  noise: 'anoisesrc=d=6:c=pink:r=44100:a=0.5,aformat=channel_layouts=stereo',
  // Click train: stresses transient detection / pre-echo (window switching).
  transients: 'aevalsrc=lt(mod(t\\,0.25)\\,0.001)*0.9:d=6:s=44100:c=stereo',
  // Tones + noise + clicks together: closest synthetic to real material.
  mixed: 'aevalsrc=0.2*sin(2*PI*523*t)+0.15*sin(2*PI*2093*t)+0.1*(random(0)-0.5)+lt(mod(t\\,0.5)\\,0.001)*0.7:d=6:s=44100:c=stereo'
}

function main () {
  fs.mkdirSync(CORPUS, { recursive: true })
  for (const [name, graph] of Object.entries(SIGNALS)) {
    const out = path.join(CORPUS, `${name}.wav`)
    execFileSync(FFMPEG, [
      '-y', '-f', 'lavfi', '-i', graph,
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', out
    ], { stdio: 'ignore' })
    console.log('generated', path.relative(process.cwd(), out))
  }
  console.log(`\n${Object.keys(SIGNALS).length} synthetic files in ${path.relative(process.cwd(), CORPUS)}/`)
  console.log('Add your own *.wav (44.1kHz) there for music-representative scores.')
}

main()
