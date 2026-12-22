const test = require('node:test')
const assert = require('node:assert')
const { planFit } = require('../../src/renderer/discspace')

const album = [{ seconds: 240 }, { seconds: 300 }, { seconds: 200 }]

test('everything fits', () => {
  const plan = planFit(album, 800, 'SP')
  assert.deepStrictEqual(plan.fit, [0, 1, 2])
  assert.deepStrictEqual(plan.overflow, [])
})

test('the tail that does not fit is reported in transfer order', () => {
  const plan = planFit(album, 600, 'SP')
  assert.deepStrictEqual(plan.fit, [0, 1])
  assert.deepStrictEqual(plan.overflow, [2])
  assert.ok(plan.needed > plan.available)
})

test('LP modes stretch the free time', () => {
  assert.deepStrictEqual(planFit(album, 400, 'LP2').overflow, [])
  assert.deepStrictEqual(planFit(album, 200, 'LP4').overflow, [])
  assert.deepStrictEqual(planFit(album, 150, 'LP4').overflow, [2])
})

const { storageMeter } = require('../../src/renderer/discspace')

test('Hi-MD uses exact filesystem bytes and adds the free label once', () => {
  const mb = 1024 * 1024
  assert.deepStrictEqual(storageMeter({ usedBytes: 82 * mb, freeBytes: 882 * mb, availableTime: '882 MB' }),
    { percent: 9, freeText: '882 MB free' })
  assert.deepStrictEqual(storageMeter({ usedBytes: 3, freeBytes: 0, availableTime: '0 MB' }),
    { percent: 100, freeText: '0 MB free' })
  assert.equal(storageMeter({ usedBytes: 0, freeBytes: 500 }).percent, 0)
  assert.equal(storageMeter({ usedBytes: null, freeBytes: null }).percent, null)
})

test('standard MD retains SP time units and unknown capacity stays blank', () => {
  assert.deepStrictEqual(storageMeter({ recordedTime: '00:20:00+000', availableTime: '01:00:00+000' }),
    { percent: 25, freeText: '1:00:00 free' })
  assert.deepStrictEqual(storageMeter({}), { percent: null, freeText: '' })
})

test('a track that is too long does not stop shorter ones fitting', () => {
  const plan = planFit([{ seconds: 900 }, { seconds: 200 }, { seconds: 300 }], 600, 'SP')
  assert.deepStrictEqual(plan.fit, [1, 2])
  assert.deepStrictEqual(plan.overflow, [0])
})
