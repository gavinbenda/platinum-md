const test = require('node:test')
const assert = require('node:assert')
const { createOrchestrator, STATUS } = require('../../src/renderer/device/orchestrator')

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const never = () => new Promise(() => {})

// A fake recorder: a disc of tracks, and switches for how it misbehaves
function fakeRecorder () {
  const rec = {
    plugged: true,
    mode: 'md',
    disc: { title: 'Mix', tracks: ['One', 'Two', 'Three'] },
    hang: false, // stop answering
    failReads: 0, // fail this many reads
    loading: 0, // refuse this many checks, as while a disc loads
    loadingReads: 0, // and this many full reads
    calls: [],
    abandoned: 0,
    disconnected: 0
  }
  const signature = () => rec.disc ? rec.disc.tracks.length + '|' + (rec.disc.locked ? 'locked|' : '') + rec.disc.title : 'none'
  rec.engine = {
    async readDisc () {
      rec.calls.push('read')
      if (rec.hang) return never()
      if (rec.loadingReads > 0) { rec.loadingReads--; return { busy: true } }
      if (rec.failReads > 0) { rec.failReads--; throw new Error('Bad reply') }
      if (!rec.disc) return { noDisc: true, deviceName: 'Sony MZ-RH1' }
      return {
        info: { title: rec.disc.title, device: 'Sony MZ-RH1', availableTime: '', recordedTime: '', writeProtected: !!rec.disc.locked },
        tracks: rec.disc.tracks.map((name, no) => ({ no, name })),
        groups: [],
        deviceName: 'Sony MZ-RH1',
        signature: signature()
      }
    },
    async discSignature () {
      rec.calls.push('check')
      if (rec.hang) return never()
      if (rec.loading > 0) { rec.loading--; return { busy: true } }
      return { present: !!rec.disc, signature: signature() }
    },
    async renameTrack (no, title) {
      rec.calls.push('rename')
      if (rec.hang) return never()
      rec.disc.tracks[no] = title
    },
    async deleteTrack (no) {
      rec.calls.push('delete')
      rec.disc.tracks.splice(no, 1)
      throw new Error('Lost the reply')
    },
    abandon () { rec.abandoned++ },
    disconnect () { rec.disconnected++ }
  }
  return rec
}

function make (rec, limits = {}) {
  const records = []
  const device = createOrchestrator({
    engine: () => rec.engine,
    mode: () => 'md',
    recorders: () => rec.plugged ? [{ mode: rec.mode, name: 'Sony MZ-RH1' }] : [],
    record: (type, details) => records.push({ type, ...details }),
    limits: { settle: 0, settleHiMd: 0, connectRetryGap: 5, read: 200, edit: 200, check: 200, control: 200, idleTransfer: 100, idleDownload: 100, discPoll: 0, ...limits }
  })
  return { device, records }
}

test('connects and reads the disc', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  assert.strictEqual(device.state.status, STATUS.READY)
  assert.deepStrictEqual(device.state.disc.tracks.map(t => t.name), ['One', 'Two', 'Three'])
})

test('nothing plugged in, or the other kind of recorder', async () => {
  const rec = fakeRecorder()
  rec.plugged = false
  const { device } = make(rec)
  await device.start()
  assert.strictEqual(device.state.status, STATUS.ABSENT)
  rec.plugged = true
  rec.mode = 'himd'
  await device.usbChanged()
  assert.strictEqual(device.state.status, STATUS.WRONG_MODE)
  assert.strictEqual(rec.calls.length, 0)
})

test('a just-plugged-in recorder gets a few attempts, then the reason is shown', async () => {
  const rec = fakeRecorder()
  rec.failReads = 1
  const { device } = make(rec)
  await device.start()
  assert.strictEqual(device.state.status, STATUS.READY)

  const rec2 = fakeRecorder()
  rec2.failReads = 9
  const { device: device2, records } = make(rec2)
  await device2.start()
  assert.strictEqual(device2.state.status, STATUS.ERROR)
  assert.strictEqual(device2.state.error, 'Bad reply')
  assert.strictEqual(rec2.calls.filter(c => c === 'read').length, 3)
  assert.ok(records.some(r => r.type === 'error'))
})

test('no disc in the recorder', async () => {
  const rec = fakeRecorder()
  rec.disc = null
  const { device } = make(rec)
  await device.start()
  assert.strictEqual(device.state.status, STATUS.NO_DISC)
  await assert.rejects(device.run('Renaming track 1', e => e.renameTrack(0, 'x')), /no disc/)
})

