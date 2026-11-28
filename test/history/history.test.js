const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createHistory, groupSessions, describe, sessionText } = require('../../src/renderer/history')

function tempHistory () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-history-'))
  return createHistory(path.join(dir, 'nested', 'history.jsonl'))
}

test('records, reads back and notifies', () => {
  const history = tempHistory()
  const seen = []
  history.subscribe(entry => seen.push(entry && entry.type))
  history.record('connect', { device: 'Sony MZ-RH1', disc: 'Mix', tracks: 3 })
  history.record('transfer', { title: 'One', mode: 'SP', ok: true, seconds: 12.4 })
  const entries = history.read()
  assert.deepStrictEqual(entries.map(e => e.type), ['connect', 'transfer'])
  assert.ok(entries[0].t)
  assert.deepStrictEqual(seen, ['connect', 'transfer'])
  history.clear()
  assert.deepStrictEqual(history.read(), [])
})

test('skips a half-written line', () => {
  const history = tempHistory()
  history.record('connect', { device: 'A', disc: '', tracks: 0 })
  fs.appendFileSync(history.filePath, '{"t":"2026-01-01","type":"tra')
  assert.strictEqual(history.read().length, 1)
})

test('stamps entries with the device and disc in use', () => {
  const history = tempHistory()
  history.setContext({ device: 'Sony MZ-RH1', disc: 'Mix' })
  history.record('transfer', { title: 'One', mode: 'SP', ok: true })
  const [entry] = history.read()
  assert.strictEqual(entry.device, 'Sony MZ-RH1')
  assert.strictEqual(entry.disc, 'Mix')
})

test('groups by device and disc, splits after a long gap, hides connect/disconnect', () => {
  const at = minutes => new Date(Date.UTC(2026, 0, 1, 10, minutes)).toISOString()
  const entries = [
    { t: at(0), type: 'connect', device: 'RH1', disc: 'Mix', tracks: 2 },
    { t: at(1), type: 'transfer', device: 'RH1', disc: 'Mix', title: 'One', mode: 'SP', ok: true },
    { t: at(2), type: 'transfer', device: 'RH1', disc: 'Mix', title: 'Two', mode: 'SP', ok: false, error: 'USB stall' },
    { t: at(3), type: 'disconnect', device: 'RH1' },
    { t: at(5), type: 'rename', device: 'NH1', disc: 'Other', track: 1, title: 'X', ok: true },
    { t: at(50), type: 'rename', device: 'NH1', disc: 'Other', track: 2, title: 'Y', ok: true }
  ]
  const sessions = groupSessions(entries)
  assert.deepStrictEqual(sessions.map(s => [s.device, s.entries.length]), [['NH1', 1], ['NH1', 1], ['RH1', 2]])
  assert.strictEqual(sessions[2].errors, 1)
  assert.ok(sessions.every(s => s.entries.every(e => e.type !== 'connect' && e.type !== 'disconnect')))
  assert.match(sessionText(sessions[2]), /^RH1 · Mix · /)
})

test('describes entries in plain words', () => {
  assert.strictEqual(describe({ type: 'transfer', title: 'One', mode: 'LP2', ok: true, seconds: 31.6 }), 'Sent "One" as LP2 in 32s')
  assert.strictEqual(describe({ type: 'transfer', title: 'One', mode: 'SP', ok: false, error: 'USB stall' }), 'Could not send "One" as SP: USB stall')
  assert.strictEqual(describe({ type: 'delete', count: 1, tracks: '4' }), 'Deleted track 4')
})
