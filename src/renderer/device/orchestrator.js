// The one owner of "the recorder". Nothing else talks to a device engine or
// decides when to read the disc. Tested in test/device/orchestrator.test.js
// against a fake recorder.
//
// It keeps one explicit state, which the UI only displays:
//
//   absent        no recorder for the current mode is on USB
//   wrong-mode    a recorder is on USB, but for the other mode (MD vs Hi-MD)
//   connecting    opening the connection and reading the disc
//   ready         the disc listing is current
//   no-disc       the recorder answers, but has no disc in it
//   working       an edit, download or playback command is running
//   transferring  a track is being sent
//   unresponsive  an operation ran past its time limit; the recorder has to be
//                 unplugged (or switched off and on) before it's used again
//   error         reading the disc failed, with the reason
//
// Operations run one at a time, each with a time limit (or, for transfers and
// downloads, a limit on how long it can go without progress). When a limit
// passes, the operation is abandoned: its connection is dropped, the state
// says so, and nothing is retried behind the user's back.

const STATUS = {
  ABSENT: 'absent',
  WRONG_MODE: 'wrong-mode',
  CONNECTING: 'connecting',
  READY: 'ready',
  NO_DISC: 'no-disc',
  WORKING: 'working',
  TRANSFERRING: 'transferring',
  UNRESPONSIVE: 'unresponsive',
  ERROR: 'error'
}

const DEFAULT_LIMITS = {
  read: 90000, // a full disc read, including fixing broken group ranges
  edit: 60000, // rename, move, delete, groups, erase
  check: 10000, // the quick "is it still the same disc?" query
  control: 15000, // play, pause, stop, skip
  idleTransfer: 90000, // a transfer with no progress for this long
  idleDownload: 60000, // the same for a download
  settle: 1500, // after plug-in, before talking to an MD recorder
  settleHiMd: 4000, // Hi-MD recorders take longer to appear
  connectAttempts: 3, // a just-plugged-in recorder can refuse the first read
  connectRetryGap: 2000,
  busyChecks: 10, // a recorder still loading a disc refuses checks; after this many in a row, say so
  discPoll: 3000 // while idle, look for the disc being swapped, taken out or put in
  // (ejecting doesn't disconnect the recorder from USB)
}

class TimeLimitError extends Error {
  constructor (label) {
    super(`${label} took too long. The recorder isn't responding.`)
    this.name = 'TimeLimitError'
  }
}

const WAITING = 'Waiting for the disc to load'
// The disc's record-protect tab is set: the recorder refuses any change
class LockedError extends Error {
  constructor () {
    super('This disc is locked, so it can\'t be changed. Take it out, slide its record-protect tab across, and put it back in.')
    this.name = 'LockedError'
  }
}

// The recorder refused to answer, as it does while a disc is loading
class BusyError extends Error {
  constructor () {
    super('The recorder keeps refusing commands. Is the disc loading properly?')
    this.name = 'BusyError'
  }
}

const message = error => (error && error.message) || String(error)

