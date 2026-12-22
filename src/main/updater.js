// Release selection and consent are shared. Only signed Mac and Linux
// packages can install in-app. Windows opens the release page.
const { rmSync } = require('fs')
const { linuxPackage, linuxOffer, downloadLinux, installLinux } = require('./linux-update')
const { execFileSync } = require('child_process')
const { dirname, resolve } = require('path')
const { newerRelease, plainNotes } = require('./releases')
const { macFeed, REPO, RELEASES_URL } = require('./mac-update')

function signedMac (app) {
  if (!app.isPackaged || process.platform !== 'darwin' || app.isInApplicationsFolder() === false) return false
  try {
    const bundle = resolve(dirname(app.getPath('exe')), '../..')
    execFileSync('/usr/bin/codesign', ['--verify', '-R', '=anchor apple generic and certificate leaf[subject.OU] = "A3HVRJJVRP" and certificate leaf[subject.CN] = "Developer ID Application: Gavin Benda (A3HVRJJVRP)"', bundle], { stdio: 'ignore' })
    return true
  } catch (error) {
    return false
  }
}

function setupUpdater (getWindow, prepareRestart, deps = {}) {
  const { app, ipcMain, shell, autoUpdater } = deps.electron || require('electron')
  const Store = deps.Store || require('electron-store')
  const native = (deps.signedMac || signedMac)(app)
  const linux = !native && (deps.linuxPackage || linuxPackage)(app)
  let staged
  function discard () {
    if (!staged) return
    try {
      rmSync(staged.dir, { recursive: true, force: true })
    } catch (error) {
      console.warn('[updater] cleanup', error.message)
    }
    staged = null
  }
  if (linux) app.on('will-quit', discard)
  let pendingFeed
  let status = { state: 'idle', native }
  function send (next) {
    status = { native, linuxFormat: linux && linux.format, ...next }
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('update-status', status)
    return status
  }

  function enabled () {
    try {
      return new Store().get('autoUpdate', true) !== false
    } catch (error) {
      return false
    }
  }

  // The window whose recorder prepareRestart() released. If the restart then
  // doesn't happen, the window has to connect to it again.
  let released = null
  function resume () {
    const win = released
    released = null
    if (win && deps.resume) deps.resume(win)
  }

  function fallback (error) {
    console.warn('[updater]', error.message)
    send({ ...status, state: 'manual', message: 'Automatic update failed. Download the installer instead.' })
    resume()
  }

  if (native) {
    autoUpdater.on('error', error => {
      if (['downloading', 'restarting'].includes(status.state)) fallback(error)
    })
    autoUpdater.on('update-not-available', () => {
      if (status.state === 'downloading') send({ ...status, state: 'manual' })
    })
    autoUpdater.on('update-downloaded', () => {
      if (status.state === 'downloading') send({ ...status, state: 'ready' })
    })
  }

  async function check (manual) {
    if (!app.isPackaged) return send({ state: 'unavailable', message: 'Updates require a packaged app.' })
    if (['checking', 'downloading', 'ready', 'restarting'].includes(status.state)) return status
    pendingFeed = null
    send({ state: 'checking', manual })
    try {
      const response = await (deps.fetch || fetch)(`https://api.github.com/repos/${REPO}/releases?per_page=20`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Platinum-MD/${app.getVersion()}` },
        signal: AbortSignal.timeout(15000)
      })
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
      const release = newerRelease(await response.json(), app.getVersion())
      if (!release) return send({ state: 'none' })
      const details = {
        version: release.tag_name.replace(/^v/, ''),
        notes: plainNotes(release.body),
        url: RELEASES_URL + '/tag/' + encodeURIComponent(release.tag_name)
      }
      pendingFeed = linux ? linuxOffer(release, linux.format) : native && macFeed(release, deps.arch || process.arch)
      return send({ ...details, state: pendingFeed ? 'available' : 'manual' })
    } catch (error) {
      return send({ state: 'error', message: error.message || String(error) })
    }
  }

  ipcMain.handle('update-get-status', () => ({ ...status, current: app.getVersion() }))
  ipcMain.handle('update-check', () => check(true))
  ipcMain.handle('update-open-releases', () => shell.openExternal(status.url || RELEASES_URL))
  // On macOS checkForUpdates immediately downloads and queues installation
  // on quit. Require an explicit click for the exact version we offered.
  ipcMain.handle('update-download', async (event, version) => {
    const win = getWindow()
    if (!win || event.sender !== win.webContents || !pendingFeed ||
        status.state !== 'available' || version !== status.version) return false
    const feed = pendingFeed
    pendingFeed = null
    send({ ...status, state: 'downloading' })
    try {
      if (linux) {
        staged = await (deps.downloadLinux || downloadLinux)(feed, linux, app.getPath('userData'))
        send({ ...status, state: 'ready' })
      } else {
        autoUpdater.setFeedURL({ url: feed })
        autoUpdater.checkForUpdates()
      }
      return true
    } catch (error) {
      if (linux) {
        console.warn('[updater] Linux download rejected', error.message)
        send({ ...status, state: 'error', message: 'Update download or verification failed. No changes were made.' })
      } else fallback(error)
      return false
    }
  })
  ipcMain.handle('update-install', async event => {
    const win = getWindow()
    if ((!native && !staged) || status.state !== 'ready' || !win || event.sender !== win.webContents) return false
    send({ ...status, state: 'restarting' })
    try {
      if (!await prepareRestart(win)) {
        if (status.state === 'restarting') send({ ...status, state: 'ready', message: 'Finish recorder activity before restarting.' })
        return false
      }
      released = win
      // The update failed while the recorder was being released
      if (status.state !== 'restarting') {
        resume()
        return false
      }
      if (linux) {
        try {
          await (deps.installLinux || installLinux)(staged, linux)
          discard()
          app.relaunch(linux.image ? { execPath: linux.image, args: [] } : { args: [] })
          if (deps.finishInstall) deps.finishInstall()
          app.quit()
        } catch (error) {
          discard()
          console.warn('[updater] Linux install', error.message)
          send({ ...status, state: 'error', message: 'Installation cancelled or failed. Check for updates to try again.' })
          // prepareRestart closed USB. Reconnect immediately if authorisation failed.
          resume()
          return false
        }
      } else {
        autoUpdater.quitAndInstall()
      }
      return true
    } catch (error) {
      fallback(error)
      return false
    }
  })
  if (!app.isPackaged) return
  const scheduled = () => { if (enabled()) return check(false) }
  const timers = deps.timers || { setTimeout, setInterval }
  timers.setTimeout(scheduled, 10000)
  timers.setInterval(scheduled, 6 * 60 * 60 * 1000)
}

module.exports = { setupUpdater }
