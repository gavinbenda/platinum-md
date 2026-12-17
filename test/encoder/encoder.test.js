const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { encodeAtrac3, encodeAtrac3Stream, encodeHiMdAtrac3plus, encodeHiSp } = require('../../src/main/atrac-encoder')
const { createWavHeader, DiscFormat } = require('netmd-js')
const { write } = require('../../bench/lib/wav')

const resources = path.resolve(__dirname, '../../resources')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-encoder-test-'))
const wavPath = path.join(temp, 'stereo.wav')
const samples = Float64Array.from({ length: 44100 }, (_, i) => 0.4 * Math.sin(i * 2 * Math.PI * 440 / 44100))
write(wavPath, { sampleRate: 44100, data: [samples, samples] })
const wav = fs.readFileSync(wavPath)
test.after(() => fs.rmSync(temp, { recursive: true, force: true }))

for (const mode of ['LP2', 'LP4']) {
  test(`default ${mode} matches upstream and remains compatible with the NetMD WAV wrapper`, async () => {
    const { createAtrac3 } = await import(pathToFileURL(path.join(resources, 'atrac-encoder/atrac3.mjs')).href)
    const codec = await createAtrac3()
    const reference = Buffer.from(codec.encodeWav(wav, mode === 'LP2' ? 132 : 66))
    const raw = await encodeAtrac3(resources, wav, mode)
    assert.deepEqual(raw, reference.subarray(80))
    const header = Buffer.from(createWavHeader(mode === 'LP2' ? DiscFormat.lp2 : DiscFormat.lp4, raw.length))
    const decoded = Buffer.from(codec.decodeAt3(Buffer.concat([header, raw])))
    assert.equal(decoded.toString('ascii', 0, 4), 'RIFF')
    assert.ok(decoded.length >= wav.length)
    assert.ok(decoded.subarray(44).some(byte => byte !== 0))
  })

  test(`atracdenc still encodes ${mode}`, async () => {
    const raw = await encodeAtrac3(resources, wav, mode, 'atracdenc')
    assert.ok(raw.length > 0)
    assert.equal(raw.length % (mode === 'LP2' ? 384 : 192), 0)
  })
}

test('invalid input and unsupported settings reject instead of hanging', async () => {
  await assert.rejects(encodeAtrac3(resources, wav, 'SP'), /Unsupported ATRAC mode/)
  await assert.rejects(encodeAtrac3(resources, wav, 'LP2', 'unknown'), /Unknown ATRAC encoder/)
  await assert.rejects(encodeAtrac3Stream(resources, [wavPath], 'LP2', 'atracdenc'), /Unsupported gapless encoder/)
  for (const encoder of ['atrac-encoder', 'kai-h', 'atracdenc']) {
    await assert.rejects(encodeAtrac3(resources, Buffer.from('invalid WAV'), 'LP2', encoder))
  }
})

test('selecting Kai uses the original WASM for both individual and gapless tracks', async () => {
  // Use only Kai's release files and the workers to catch accidental fallback to Platinum-MD.
  const isolated = path.join(temp, 'kai-only')
  fs.cpSync(path.join(resources, 'atrac-encoder'), path.join(isolated, 'atrac-encoder'), { recursive: true })
  const { createAtrac3 } = await import(pathToFileURL(path.join(isolated, 'atrac-encoder/atrac3.mjs')).href)
  const kai = await createAtrac3()
  const pcm = wav.subarray(44)
  const { writePcmWav } = require('../../src/renderer/gapless')
  const files = [pcm.subarray(0, 1544), pcm.subarray(1544)].map((part, i) => {
    const file = path.join(temp, 'kai-part-' + i + '.wav')
    fs.writeFileSync(file, writePcmWav(part))
    return file
  })
  for (const [mode, bitrate] of [['LP2', 132], ['LP4', 66]]) {
    const expected = Buffer.from(kai.encodeWav(wav, bitrate)).subarray(80)
    assert.deepEqual(await encodeAtrac3(isolated, wav, mode, 'kai-h'), expected)
    const stream = await encodeAtrac3Stream(isolated, files, mode, 'kai-h')
    assert.deepEqual(stream.trackSamples, [386, pcm.length / 4 - 386])
    assert.deepEqual(stream.frames, expected)
  }
})

test('a worker exiting without a response rejects', async () => {
  fs.mkdirSync(path.join(temp, 'atrac-encoder'))
  fs.writeFileSync(path.join(temp, 'atrac-encoder/worker.js'), 'process.exit(0)')
  await assert.rejects(encodeAtrac3(temp, wav, 'LP2'), /exited without a result/)
})

