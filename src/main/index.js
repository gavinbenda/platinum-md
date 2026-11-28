'use strict'

import { app, BrowserWindow, dialog, ipcMain, Menu, shell, utilityProcess } from 'electron'

// In dev, Electron's stdout/stderr are pipes owned by the dev-runner. If the
// runner dies or restarts, console.log throws EPIPE as an uncaught exception
// in the main process ("A JavaScript error occurred in the main process").
// Swallow pipe errors instead of crashing.
for (const stream of [process.stdout, process.stderr]) {
  if (stream && typeof stream.on === 'function') {
    stream.on('error', () => {})
  }
}

app.commandLine.appendSwitch('no-sandbox')

const remoteMain = require('@electron/remote/main')
remoteMain.initialize()
const fs = require('fs')
const path = require('path')
const { encodeAtrac3, encodeAtrac3Stream } = require('./atrac-encoder')
const { setupUpdater } = require('./updater')
const { setupCd } = require('./cd')
const { setupHiMdHelper } = require('./himd-helper')
const { setupWled } = require('./wled')
const { setupPlex } = require('./plex')

/**
 * Set `__static` path to static files in production
 * https://simulatedgreg.gitbooks.io/electron-vue/content/en/using-static-assets.html
 */
if (process.env.NODE_ENV !== 'development') {
  global.__static = require('path').join(__dirname, '/static').replace(/\\/g, '\\\\')
}

let mainWindow
let netmdUploadUtility = null
const pendingUploadRequests = new Map()
const winURL = process.env.NODE_ENV === 'development'
  ? 'http://localhost:9080'
  : 'file://' + path.join(__dirname, 'index.html')

function getNetmdUploadUtilityScriptPath () {
  const candidates = [
    path.join(__dirname, '..', '..', 'resources', 'netmd-upload-utility.js'),
    path.join(process.cwd(), 'resources', 'netmd-upload-utility.js')
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  throw new Error('Unable to locate netmd upload utility script')
}

function ensureNetmdUploadUtility () {
  if (netmdUploadUtility) {
    return netmdUploadUtility
  }

  const utilityScript = getNetmdUploadUtilityScriptPath()
  console.info('[main] starting netmd upload utility:', utilityScript)
  netmdUploadUtility = utilityProcess.fork(utilityScript)

  netmdUploadUtility.on('message', (message) => {
    console.info('[main] utility message:', message && message.type, message && message.payload && message.payload.id)
    if (!message || !message.payload || !message.payload.id) {
      return
    }
    const request = pendingUploadRequests.get(message.payload.id)
    if (!request) {
      return
    }

    if (message.type === 'upload-progress') {
      request.sender.send('netmdjs-upload-progress', message.payload)
      return
    }

    pendingUploadRequests.delete(message.payload.id)
    if (message.type === 'upload-done') {
      request.resolve({ ok: true })
    } else if (message.type === 'upload-error') {
      request.reject(new Error(message.payload.message || 'Upload failed in utility process'))
    }
  })

  netmdUploadUtility.on('exit', (code) => {
    const error = new Error('NetMD upload utility exited unexpectedly with code ' + code)
    for (const { reject } of pendingUploadRequests.values()) {
      reject(error)
    }
    pendingUploadRequests.clear()
    netmdUploadUtility = null
  })

  return netmdUploadUtility
}

function createWindow () {
  /**
   * Initial window options
   */
  mainWindow = new BrowserWindow({
    height: 850,
    useContentSize: true,
    width: 1400,
    icon: __static + '/icons/256x256.png',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false
    }
  })
  remoteMain.enable(mainWindow.webContents)
  mainWindow.loadURL(winURL)
  // Open dev tools initially when in development mode
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.on('did-frame-finish-load', () => {
      mainWindow.webContents.once('devtools-opened', () => {
        mainWindow.focus()
      })
      mainWindow.webContents.openDevTools()
    })
  }
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  // Closing while the window has the recorder open crashes it, so first let
  // it release the recorder (src/renderer/device/index.js), for up to 5s
  const window = mainWindow
  let released = false
  window.on('close', event => {
    if (released || window.webContents.isCrashed()) return
    event.preventDefault()
    releaseRecorder(window, 'closing').then(() => {
      released = true
      if (!window.isDestroyed()) window.close()
      if (quitting) app.quit()
    })
  })
  // If the window's process dies, say so plainly and let the user decide,
  // rather than quietly reloading as if nothing happened. Whatever was in
  // progress (a transfer, a download) did not finish.
  mainWindow.webContents.on('render-process-gone', async (_event, details) => {
    console.error('[main] renderer gone:', details.reason, details.exitCode)
    if (details.reason === 'clean-exit' || !mainWindow || mainWindow.isDestroyed()) return
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'Platinum-MD stopped',
      message: 'Platinum-MD stopped unexpectedly.',
      detail: `Reason: ${details.reason} (code ${details.exitCode}). Anything in progress, such as a transfer, didn't finish. ` +
        'If a recorder is connected, unplug it and plug it back in before carrying on.',
      buttons: ['Reopen', 'Quit'],
      defaultId: 0,
      cancelId: 1
    })
    if (response === 0 && mainWindow && !mainWindow.isDestroyed()) mainWindow.reload()
    else app.quit()
  })
}