test('an edit re-reads the disc without clearing the listing first', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  const seen = []
  const watch = setInterval(() => seen.push([device.state.status, device.state.disc && device.state.disc.tracks.length]), 1)
  await device.run('Renaming track 2', e => e.renameTrack(1, 'Deux'))
  clearInterval(watch)
  assert.strictEqual(device.state.status, STATUS.READY)
  assert.strictEqual(device.state.disc.tracks[1].name, 'Deux')
  assert.ok(seen.every(([, count]) => count === 3), 'the listing never emptied')
})

test('a patch updates the listing without a re-read', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  rec.calls.length = 0
  await device.run('Renaming track 1', e => e.renameTrack(0, 'Uno'), {
    patch: disc => ({ ...disc, tracks: disc.tracks.map(t => t.no === 0 ? { ...t, name: 'Uno' } : t) })
  })
  assert.deepStrictEqual(rec.calls, ['check', 'rename'])
  assert.strictEqual(device.state.disc.tracks[0].name, 'Uno')
})

test('a failed edit is reported and the disc re-read, since it may have partly happened', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  await assert.rejects(device.run('Deleting track 1', e => e.deleteTrack(0)), /Lost the reply/)
  assert.strictEqual(device.state.status, STATUS.READY)
  assert.strictEqual(device.state.disc.tracks.length, 2)
})

test('an edit on a disc that was swapped is refused and the new disc shown', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  rec.disc = { title: 'Other', tracks: ['A'] }
  await assert.rejects(device.run('Deleting track 3', e => e.deleteTrack(2)), /disc in the recorder has changed/)
  assert.ok(!rec.calls.includes('delete'))
  assert.strictEqual(device.state.disc.info.title, 'Other')
})

test('a recorder that stops answering is abandoned and shown as not responding', async () => {
  const rec = fakeRecorder()
  const { device, records } = make(rec)
  await device.start()
  rec.hang = true
  await assert.rejects(device.run('Renaming track 1', e => e.renameTrack(0, 'x'), { guard: false }), /took too long/)
  assert.strictEqual(device.state.status, STATUS.UNRESPONSIVE)
  assert.strictEqual(rec.abandoned, 1)
  assert.strictEqual(device.state.disc, null, 'no longer claims to know the disc')
  assert.ok(records.some(r => r.type === 'error' && /Unplug/.test(r.message)))
  // Later operations are refused, not queued behind the stuck one
  await assert.rejects(device.run('Renaming track 2', e => e.renameTrack(1, 'y')), /isn't responding/)
  // Another USB device coming and going doesn't retry it
  await device.usbChanged()
  assert.strictEqual(device.state.status, STATUS.UNRESPONSIVE)
  // Unplugging and plugging back in does
  rec.plugged = false
  await device.usbChanged()
  assert.strictEqual(device.state.status, STATUS.ABSENT)
  rec.hang = false
  rec.plugged = true
  await device.usbChanged()
  assert.strictEqual(device.state.status, STATUS.READY)
})

test('a connection that hangs while reading is abandoned too', async () => {
  const rec = fakeRecorder()
  rec.hang = true
  const { device } = make(rec)
  await device.start()
  assert.strictEqual(device.state.status, STATUS.UNRESPONSIVE)
})

test('transfers time out on silence, not on length', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  // 300ms long, but with progress every 50ms: fine with a 100ms idle limit
  await device.run('Sending', async (e, tick) => {
    for (let i = 0; i < 6; i++) { await wait(50); tick() }
  }, { kind: 'transfer' })
  assert.strictEqual(device.state.status, STATUS.READY)
  // Goes quiet: abandoned
  await assert.rejects(device.run('Sending', async (e, tick) => { tick(); return never() }, { kind: 'transfer' }), /took too long/)
  assert.strictEqual(device.state.status, STATUS.UNRESPONSIVE)
})

test('operations run one at a time', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  const order = []
  await Promise.all([
    device.run('A', async () => { order.push('a1'); await wait(20); order.push('a2') }, { reread: false, guard: false }),
    device.run('B', async () => { order.push('b1'); order.push('b2') }, { reread: false, guard: false })
  ])
  assert.deepStrictEqual(order, ['a1', 'a2', 'b1', 'b2'])
})

