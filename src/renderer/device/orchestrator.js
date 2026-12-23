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
  release: 20000, // letting go of the old connection when settings change
  control: 15000, // play, pause, stop, skip
  idleTransfer: 90000, // a transfer with no progress for this long
  idleDownload: 60000, // the same for a download
  settle: 1500, // after plug-in, before talking to an MD recorder
  settleHiMd: 4000, // Hi-MD recorders take longer to appear
  mountPoll: 500,
  reconnectWindow: 12000,
  modeDebounce: 300,
  mountWarning: 30000,
  connectAttempts: 3, // a just-plugged-in recorder can refuse the first read
  connectRetryGap: 2000,
  busyChecks: 10, // a recorder still loading a disc refuses checks; after this many in a row, say so
  busyRetry: 3000, // between tries at re-reading after an operation, while refused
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

// The recorder refused to answer, as it does while a disc is loading, or
// answered with placeholder data (the engine's `reason` says so)
class BusyError extends Error {
  constructor (reason) {
    super(reason || 'The recorder keeps refusing commands. Is the disc loading properly?')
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
  let volume = null
  let recoveringUntil = 0
  let releasing = false
  let mountTimer
  let discTimer = null
  let busyChecks = 0 // checks the recorder has refused in a row
  let pending = 0 // operations queued or running
  let stopped = false
  let readings = 0 // full disc reads; each listing carries its number (disc.reading)

  const set = changes => Object.assign(state, changes)
  const isOnline = () => !stopped && [STATUS.READY, STATUS.NO_DISC].includes(state.status)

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

  // Ask an engine for something, with a time limit. When it passes, that
  // engine's connection is dropped without waiting for it (it may never
  // finish), even if the recorder has since been unplugged or the settings
  // changed: whatever is queued next would otherwise wait behind it.
  async function ask (engine, label, ms, work, idle) {
    try {
      return await limited(label, ms, work, idle)
    } catch (error) {
      if (error instanceof TimeLimitError) {
        try {
          if (engine.abandon) engine.abandon()
        } catch (e) {
          // Nothing more to do
        }
      }
      throw error
    }
  }

  // An operation ran out of time (ask() has dropped its connection): say so.
  // Only unplugging clears this. Only for work from the current generation; an
  // older one's recorder is gone, and the state has moved on.
  function abandon (label, error) {
    generation++
    stopDiscPoll()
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
    const engine = deps.engine(volume)
    const result = await ask(engine, label, limits.read, () => engine.readDisc())
    if (gen !== generation) return
    if (result.busy) throw new BusyError(result.reason)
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
      disc: { reading: ++readings, info: result.info, tracks: result.tracks, groups: result.groups || [] },
      recorder: { ...(state.recorder || {}), name: result.deviceName || (state.recorder && state.recorder.name) || result.info.device }
    })
  }

  // Re-read after an operation. Right after writing, the recorder may refuse
  // for a while, as it does while loading a disc: wait as long as the idle
  // checks would before calling that an error.
  async function rereadDisc () {
    const gen = generation
    for (let refused = 1; ; refused++) {
      try {
        return await readDisc('Reading the disc')
      } catch (error) {
        if (gen !== generation) return
        if (!(error instanceof BusyError) || refused >= limits.busyChecks) throw error
        set({ activity: WAITING })
        await sleep(limits.busyRetry)
        if (gen !== generation) return
      }
    }
  }

  // Checking for, or reading, a changed disc failed. `before` is the status to
  // go back to while the recorder is still loading the disc.
  function checkFailed (before, error) {
    if (error instanceof TimeLimitError) return abandon('Checking the disc', error)
    // Still loading a disc: say so, keep what's listed, look again on the
    // next check; only a recorder that never settles is an error
    if (error instanceof BusyError && ++busyChecks < limits.busyChecks) {
      return set({ status: before, activity: WAITING })
    }
    busyChecks = 0
    set({ status: STATUS.ERROR, error: message(error), activity: '', disc: null })
  }

  // Readiness and authorization run outside the recorder queue. Only the
  // current generation may claim USB or start a disc read.
  function connect ({ settle = false, recovering = false } = {}) {
    if (stopped) return Promise.resolve()
    const gen = ++generation
    stopDiscPoll()
    volume = null
    const started = Date.now()
    recoveringUntil = recovering ? started + limits.reconnectWindow : 0
    const mounted = deps.mountedMode && deps.mountedMode()
    let authorized = false
    let busySince = null
    const direct = deps.directMode && deps.directMode()
    set({ status: STATUS.CONNECTING, disc: null, error: null, activity: '', attempt: 0 })

    function retry (activity, delay = limits.mountPoll) {
      set({ activity })
      mountTimer = setTimeout(probe, delay)
    }

    function failed (error) {
      if (gen !== generation) return
      set({ status: STATUS.ERROR, error: message(error), disc: null, activity: '' })
      record('error', { action: 'Connecting to the recorder', message: message(error) })
    }

    async function probe () {
      if (gen !== generation) return
      mountTimer = null
      const { match, other } = present()
      const elapsed = Date.now() - started
      if (!match) {
        if (recovering && !other && elapsed < limits.reconnectWindow) return retry('Waiting for the recorder to reconnect…')
        set({ status: other ? STATUS.WRONG_MODE : STATUS.ABSENT, recorder: other, activity: '' })
        return
      }
      set({ recorder: match })
      try {
        if (mounted) {
          if (!state.activity) set({ activity: 'Waiting for the Hi-MD drive to mount…' })
          const root = await limited('Finding the Hi-MD drive', limits.check, deps.findVolume).catch(() => null)
          if (gen !== generation) return
          if (!root) {
            if (elapsed >= limits.mountWarning) {
              return retry('Still waiting for the Hi-MD drive. Check the disc and the drive selected in Settings. Retrying automatically…', limits.mountPoll * 5)
            }
            return retry('Waiting for the Hi-MD drive to mount…')
          }
          volume = root
          set({ activity: 'Reading the Hi-MD disc…' })
        } else if (direct) {
          if (!state.activity) set({ activity: 'Waiting for the Hi-MD recorder to be ready…' })
          const ready = await deps.directReady()
          if (gen !== generation) return
          if (!ready) {
            if (elapsed >= limits.mountWarning) return retry('Check that one Hi-MD recorder is connected with a disc inserted. Retrying automatically…', limits.mountPoll * 5)
            return retry('Waiting for the Hi-MD recorder to be ready…')
          }
          if (!authorized) {
            set({ activity: 'Waiting for Direct USB permission from macOS…' })
            await deps.authorizeDirect()
            if (gen !== generation) return
            authorized = true
          }
          if (!present().match) return usbChanged()
          if (!await deps.directReady()) {
            if (gen === generation) retry('Waiting for the Hi-MD recorder to be ready…')
            return
          }
          if (gen !== generation) return
          if (busySince === null) set({ activity: 'Connecting over Direct USB…' })
        } else if (settle) {
          await sleep(match.mode === 'himd' ? limits.settleHiMd : limits.settle)
        }
        if (gen !== generation) return
        let refused = 0
        for (let attempt = 1; attempt <= limits.connectAttempts; attempt++) {
          if (gen !== generation) return
          set({ attempt })
          try {
            await enqueue(() => gen === generation && readDisc('Reading the disc'))
            if (gen === generation) record('connect', { device: match.name })
            return
          } catch (error) {
            if (gen !== generation) return
            if (error instanceof TimeLimitError) return abandon('Reading the disc', error)
            if (direct && message(error) === 'Spotlight is using the Hi-MD drive.') {
              if (busySince === null) busySince = Date.now()
              if (Date.now() - busySince >= 90000) return failed(new Error('Spotlight is still using the Hi-MD drive. Try again shortly or use Mounted drive.'))
              return retry('Waiting for Spotlight to release the Hi-MD drive. Retrying automatically…', limits.mountPoll * 5)
            }
            if (mounted && /ENOENT|ENODEV|ENXIO/.test(message(error))) {
              volume = null
              return retry('Waiting for the Hi-MD drive to remount…')
            }
            // Still loading the disc: not a failed attempt, wait as after an operation
            if (error instanceof BusyError) {
              if (++refused >= limits.busyChecks) return failed(error)
              set({ activity: WAITING })
              await sleep(limits.busyRetry)
              attempt--
              continue
            }
            if (attempt === limits.connectAttempts || direct || /Cancelled: Direct USB/.test(message(error))) return failed(error)
            await sleep(limits.connectRetryGap)
          }
        }
      } catch (error) {
        failed(error)
      }
    }
    return probe()
  }

  // Something on USB was plugged in or out
  function usbChanged () {
    if (stopped || releasing) return Promise.resolve()
    const { match, other } = present()
    if (!match) {
      // A delayed detach from releasing Direct USB may arrive after the
      // new mount probe has already started. Let that probe re-enumerate.
      if (!other && mountTimer && Date.now() < recoveringUntil) return Promise.resolve()
      if (state.recorder && state.status !== STATUS.ABSENT && state.status !== STATUS.WRONG_MODE) {
        record('disconnect', { device: state.recorder.name })
      }
      generation++
      stopDiscPoll()
      signature = null
      const engine = deps.engine(volume)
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
  async function reconfigure (previousEngine) {
    if (stopped) return
    const gen = ++generation
    signature = null
    stopDiscPoll()
    releasing = true
    const recovering = state.recorder && state.recorder.mode === 'himd' && deps.mode() === 'himd'
    set({ status: STATUS.CONNECTING, disc: null, error: null, activity: 'Switching recorder connections…', attempt: 0 })
    try {
      if (previousEngine && previousEngine.disconnect) {
        await enqueue(() => ask(previousEngine, 'Releasing the recorder', limits.release, () => previousEngine.disconnect()))
      }
    } catch (error) {
      // An unplug during release can already have closed the device.
    }
    if (gen !== generation) return
    if (deps.directMode && deps.directMode()) await sleep(limits.modeDebounce)
    if (gen !== generation) return
    releasing = false
    return connect({ recovering })
  }

  // The user asked to read the disc again
  function rescan () {
    if (releasing) return Promise.resolve()
    if (state.status === STATUS.UNRESPONSIVE) {
      // The old connection may still be stuck; only a new one can tell
      const engine = deps.engine(volume)
      if (engine.abandon) engine.abandon()
    }
    return connect()
  }

  // Has the disc changed since the listing was read? Must run inside the queue.
  async function discChanged () {
    const engine = deps.engine(volume)
    if (!engine.discSignature || signature === null) return false
    const now = await ask(engine, 'Checking the disc', limits.check, () => engine.discSignature())
    if (now.busy) throw new BusyError()
    return now.signature !== signature
  }

  // Look for a swapped, removed or inserted disc: every few seconds while the
  // recorder is idle, and straight away when the window comes back into focus
  function checkDisc () {
    if (!isOnline()) return Promise.resolve()
    const gen = generation
    return enqueue(async () => {
      if (gen !== generation || !isOnline()) return
      const engine = deps.engine(volume)
      if (volume && deps.volumeReady) {
        const ready = await limited('Checking the Hi-MD drive', limits.check, () => deps.volumeReady(volume)).catch(() => false)
        if (gen === generation && !ready) connect()
        return
      }
      if (!engine.discSignature) return
      let before = state.status
      try {
        const now = await ask(engine, 'Checking the disc', limits.check, () => engine.discSignature())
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
        checkFailed(before, error)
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
    clearTimeout(mountTimer)
    mountTimer = null
    clearInterval(discTimer)
    discTimer = null
  }

  // Run an operation on the recorder.
  //   label     shown while it runs, and in errors ("Renaming track 3")
  //   work      (engine, tick) => Promise; call tick() on progress
  //   options:
  //     kind      'edit' (default), 'control', 'transfer' or 'download'
  //     guard     check first that the disc is the one the listing shows
  //               (default: true except for playback)
  //     reread    read the disc afterwards (default: true for edits and
  //               transfers). Also done after a failed edit, since it may have
  //               partly applied.
  //     expectedDisc  state.disc as it was when the user was asked or the work
  //               was prepared: refused if the disc has been read again since,
  //               as its track numbers may mean other tracks (or another disc)
  //     patch     (disc, result) => disc: update the listing directly instead of
  //               re-reading, when the result is known exactly
  // Rejects with the operation's own error only. If it worked but the disc
  // couldn't be read again afterwards, it resolves and the state says so.
  function run (label, work, options = {}) {
    const kind = options.kind || 'edit'
    const guard = options.guard !== undefined ? options.guard : kind !== 'control'
    const reread = options.reread !== undefined ? options.reread : (kind === 'edit' || kind === 'transfer')
    const gen = generation
    return enqueue(async () => {
      const allowed = state.status === STATUS.READY || (kind === 'control' && state.status === STATUS.NO_DISC)
      if (stopped || gen !== generation || !allowed) throw new Error(notReadyReason())
      if ('expectedDisc' in options && !(options.expectedDisc && state.disc && options.expectedDisc.reading === state.disc.reading)) {
        throw new Error('The disc or its track list has changed since, so nothing was done. Check the listing and try again.')
      }
      if (guard) {
        let changed
        try {
          changed = await discChanged()
        } catch (error) {
          if (error instanceof TimeLimitError && gen === generation) abandon('Checking the disc', error)
          throw error
        }
        if (stopped || gen !== generation) throw new Error(notReadyReason())
        if (changed) {
          const before = state.status
          set({ status: STATUS.WORKING, activity: 'Reading the new disc' })
          try {
            await readDisc('Reading the disc')
          } catch (error) {
            if (gen === generation) checkFailed(before, error)
            throw new Error('The disc in the recorder has changed, so nothing was done.')
          }
          throw new Error('The disc in the recorder has changed, so nothing was done. The list now shows the disc that\'s in it.')
        }
      }
      // The recorder refuses any change to a disc with its record-protect tab set
      if ((kind === 'edit' || kind === 'transfer') && state.disc && state.disc.info.writeProtected) {
        throw new LockedError()
      }
      const previous = state.status
      if (kind !== 'control') set({ status: kind === 'transfer' ? STATUS.TRANSFERRING : STATUS.WORKING, activity: label })
      const engine = deps.engine(volume)
      const ms = kind === 'transfer' ? limits.idleTransfer : kind === 'download' ? limits.idleDownload : kind === 'control' ? limits.control : limits.edit
      const idle = kind === 'transfer' || kind === 'download'
      let failure = null
      let value
      try {
        value = await ask(engine, label, ms, tick => work(engine, tick), idle)
      } catch (error) {
        if (error instanceof TimeLimitError) {
          if (gen === generation) abandon(label, error)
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
          await rereadDisc()
        } else {
          set({ status: previous === STATUS.NO_DISC ? STATUS.NO_DISC : STATUS.READY, activity: '' })
        }
      } catch (error) {
        if (gen === generation) {
          if (error instanceof TimeLimitError) abandon('Reading the disc', error)
          else set({ status: STATUS.ERROR, error: message(error), activity: '', disc: null })
        }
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
    const engine = deps.engine(volume)
    return enqueue(() => engine.disconnect && engine.disconnect())
  }

  return { state, start: connect, usbChanged, reconfigure, rescan, checkDisc, run, stop, close }
}

function sleep (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

module.exports = { createOrchestrator, STATUS, DEFAULT_LIMITS, TimeLimitError, LockedError }
