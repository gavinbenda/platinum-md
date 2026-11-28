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