// deps:
//   engine()      the engine for the current settings
//   mode()        'md' or 'himd'
//   recorders()   recorders on USB now: [{ mode, name }]
//   observe(obj)  makes the state object reactive (Vue.observable); optional
//   record(type, details)  writes to History; optional
//   limits        overrides for DEFAULT_LIMITS
function createOrchestrator (deps) {
  const limits = { ...DEFAULT_LIMITS, ...(deps.limits || {}) }
  const record = deps.record || (() => {})
  const observe = deps.observe || (value => value)
  const state = observe({
    status: STATUS.ABSENT,
    recorder: null, // { mode, name }
    disc: null, // { info, tracks, groups }
    error: null, // what went wrong, for error / unresponsive
    activity: '', // what's running now, e.g. "Renaming track 3"
    attempt: 0 // connection attempt, while connecting
  })

  let queue = Promise.resolve()
  let signature = null // the disc the listing was read from
  let generation = 0 // bumps on unplug/reconfigure; stale work stops updating state
  let discTimer = null
  let busyChecks = 0 // checks the recorder has refused in a row
  let pending = 0 // operations queued or running
  let stopped = false

  const set = changes => Object.assign(state, changes)
  const isOnline = () => [STATUS.READY, STATUS.NO_DISC].includes(state.status)

  function enqueue (fn) {
    pending++
    const run = queue.then(fn)
    queue = run.then(() => {}, () => {}).then(() => { pending-- })
    return run
  }

  // Run work(tick) with a time limit. `idle` makes it a limit on time without
  // progress: work calls tick() whenever it makes progress.
  function limited (label, ms, work, idle = false) {
    return new Promise((resolve, reject) => {
      let timer = null
      let done = false
      const expire = () => {
        if (done) return
        done = true
        reject(new TimeLimitError(label))
      }
      const arm = () => {
        clearTimeout(timer)
        timer = setTimeout(expire, ms)
      }
      arm()
      const tick = () => { if (idle && !done) arm() }
      Promise.resolve()
        .then(() => work(tick))
        .then(value => { if (!done) { done = true; clearTimeout(timer); resolve(value) } },
          error => { if (!done) { done = true; clearTimeout(timer); reject(error) } })
    })
  }

  // An operation ran out of time. Drop the connection without waiting for it
  // (it may never finish), and say so. Only unplugging clears this.
  function abandon (label, error) {
    generation++
    stopDiscPoll()
    const engine = deps.engine()
    try {
      if (engine.abandon) engine.abandon()
    } catch (e) {
      // Nothing more to do; the state below is what matters
    }
    // What's on the disc is unknown now, so don't keep showing it
    set({ status: STATUS.UNRESPONSIVE, error: message(error), activity: '', disc: null })
    record('error', { action: label, message: message(error) + ' Unplug it and plug it back in.' })
  }

  function present () {
    const all = deps.recorders() || []
    return {
      match: all.find(recorder => recorder.mode === deps.mode()) || null,
      other: all.find(recorder => recorder.mode !== deps.mode()) || null
    }
  }

  // Read the disc into the state. Must run inside the queue.
  async function readDisc (label = 'Reading the disc') {
    const gen = generation
    const engine = deps.engine()
    const result = await limited(label, limits.read, () => engine.readDisc())
    if (gen !== generation) return
    if (result.busy) throw new BusyError()
    if (result.repairedGroups) record('groups', { summary: 'Fixed groups that pointed past the end of the disc', ok: true })
    signature = result.signature || null
    if (result.noDisc) {
      set({ status: STATUS.NO_DISC, disc: null, error: null, activity: '', recorder: { ...state.recorder, name: result.deviceName || (state.recorder && state.recorder.name) } })
      startDiscPoll()
      return
    }
    startDiscPoll()
    set({
      status: STATUS.READY,
      error: null,
      activity: '',
      disc: { info: result.info, tracks: result.tracks, groups: result.groups || [] },
      recorder: { ...(state.recorder || {}), name: result.deviceName || (state.recorder && state.recorder.name) || result.info.device }
    })
  }

  // Open the recorder and read its disc. A recorder that's just been plugged
  // in can turn the first attempt down, so it gets a few, quietly; only when
  // they all fail is the failure shown, with its reason.
  function connect ({ settle = false } = {}) {
    const gen = ++generation
    stopDiscPoll()
    const { match, other } = present()
    if (!match) {
      set({ status: other ? STATUS.WRONG_MODE : STATUS.ABSENT, recorder: other, disc: null, error: null, activity: '', attempt: 0 })
      return Promise.resolve()
    }
    set({ status: STATUS.CONNECTING, recorder: match, disc: null, error: null, activity: '', attempt: 1 })
    return enqueue(async () => {
      if (gen !== generation) return
      if (settle) await sleep(match.mode === 'himd' ? limits.settleHiMd : limits.settle)
      for (let attempt = 1; attempt <= limits.connectAttempts; attempt++) {
        if (gen !== generation) return
        set({ attempt })
        try {
          await readDisc('Reading the disc')
          if (gen === generation) record('connect', { device: match.name })
          return
        } catch (error) {
          if (gen !== generation) return
          if (error instanceof TimeLimitError) return abandon('Reading the disc', error)
          if (attempt === limits.connectAttempts) {
            set({ status: STATUS.ERROR, error: message(error), disc: null, activity: '' })
            record('error', { action: `Reading the disc in ${match.name}`, message: message(error) })
            return
          }
          await sleep(limits.connectRetryGap)
        }
      }
    })
  }

  // Something on USB was plugged in or out
  function usbChanged () {
    if (stopped) return Promise.resolve()
    const { match, other } = present()
    if (!match) {
      if (state.recorder && state.status !== STATUS.ABSENT && state.status !== STATUS.WRONG_MODE) {
        record('disconnect', { device: state.recorder.name })
      }
      generation++
      stopDiscPoll()
      signature = null
      const engine = deps.engine()
      // A clean release is fine here: the device is gone, so anything stuck
      // on it fails straight away
      if (engine.disconnect) enqueue(() => engine.disconnect()).catch(() => {})
      set({ status: other ? STATUS.WRONG_MODE : STATUS.ABSENT, recorder: other, disc: null, error: null, activity: '', attempt: 0 })
      return Promise.resolve()
    }
    // Already connected to it (another device was plugged in), or stuck: a
    // recorder that stopped responding has to actually go away first
    if ([STATUS.CONNECTING, STATUS.READY, STATUS.NO_DISC, STATUS.WORKING, STATUS.TRANSFERRING, STATUS.UNRESPONSIVE].includes(state.status)) return Promise.resolve()
    // Absent, wrong mode or error: a fresh plug-in starts over
    return connect({ settle: true })
  }

  // Settings changed (mode, engine, Hi-MD path): let go of the old engine,
  // then connect with the new one
  function reconfigure (previousEngine) {
    generation++
    signature = null
    if (previousEngine && previousEngine.disconnect) enqueue(() => previousEngine.disconnect()).catch(() => {})
    return connect()
  }

  // The user asked to read the disc again
  function rescan () {
    if (state.status === STATUS.UNRESPONSIVE) {
      // The old connection may still be stuck; only a new one can tell
      const engine = deps.engine()
      if (engine.abandon) engine.abandon()
    }
    return connect()
  }

  // Has the disc changed since the listing was read? Must run inside the queue.
  async function discChanged () {
    const engine = deps.engine()
    if (!engine.discSignature || signature === null) return false
    const now = await limited('Checking the disc', limits.check, () => engine.discSignature())
    return now.signature !== signature
  }

  // Look for a swapped, removed or inserted disc: every few seconds while the
  // recorder is idle, and straight away when the window comes back into focus
  function checkDisc () {
    if (!isOnline()) return Promise.resolve()
    const gen = generation
    return enqueue(async () => {
      if (gen !== generation || !isOnline()) return
      const engine = deps.engine()
      if (!engine.discSignature) return
      let before = state.status
      try {
        const now = await limited('Checking the disc', limits.check, () => engine.discSignature())
        if (gen !== generation) return
        if (now.busy) throw new BusyError()
        const settled = () => { busyChecks = 0; if (state.activity === WAITING) set({ activity: '' }) }
        if (state.status === STATUS.NO_DISC && !now.present) return settled()
        if (now.signature === signature && state.status === STATUS.READY) return settled()
        before = state.status
        set({ status: STATUS.WORKING, activity: now.present ? 'Reading the new disc' : 'Disc removed' })
        await readDisc('Reading the disc')
        busyChecks = 0
      } catch (error) {
        if (gen !== generation) return
        if (error instanceof TimeLimitError) return abandon('Checking the disc', error)
        // Still loading a disc: say so, keep what's listed, look again on the
        // next check; only a recorder that never settles is an error
        if (error instanceof BusyError && ++busyChecks < limits.busyChecks) {
          return set({ status: before, activity: WAITING })
        }
        busyChecks = 0
        set({ status: STATUS.ERROR, error: message(error), activity: '', disc: null })
      }
    })
  }

  // Three small queries; skipped while anything else is queued or running
  function startDiscPoll () {
    stopDiscPoll()
    if (!limits.discPoll) return
    discTimer = setInterval(() => { if (pending === 0) checkDisc() }, limits.discPoll)
  }

  function stopDiscPoll () {
    clearInterval(discTimer)
    discTimer = null
  }

  // Run an operation on the recorder.
  //   label     shown while it runs, and in errors ("Renaming track 3")
  //   work      (engine, tick) => Promise; call tick() on progress
  //   options:
  //     kind      'edit' (default), 'control', 'transfer' or 'download'
  //     guard     check first that the disc is the one the listing shows
  //               (default: true for edits and downloads)
  //     reread    read the disc afterwards (default: true for edits and
  //               transfers). Also done after a failed edit, since it may have
  //               partly applied.
  //     patch     (disc, result) => disc: update the listing directly instead of
  //               re-reading, when the result is known exactly
  // Rejects with the operation's own error; the state shows the outcome.
  function run (label, work, options = {}) {
    const kind = options.kind || 'edit'
    const guard = options.guard !== undefined ? options.guard : (kind === 'edit' || kind === 'download')
    const reread = options.reread !== undefined ? options.reread : (kind === 'edit' || kind === 'transfer')
    const gen = generation
    return enqueue(async () => {
      const allowed = state.status === STATUS.READY || (kind === 'control' && state.status === STATUS.NO_DISC)
      if (gen !== generation || !allowed) throw new Error(notReadyReason())
      if (guard) {
        let changed
        try {
          changed = await discChanged()
        } catch (error) {
          if (error instanceof TimeLimitError) abandon('Checking the disc', error)
          throw error
        }
        if (changed) {
          set({ status: STATUS.WORKING, activity: 'Reading the new disc' })
          await readDisc('Reading the disc')
          throw new Error('The disc in the recorder has changed, so nothing was done. The list now shows the disc that\'s in it.')
        }
      }
      // The recorder refuses any change to a disc with its record-protect tab set
      if ((kind === 'edit' || kind === 'transfer') && state.disc && state.disc.info.writeProtected) {
        throw new LockedError()
      }
      const previous = state.status
      if (kind !== 'control') set({ status: kind === 'transfer' ? STATUS.TRANSFERRING : STATUS.WORKING, activity: label })
      const engine = deps.engine()
      const ms = kind === 'transfer' ? limits.idleTransfer : kind === 'download' ? limits.idleDownload : kind === 'control' ? limits.control : limits.edit
      const idle = kind === 'transfer' || kind === 'download'
      let failure = null
      let value
      try {
        value = await limited(label, ms, tick => work(engine, tick), idle)
      } catch (error) {
        if (error instanceof TimeLimitError) {
          abandon(label, error)
          throw error
        }
        failure = error
      }
      if (gen !== generation) {
        if (failure) throw failure
        return value
      }
      try {
        if (!failure && options.patch && state.disc) {
          set({ disc: options.patch(state.disc, value), status: STATUS.READY, activity: '' })
        } else if (reread || (failure && kind === 'edit')) {
          await readDisc('Reading the disc')
        } else {
          set({ status: previous === STATUS.NO_DISC ? STATUS.NO_DISC : STATUS.READY, activity: '' })
        }
      } catch (error) {
        if (error instanceof TimeLimitError) {
          abandon('Reading the disc', error)
        } else if (gen === generation) {
          set({ status: STATUS.ERROR, error: message(error), activity: '', disc: null })
        }
        if (!failure) throw error
      }
      if (failure) throw failure
      return value
    })
  }

  function notReadyReason () {
    switch (state.status) {
      case STATUS.UNRESPONSIVE: return 'The recorder isn\'t responding. Unplug it and plug it back in.'
      case STATUS.NO_DISC: return 'There\'s no disc in the recorder.'
      case STATUS.CONNECTING: return 'Still connecting to the recorder.'
      case STATUS.ERROR: return 'The disc couldn\'t be read: ' + state.error
      default: return 'No recorder is connected.'
    }
  }

  function stop () {
    stopped = true
    generation++
    stopDiscPoll()
  }

  // Before the window closes: stop, let whatever is talking to the recorder
  // finish, then release it. Tearing the window down mid-command crashes it.
  function close () {
    stop()
    const engine = deps.engine()
    return enqueue(() => engine.disconnect && engine.disconnect())
  }

  return { state, start: connect, usbChanged, reconfigure, rescan, checkDisc, run, stop, close }
}

function sleep (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

module.exports = { createOrchestrator, STATUS, DEFAULT_LIMITS, TimeLimitError, LockedError }