test('Platinum-ATRAC alone matches both complete Sony Hi-MD stereo impulse files', async () => {
  const standalone = path.join(temp, 'standalone-himd')
  fs.mkdirSync(path.join(standalone, 'hisp-encoder'), { recursive: true })
  for (const name of ['worker.js', 'platinum-himd.wasm']) {
    fs.copyFileSync(path.join(resources, 'hisp-encoder', name), path.join(standalone, 'hisp-encoder', name))
  }
  const { createHash } = require('node:crypto')
  const pcm = Buffer.alloc(8192 * 4)
  for (const [i, value] of [[0, 28000], [32, -22000], [256, 14000]]) {
    pcm.writeInt16LE(value, i * 4)
    pcm.writeInt16LE(-value, i * 4 + 2)
  }
  const header = Buffer.from(wav.subarray(0, 44))
  header.writeUInt32LE(36 + pcm.length, 4)
  header.writeUInt32LE(pcm.length, 40)
  const at3 = await encodeHiSp(standalone, Buffer.concat([header, pcm]))
  assert.equal(createHash('sha256').update(at3).digest('hex'), '4377aa0775b4b60fed103825a4a6c6f491aeb6441ab7b6badb9db1c204bf0d31')
  const hiLp = await encodeHiMdAtrac3plus(standalone, Buffer.concat([header, pcm]), 'Hi-LP')
  assert.equal(createHash('sha256').update(hiLp).digest('hex'), '321247659868929804c1cbf788e5a0bbcd37158687838f94f776c1fb4f92e423')
  await assert.rejects(encodeHiMdAtrac3plus(resources, wav, 'LP4'), /Unsupported Hi-MD ATRAC3plus mode/)
  await assert.rejects(encodeHiSp(resources, Buffer.from('invalid WAV')), /Malformed or incomplete RIFF WAVE file/)
})

test('default and gapless LP workers match Sony at an unaligned track split', async () => {
  const { createHash } = require('node:crypto')
  const { writePcmWav, atrac3TrackFrames } = require('../../src/renderer/gapless')
  const samples = Buffer.alloc(7099 * 4)
  for (let i = 0; i < 7099; i++) {
    for (let c = 0; c < 2; c++) {
      const value = i % 997 === 0 ? 32760 : i % 113 === c ? -24576 : i * (31 + 24 * c) % 500 - 250
      samples.writeInt16LE(value, 4 * i + 2 * c)
    }
  }
  const files = [samples.subarray(0, 1544), samples.subarray(1544)].map((part, i) => {
    const file = path.join(temp, 'lp-part-' + i + '.wav')
    fs.writeFileSync(file, writePcmWav(part))
    return file
  })
  for (const [mode, sha256] of [
    ['LP2', '596e421072805c52dd7d03894c3f2c2adb8f1c221848641c213033adaa07f912'],
    ['LP4', 'd9f94b3684d092f8538bc5c6210c3d40175fdefbb64444551e390d947eadb7d6']
  ]) {
    const raw = await encodeAtrac3(resources, writePcmWav(samples), mode)
    const stream = await encodeAtrac3Stream(resources, files, mode)
    assert.deepEqual(stream.trackSamples, [386, 6713])
    assert.deepEqual(stream.frames, raw)
    assert.equal(createHash('sha256').update(raw).digest('hex'), sha256)
    const lp4 = mode === 'LP4'
    const width = lp4 ? 192 : 384
    assert.equal(stream.frameBytes, width)
    const pieces = atrac3TrackFrames(stream.trackSamples, raw.length / width, { evenFrames: lp4 })
    const recovered = pieces.map(({ first, count }, i) => {
      assert.ok(count > 0)
      if (lp4 && i < pieces.length - 1) assert.equal(count % 2, 0)
      const part = stream.frames.subarray(first * width, (first + count) * width)
      const header = Buffer.from(createWavHeader(lp4 ? DiscFormat.lp4 : DiscFormat.lp2, part.length))
      const wrapped = Buffer.concat([header, part])
      assert.equal(wrapped.readUInt16LE(32), width)
      assert.equal(wrapped.toString('ascii', 52, 56), 'data')
      assert.equal(wrapped.readUInt32LE(56), part.length)
      return wrapped.subarray(60)
    })
    assert.deepEqual(Buffer.concat(recovered), raw)
  }
})

test('Platinum-ATRAC defaults run without the Hi-MD or alternative encoder binaries', async () => {
  const isolated = path.join(temp, 'platinum-only')
  const dir = path.join(isolated, 'atrac-encoder')
  fs.mkdirSync(dir, { recursive: true })
  for (const name of ['worker.js', 'stream-worker.js', 'platinum-atrac.js', 'platinum-atrac.wasm']) {
    fs.copyFileSync(path.join(resources, 'atrac-encoder', name), path.join(dir, name))
  }
  const module = new WebAssembly.Module(fs.readFileSync(path.join(dir, 'platinum-atrac.wasm')))
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  const { writePcmWav } = require('../../src/renderer/gapless')
  const parts = [wav.subarray(44, 44 + 972), wav.subarray(44 + 972), wav.subarray(44)]
  const files = parts.map((part, i) => {
    const file = path.join(temp, 'platinum-' + i + '.wav')
    fs.writeFileSync(file, writePcmWav(part))
    return file
  })
  for (const mode of ['LP2', 'LP4']) {
    const raw = await encodeAtrac3(isolated, writePcmWav(Buffer.concat(parts)), mode)
    const stream = await encodeAtrac3Stream(isolated, files, mode)
    assert.deepEqual(stream.frames, raw)
    assert.deepEqual(stream.trackSamples, [243, 43857, 44100])
  }
})