test('unplugging clears the listing and releases the connection', async () => {
  const rec = fakeRecorder()
  const { device, records } = make(rec)
  await device.start()
  rec.plugged = false
  await device.usbChanged()
  await wait(5)
  assert.strictEqual(device.state.status, STATUS.ABSENT)
  assert.strictEqual(device.state.disc, null)
  assert.strictEqual(rec.disconnected, 1)
  assert.ok(records.some(r => r.type === 'disconnect'))
})

test('coming back to the window notices a swapped or removed disc', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  rec.calls.length = 0
  await device.checkDisc()
  assert.deepStrictEqual(rec.calls, ['check'], 'same disc: one quick check, no re-read')
  rec.disc = { title: 'New', tracks: ['X', 'Y'] }
  await device.checkDisc()
  assert.strictEqual(device.state.disc.info.title, 'New')
  rec.disc = null
  await device.checkDisc()
  assert.strictEqual(device.state.status, STATUS.NO_DISC)
})

test('while idle it notices a disc being swapped, with the window still in front', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec, { discPoll: 10 })
  await device.start()
  rec.disc = { title: 'New', tracks: ['X', 'Y'] }
  await wait(60)
  assert.strictEqual(device.state.disc.info.title, 'New')
  rec.disc = null
  await wait(60)
  assert.strictEqual(device.state.status, STATUS.NO_DISC)
  rec.disc = { title: 'Back', tracks: ['Z'] }
  await wait(60)
  assert.strictEqual(device.state.disc.info.title, 'Back')
  device.stop()
})

test('the disc check waits while anything else is running', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec, { discPoll: 10 })
  await device.start()
  rec.calls.length = 0
  await device.run('Slow', () => wait(80), { reread: false, guard: false })
  assert.deepStrictEqual(rec.calls, [], 'no checks during the operation')
  device.stop()
})

test('a disc that is still loading is waited for, not reported as an error', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec, { busyChecks: 4 })
  await device.start()
  rec.disc = { title: 'New', tracks: ['X'] }
  rec.loading = 2
  await device.checkDisc()
  assert.strictEqual(device.state.status, STATUS.READY)
  assert.strictEqual(device.state.activity, 'Waiting for the disc to load')
  await device.checkDisc()
  await device.checkDisc()
  assert.strictEqual(device.state.disc.info.title, 'New')
  assert.strictEqual(device.state.activity, '')
  // One that never finishes loading is reported in the end
  rec.loading = 10
  for (let i = 0; i < 4; i++) await device.checkDisc()
  assert.strictEqual(device.state.status, STATUS.ERROR)
  assert.match(device.state.error, /keeps refusing/)
})

test('a disc taken out and refused while reading is waited for too', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec, { busyChecks: 4 })
  await device.start()
  rec.disc = null
  rec.loadingReads = 1
  await device.checkDisc()
  assert.strictEqual(device.state.status, STATUS.READY, 'keeps the old state while the recorder is busy')
  assert.strictEqual(device.state.activity, 'Waiting for the disc to load')
  await device.checkDisc()
  assert.strictEqual(device.state.status, STATUS.NO_DISC)
  assert.strictEqual(device.state.activity, '')
})

test('closing waits for the current operation, then releases the recorder', async () => {
  const rec = fakeRecorder()
  const { device } = make(rec)
  await device.start()
  let finished = false
  const slow = device.run('Slow', () => wait(30).then(() => { finished = true }), { reread: false, guard: false })
  await wait(5) // under way
  await device.close()
  await slow
  assert.ok(finished, 'the operation finished first')
  assert.strictEqual(rec.disconnected, 1)
})

test('a locked disc refuses changes up front, and unlocking it is noticed', async () => {
  const rec = fakeRecorder()
  rec.disc.locked = true
  const { device } = make(rec)
  await device.start()
  rec.calls.length = 0
  await assert.rejects(device.run('Renaming track 1', e => e.renameTrack(0, 'x')), /locked/)
  assert.ok(!rec.calls.includes('rename'), 'nothing sent to the recorder')
  assert.strictEqual(device.state.status, STATUS.READY)
  // Playback still works
  await device.run('play', async () => {}, { kind: 'control', guard: false, reread: false })
  // Taken out, tab slid across, put back: same tracks and title, but unlocked
  rec.disc.locked = false
  await device.checkDisc()
  assert.strictEqual(device.state.disc.info.writeProtected, false)
  await device.run('Renaming track 1', e => e.renameTrack(0, 'x'))
  assert.strictEqual(rec.disc.tracks[0], 'x')
})