// The dev runner launches dist/electron/main.js directly, so getAppPath()
// points at dist/electron in development rather than the repository root.
function encoderResourcesPath () {
  const appPath = app.getAppPath()
  const resourceRoot = app.isPackaged
    ? (appPath.endsWith('.asar') ? appPath + '.unpacked' : appPath)
    : path.join(__dirname, '..', '..')
  return path.join(resourceRoot, 'resources')
}

ipcMain.handle('atrac-encode', async (_event, { wav, mode, encoder }) => {
  return encodeAtrac3(encoderResourcesPath(), wav, mode, encoder)
})

ipcMain.handle('atrac-encode-stream', async (_event, { files, mode }) => {
  return encodeAtrac3Stream(encoderResourcesPath(), files, mode)
})

// The app gave up on an upload that stopped making progress: stop the helper
// process (that releases the recorder) and fail the upload
ipcMain.handle('netmdjs-upload-abandon', () => {
  if (!netmdUploadUtility) return false
  console.warn('[main] abandoning a stuck upload')
  netmdUploadUtility.kill()
  return true
})

ipcMain.handle('netmdjs-upload-track', async (event, payload) => {
  console.info('[main] ipc netmdjs-upload-track:', payload && payload.id, payload && payload.trackTitle)
  const uploader = ensureNetmdUploadUtility()
  const id = payload && payload.id ? payload.id : `${Date.now()}-${Math.random().toString(16).slice(2)}`

  return await new Promise((resolve, reject) => {
    pendingUploadRequests.set(id, { resolve, reject, sender: event.sender })
    uploader.postMessage({
      type: 'upload-track',
      payload: {
        id,
        file: payload.file,
        trackTitle: payload.trackTitle,
        fullWidthTitle: payload.fullWidthTitle,
        fasterSp: payload.fasterSp === true,
        conversionMode: payload.conversionMode || 'SP'
      }
    })
  })
})

app.on('ready', createWindow)

// Ask the window to finish what it's doing on USB and release the recorder;
// resolves when it has, or after 5s. Tearing the page down (closing,
// reloading) with the recorder open aborts it inside libusb.
function releaseRecorder (window, why) {
  return new Promise(resolve => {
    const started = Date.now()
    let finished = false
    const done = released => {
      if (finished) return
      finished = true
      ipcMain.removeListener('app-closing-done', onDone)
      console.info(`[main] ${why}: ${released ? 'recorder released' : 'gave up waiting'} after ${Date.now() - started}ms`)
      resolve(released)
    }
    const onDone = event => { if (event.sender === window.webContents) done(true) }
    ipcMain.on('app-closing-done', onDone)
    setTimeout(() => done(false), 5000)
    window.webContents.send('app-closing')
  })
}

// The standard menu, except that Reload and Force Reload release the recorder
// first (see releaseRecorder)
function setupMenu () {
  const reload = ignoreCache => async (_item, window) => {
    if (!window || window.isDestroyed()) return
    if (!window.webContents.isCrashed()) await releaseRecorder(window, 'reloading')
    if (!window.isDestroyed()) ignoreCache ? window.webContents.reloadIgnoringCache() : window.webContents.reload()
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: reload(false) },
        { label: 'Force Reload', accelerator: 'Shift+CmdOrCtrl+R', click: reload(true) },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]))
}
app.on('ready', setupMenu)

// Cmd+Q closes the window first; once it has released the recorder, carry on quitting
let quitting = false
app.on('before-quit', () => { quitting = true })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow()
  }
})

app.on('quit', () => {
  if (netmdUploadUtility) {
    try {
      netmdUploadUtility.kill()
    } catch (error) {
      // best effort
    }
    netmdUploadUtility = null
  }
})

// Audio CDs as a source (src/main/cd). MusicBrainz asks clients to identify
// themselves; the project page is the contact.
setupCd(ipcMain, {
  userAgent: `Platinum-MD/${require('../../package.json').version} ( https://github.com/gavinbenda/platinum-md )`,
  lookupsEnabled: () => {
    try { return new (require('electron-store'))().get('cdLookup', true) !== false } catch (error) { return true }
  }
})

// Hi-MD Direct USB on macOS goes through a root helper (src/main/himd-helper.js)
setupHiMdHelper(ipcMain, app)
// WLED lights (Settings > Experiments)
setupWled(ipcMain)
// Plex as a music source (src/main/plex.js); the browser opens for signing in
setupPlex(ipcMain, {
  store: new (require('electron-store'))(),
  product: 'Platinum-MD',
  version: require('../../package.json').version,
  openExternal: url => shell.openExternal(url)
})

// Auto-updates from GitHub Releases (src/main/updater.js)
app.on('ready', () => setupUpdater(() => mainWindow))
