// Update checks against GitHub Releases.
//
// Shortly after launch and every few hours, asks GitHub for the recent
// releases and, if one is newer than this copy, tells the window, which offers
// a Download button (the release page). Nothing installs by itself: releases
// carry only the installers, and the builds aren't signed (macOS won't let an
// unsigned app replace itself anyway).
const { app, ipcMain, shell } = require('electron')
const Store = require('electron-store')
const { newerRelease, plainNotes } = require('./releases')

const REPO = 'gavinbenda/platinum-md'
const RELEASES_URL = `https://github.com/${REPO}/releases`
const API_URL = `https://api.github.com/repos/${REPO}/releases?per_page=20`
const FIRST_CHECK_MS = 10 * 1000
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

let status = { state: 'idle' }
let getWindow = () => null

function send (next) {
  status = { ...status, ...next }
  const win = getWindow()
  if (win && !win.isDestroyed()) win.webContents.send('update-status', status)
}

function enabled () {
  try {
    return new Store().get('autoUpdate', true) !== false
  } catch (error) {
    return true
  }
}

async function check (manual) {
  if (!app.isPackaged) {
    send({ state: 'unavailable', message: 'Update checks only run in the installed app.' })
    return status
  }
  if (status.state === 'checking') return status
  send({ state: 'checking', manual })
  try {
    const response = await fetch(API_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Platinum-MD/${app.getVersion()}` },
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const release = newerRelease(await response.json(), app.getVersion())
    if (release) {
      send({ state: 'manual', version: release.tag_name.replace(/^v/, ''), notes: plainNotes(release.body), url: release.html_url || RELEASES_URL })
    } else {
      send({ state: 'none', version: null, notes: null })
    }
  } catch (error) {
    console.warn('[updater]', error && error.message)
    send({ state: 'error', message: (error && error.message) || String(error) })
  }
  return status
}

function setupUpdater (windowGetter) {
  getWindow = windowGetter
  ipcMain.handle('update-get-status', () => ({ ...status, current: app.getVersion() }))
  ipcMain.handle('update-check', () => check(true))
  ipcMain.handle('update-open-releases', () => shell.openExternal(status.url || RELEASES_URL))
  if (!app.isPackaged) return
  const scheduled = () => { if (enabled()) check(false) }
  setTimeout(scheduled, FIRST_CHECK_MS)
  setInterval(scheduled, CHECK_EVERY_MS)
}

module.exports = { setupUpdater }
