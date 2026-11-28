// WLED lights follow transfers (Settings > Experiments): a progress bar while
// sending (WLED's built-in "Percent" effect), a green flash when done, red on
// an error, then the lights go back to what they were showing. Requests go
// through the main process (src/main/wled.js).
const { ipcRenderer } = require('electron')

const PERCENT_EFFECT = 98 // WLED "Percent": intensity 0-100 lights that share of the strip

const DEFAULTS = {
  wledEnabled: false,
  wledAddress: '',
  wledBrightness: 128,
  wledSegment: 0,
  wledColour: '#22d3ee',
  wledShowProgress: true,
  wledFlashDone: true,
  wledShowErrors: true,
  wledRestore: true
}

function hexToRgb (hex) {
  const value = parseInt(String(hex).replace('#', ''), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function createWled (store, bus) {
  const setting = key => store.get(key, DEFAULTS[key])
  let saved = null
  let lastSent = 0
  let lastPercent = -1
  let pending = null
  let restoreTimer = null

  const address = () => setting('wledAddress')
  const active = () => setting('wledEnabled') && address()
  const send = state => ipcRenderer.invoke('wled-set-state', address(), state).catch(error => console.warn('WLED:', error.message))
  const segment = extra => ({ on: true, bri: Number(setting('wledBrightness')), seg: [{ id: Number(setting('wledSegment')), ...extra }] })

  async function remember () {
    if (!setting('wledRestore') || saved) return
    try {
      saved = await ipcRenderer.invoke('wled-get-state', address())
    } catch (error) {
      saved = null
    }
  }

  function restore () {
    clearTimeout(restoreTimer)
    restoreTimer = null
    if (!saved) return
    const previous = saved
    saved = null
    // A preset is restored by number; otherwise the saved state as it was
    send(previous.ps > 0 ? { ps: previous.ps } : { on: previous.on, bri: previous.bri, seg: previous.seg })
  }

  function showFor (state, ms) {
    clearTimeout(restoreTimer)
    send(state)
    restoreTimer = setTimeout(restore, ms)
  }

  async function progress (percent) {
    if (!active() || !setting('wledShowProgress')) return
    const rounded = Math.max(0, Math.min(100, Math.round(percent)))
    if (rounded === lastPercent) return
    // At most a few updates a second; the last value always gets sent
    clearTimeout(pending)
    const wait = Math.max(0, 250 - (Date.now() - lastSent))
    pending = setTimeout(() => {
      lastSent = Date.now()
      lastPercent = rounded
      send(segment({ fx: PERCENT_EFFECT, ix: rounded, col: [hexToRgb(setting('wledColour')), [0, 0, 0]] }))
    }, wait)
  }

  bus.$on('transfer-start', async () => {
    if (!active()) return
    clearTimeout(restoreTimer)
    lastPercent = -1
    await remember()
    progress(0)
  })
  bus.$on('transfer-progress', ({ index, total, percent }) => {
    if (total > 0) progress(((index + (percent || 0) / 100) / total) * 100)
  })
  bus.$on('netmd-status', data => {
    if (!active() || !data || !data.eventType) return
    clearTimeout(pending)
    if (data.eventType === 'transfer-completed') {
      if (setting('wledFlashDone')) showFor(segment({ fx: 0, col: [[0, 255, 90]] }), 2500)
      else restore()
    } else if (data.eventType === 'transfer-error') {
      if (setting('wledShowErrors')) showFor(segment({ fx: 0, col: [[255, 20, 20]] }), 5000)
      else restore()
    }
  })

  return {
    // Settings > Experiments "Test": a short flash in the progress colour
    async test () {
      await remember()
      showFor(segment({ fx: 0, col: [hexToRgb(setting('wledColour'))] }), 1500)
    }
  }
}

module.exports = { createWled, WLED_DEFAULTS: DEFAULTS }
