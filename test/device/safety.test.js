const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { saveDownload, writeDump, recoveryInterface } = require('../../src/renderer/downloads')
const { beginBatch, finishForClose } = require('../../src/renderer/device/batch')
const { checkHiMdSpace } = require('../../src/renderer/discspace')

async function folder (t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pmd-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

test('concurrent downloads use distinct names and treat brackets literally', async t => {
  const dir = await folder(t)
  const neighbor = path.join(dir, '001-Song 1.wav')
  await fs.writeFile(neighbor, 'keep')
  const save = text => saveDownload(dir, '001-Song [1]', 'RAW', async stage => {
    const file = path.join(stage, 'raw.wav')
    await writeDump(file, [{ data: Buffer.from(text), total: 1 }], 16384)
    return file
  })
  const outputs = await Promise.all([save('first'), save('second')])
  assert.deepEqual(await Promise.all(outputs.map(file => fs.readFile(file, 'utf8'))), ['first', 'second'])
  assert.equal(await fs.readFile(neighbor, 'utf8'), 'keep')
  assert.equal((await fs.readdir(dir)).length, 3)
})

test('interrupted dumps and stream open errors reject without publishing partial files', async t => {
  const dir = await folder(t)
  async function * interrupted () {
    yield { data: Buffer.alloc(256), total: 2 }
    throw new Error('Disconnected')
  }
  await assert.rejects(saveDownload(dir, 'Song', 'RAW', stage =>
    writeDump(path.join(stage, 'raw.wav'), interrupted(), 16384)), /Disconnected/)
  await assert.rejects(writeDump(path.join(dir, 'missing', 'file'), [], 16384), { code: 'ENOENT' })
  assert.deepEqual(await fs.readdir(dir), [])
})

test('Hi-MD space includes frame padding and metadata even at zero free bytes', () => {
  const fits = free => checkHiMdSpace(1488 * 11, free, 1488, 16384, 16320)
  for (const free of [null, 0, 3 * 16384 - 1]) assert.throws(() => fits(free), /space/)
  fits(3 * 16384)
})

test('closing can be cancelled or wait for the current track and cleanup', async () => {
  const batch = beginBatch()
  assert.equal(await finishForClose(async () => false), false)
  assert.equal(batch.stopped, false)
  let closed = false
  const closing = finishForClose(async () => true).then(ok => { closed = ok })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(batch.stopped, true)
  assert.equal(closed, false)
  batch.finish()
  await closing
  assert.equal(closed, true)
  assert.equal(beginBatch(), null)
})

test('service recovery rejects negative seek times before NetMD encodes them', () => {
  const calls = []
  const iface = { gotoTime: (...args) => calls.push(args) }
  const guarded = recoveryInterface(iface)
  assert.throws(() => guarded.gotoTime(0, -1, 59, 58), /Invalid service-mode seek/)
  assert.throws(() => guarded.gotoTime(0, 0, 0, NaN), /Invalid service-mode seek/)
  guarded.gotoTime(2, 0, 0, 0)
  assert.deepEqual(calls, [[2, 0, 0, 0]])
  assert.notEqual(guarded.gotoTime, iface.gotoTime)
})
