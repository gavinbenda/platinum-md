const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { encodeAtrac3 } = require('../../src/main/atrac-encoder')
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
  for (const encoder of ['atrac-encoder', 'atracdenc']) {
    await assert.rejects(encodeAtrac3(resources, Buffer.from('invalid WAV'), 'LP2', encoder))
  }
})

test('a worker exiting without a response rejects', async () => {
  fs.mkdirSync(path.join(temp, 'atrac-encoder'))
  fs.writeFileSync(path.join(temp, 'atrac-encoder/worker.js'), 'process.exit(0)')
  await assert.rejects(encodeAtrac3(temp, wav, 'LP2'), /exited without a result/)
})
