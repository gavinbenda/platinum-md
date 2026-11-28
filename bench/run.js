'use strict'

// Encoder quality benchmark.
//
//   node bench/run.js [--wasm <atracdenc.js>] [--bitrates 128,64]
//                     [--label <name>] [--reference <dir>]
//
// For every corpus WAV and every bitrate it encodes with the WASM atracdenc,
// decodes with ffmpeg, and scores the decoded audio against the original
// (segmental SNR, log-spectral distance, overall SNR). Results print as a table
// and are written to bench/results/<label>.json so encoder versions can be
// compared over time. --reference <dir> additionally scores pre-encoded files
// (e.g. at3tool output: <corpusname>.<bitrate>.oma) through the same pipeline.

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const wav = require('./lib/wav')
const { compare } = require('./lib/metrics')
const { encodeAtrac3, DEFAULT_WASM } = require('./encode')

const FFMPEG = require('../src/renderer/ffmpeg-path').ffmpegPath()
const CORPUS = path.join(__dirname, 'corpus')
const RESULTS = path.join(__dirname, 'results')

function parseArgs (argv) {
  const args = { wasm: DEFAULT_WASM, bitrates: [128, 64], label: 'atracdenc', reference: null }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--wasm') args.wasm = argv[++i]
    else if (a === '--bitrates') args.bitrates = argv[++i].split(',').map(Number)
    else if (a === '--label') args.label = argv[++i]
    else if (a === '--reference') args.reference = argv[++i]
  }
  return args
}

function decodeToWav (srcPath, outWav) {
  execFileSync(FFMPEG, ['-y', '-i', srcPath, '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', outWav], { stdio: 'ignore' })
}

function scoreEncoded (encodedPath, original, tmp) {
  const decWav = path.join(tmp, 'dec.wav')
  decodeToWav(encodedPath, decWav)
  const dec = wav.read(decWav)
  return compare(original.data, dec.data, original.sampleRate)
}

async function main () {
  const args = parseArgs(process.argv)
  if (!fs.existsSync(CORPUS) || fs.readdirSync(CORPUS).filter(f => f.endsWith('.wav')).length === 0) {
    console.error('No corpus found. Run: node bench/gen-corpus.js')
    process.exit(1)
  }
  fs.mkdirSync(RESULTS, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atrac-bench-'))
  const files = fs.readdirSync(CORPUS).filter(f => f.endsWith('.wav')).sort()

  console.log(`encoder: ${path.relative(process.cwd(), args.wasm)}   label: ${args.label}`)
  console.log(`corpus:  ${files.length} files   bitrates: ${args.bitrates.join(', ')} kbps\n`)
  console.log('file'.padEnd(14) + 'kbps'.padEnd(6) + 'segSNR'.padStart(8) + 'LSD'.padStart(8) + 'SNR'.padStart(8) + 'delay'.padStart(8))
  console.log('-'.repeat(52))

  const rows = []
  for (const file of files) {
    const original = wav.read(path.join(CORPUS, file))
    const name = path.basename(file, '.wav')
    for (const br of args.bitrates) {
      const oma = path.join(tmp, `${name}.${br}.oma`)
      await encodeAtrac3(path.join(CORPUS, file), oma, br, args.wasm)
      const m = scoreEncoded(oma, original, tmp)
      rows.push({ file: name, bitrate: br, ...m })
      console.log(
        name.padEnd(14) + String(br).padEnd(6) +
        m.segSnr.toFixed(2).padStart(8) + m.lsd.toFixed(2).padStart(8) +
        m.snr.toFixed(2).padStart(8) + String(m.delaySamples).padStart(8))

      if (args.reference) {
        const ref = path.join(args.reference, `${name}.${br}.oma`)
        if (fs.existsSync(ref)) {
          const rm = scoreEncoded(ref, original, tmp)
          rows.push({ file: name, bitrate: br, reference: true, ...rm })
          console.log(
            (' └ ref').padEnd(14) + String(br).padEnd(6) +
            rm.segSnr.toFixed(2).padStart(8) + rm.lsd.toFixed(2).padStart(8) +
            rm.snr.toFixed(2).padStart(8) + String(rm.delaySamples).padStart(8))
        }
      }
    }
  }

  console.log('-'.repeat(52))
  for (const br of args.bitrates) {
    const own = rows.filter(r => r.bitrate === br && !r.reference)
    const mean = (k) => own.reduce((s, r) => s + r[k], 0) / own.length
    console.log(
      'MEAN'.padEnd(14) + String(br).padEnd(6) +
      mean('segSnr').toFixed(2).padStart(8) + mean('lsd').toFixed(2).padStart(8) +
      mean('snr').toFixed(2).padStart(8))
  }
  console.log('\nsegSNR/SNR: higher is better.  LSD: lower is better.')

  const outJson = path.join(RESULTS, `${args.label}.json`)
  fs.writeFileSync(outJson, JSON.stringify({ label: args.label, wasm: args.wasm, when: new Date().toISOString(), rows }, null, 2))
  console.log(`\nsaved ${path.relative(process.cwd(), outJson)}`)
  fs.rmSync(tmp, { recursive: true, force: true })
}

main().catch(e => { console.error(e); process.exit(1) })
