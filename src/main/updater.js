// Auto-updates from GitHub Releases via electron-updater.
//
// Checks shortly after launch and every few hours, downloads in the background,
// then tells the renderer it's ready. Installing is the user's call (a restart
// mid-transfer could leave a half-written track); otherwise it installs on quit.
//
// macOS only accepts updates for a signed app (Squirrel.Mac checks the
// signature), so unsigned builds fall back to a "download it yourself" link.
// Publishing: see build.publish in package.json and .github/workflows/build.yml.
const { app, ipcMain, shell } = require('electron')
const Store = require('electron-store')

const RELEASES_URL = 'https://github.com/gavinbenda/platinum-md/releases/latest'
const FIRST_CHECK_MS = 10 * 1000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

let status = { state: 'idle' }
let getWindow = () => null
let updater = null

function send (next) {
  status = { ...status, ...next }
  const win = getWindow()
  if (win && !win.isDestroyed()) win.webContents.send('update-status', status)
}

// releaseNotes is HTML from the GitHub release body, or a list of them
function plainNotes (notes) {
  const text = Array.isArray(notes) ? notes.map(note => note.note || '').join('\n') : String(notes || '')
  return text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|h\d)>/gi, '\n').replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n').trim()
}

// electron-updater errors carry a stack and response body; keep the first line
function shortError (error) {
  const text = ((error && error.message) || String(error)).split('\n')[0]
  if (/latest(-mac|-linux)?\.yml/.test(text) && /404/.test(text)) return 'the latest release has no update files yet'
  return text.length > 140 ? text.slice(0, 137) + '…' : text
}

function enabled () {
  try {
    return new Store().get('autoUpdate', true) !== false
  } catch (error) {
    return true
  }
}

async function check (manual) {
  if (!updater) {
    send({ state: 'unavailable', message: 'Updates only work in the installed app.' })
    return status
  }
  if (status.state === 'downloading' || status.state === 'ready') return status
  try {
    send({ state: 'checking', manual })
    await updater.checkForUpdates()
  } catch (error) {
    // Already reported through the 'error' event
  }
  return status
}

function setupUpdater (windowGetter) {
  getWindow = windowGetter

  ipcMain.handle('update-get-status', () => ({ ...status, current: app.getVersion() }))
  ipcMain.handle('update-check', () => check(true))
  ipcMain.handle('update-install', () => {
    if (updater && status.state === 'ready') updater.quitAndInstall()
  })
  ipcMain.handle('update-open-releases', () => shell.openExternal(status.url || RELEASES_URL))

  // Development runs aren't packaged and have no update feed
  if (!app.isPackaged) return

  const { autoUpdater } = require('electron-updater')
  updater = autoUpdater
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  updater.logger = console

  updater.on('update-available', info => send({ state: 'downloading', version: info.version, notes: plainNotes(info.releaseNotes), percent: 0 }))
  updater.on('update-not-available', () => send({ state: 'none' }))
  updater.on('download-progress', progress => send({ state: 'downloading', percent: Math.round(progress.percent) }))
  updater.on('update-downloaded', info => send({ state: 'ready', version: info.version, notes: plainNotes(info.releaseNotes) }))
  updater.on('error', error => {
    console.warn('[updater]', error && error.message)
    // A newer version exists but can't install itself here (typically an
    // unsigned macOS build): offer the download page instead
    if (status.version) send({ state: 'manual', url: RELEASES_URL, message: error && error.message })
    else send({ state: 'error', message: shortError(error) })
  })

  const scheduled = () => { if (enabled()) check(false) }
  setTimeout(scheduled, FIRST_CHECK_MS)
  setInterval(scheduled, CHECK_EVERY_MS)
}

module.exports = { setupUpdater, plainNotes }
