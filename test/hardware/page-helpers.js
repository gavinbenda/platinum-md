// Runs inside the app window (injected by app.js). Finds the panels and wraps
// the same methods the buttons call, so the tests go through the real UI code.
window.__hw = window.__hw || (() => {
  const root = () => document.querySelector('#app').__vue__
  const find = pred => { const walk = c => pred(c) ? c : c.$children.map(walk).find(Boolean); return walk(root()) }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const h = {
    sleep,
    get disc () { return find(c => c.downloadTracks && c.device) },
    get files () { return find(c => c.upload && c.sendCommand) },
    get landing () { return find(c => c.settingsTabs) },
    get state () { return h.disc.device.state },
    get tracks () { return h.disc.tracks.map(t => ({ no: t.no, name: t.name.trim(), format: t.format, time: t.time })) },
    get groups () { return ((h.state.disc && h.state.disc.groups) || []).filter(g => g.name).map(g => ({ name: g.name, tracks: g.tracks.map(t => t.id) })) },
    summary () {
      const s = h.state
      return {
        status: s.status,
        recorder: s.recorder && s.recorder.name,
        mode: h.disc.mode,
        title: s.disc ? s.disc.info.title : null,
        locked: !!(s.disc && s.disc.info.writeProtected),
        free: s.disc ? s.disc.info.availableTime : null,
        tracks: s.disc ? h.tracks : [],
        canDownload: !!h.disc.download,
        error: s.error
      }
    },
    async waitFor (cond, ms = 30000, what = 'condition') {
      const end = Date.now() + ms
      while (Date.now() < end) {
        if (cond()) return true
        await sleep(200)
      }
      throw new Error('Timed out waiting for ' + what + ' (state: ' + h.state.status + ')')
    },
    // The disc as the recorder has it now (a fresh read, not the listing)
    async readDisc () {
      const fresh = await h.disc.device.run('Reading the disc', engine => engine.readDisc(), { kind: 'control', guard: false, reread: false })
      return { title: fresh.info.title, tracks: fresh.tracks.map(t => ({ no: t.no, name: t.name.trim(), format: t.format })) }
    },
    // Click a button in an open dialog (a confirmation), once it appears
    async answer (text, ms = 8000) {
      const button = () => [...document.querySelectorAll('.modal.show button')].find(b => b.textContent.trim() === text)
      await h.waitFor(() => button(), ms, `a dialog with "${text}"`)
      // Wait for Bootstrap's opening transition before confirming.
      const target = button()
      await Promise.all(target.closest('.modal').getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
      if (target.isConnected) target.click()
    },
    // Modals the app opened (bootstrap-vue), as their text
    openModals () {
      return [...document.querySelectorAll('.modal.show')].map(m => m.innerText.replace(/\s+/g, ' ').trim())
    },
    closeModals () {
      for (const m of document.querySelectorAll('.modal.show')) {
        const button = [...m.querySelectorAll('button')].find(b => /^(OK|Done|Cancel|Close)$/i.test(b.textContent.trim()))
        if (button) button.click()
      }
    },
    // Send files exactly as the Transfer button does, with these settings for
    // the batch (restored afterwards)
    async send (paths, settings = {}) {
      const f = h.files
      const keep = { files: f.files, selected: f.selected }
      const before = {}
      for (const key of Object.keys(settings)) { before[key] = f[key]; f[key] = settings[key] }
      h.transferError = null
      f.files = []
      await f.addPaths(paths)
      f.selected = f.files.slice()
      // An album sent to an untitled disc ends with "Name the disc?": the
      // tests leave it untitled (the disc title cases set it themselves)
      const decline = setInterval(() => {
        const button = [...document.querySelectorAll('.modal.show button')].find(b => b.textContent.trim() === 'Leave it untitled')
        if (button) button.click()
      }, 300)
      try {
        await f.upload()
      } finally {
        clearInterval(decline)
        for (const key of Object.keys(before)) f[key] = before[key]
        f.files = keep.files
        f.selected = []
      }
      if (h.transferError) throw new Error('Transfer failed: ' + h.transferError)
    },
    store () { return new (require('electron-store'))() },
    // The last transfer error the file panel reported (it doesn't throw)
    transferError: null
  }
  // Only development builds put the bus on window: a release build's errors
  // still show up as failed tracks
  if (window.__pmdBus) {
    window.__pmdBus.$on('netmd-status', data => {
      if (data.eventType === 'transfer-error') h.transferError = data.error || 'failed'
    })
  }
  return h
})()
