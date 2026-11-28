// Hi-MD Direct USB on macOS, part 2: starting the root helper
// (resources/himd-usb-helper.js) with the standard administrator prompt.
//
// The renderer asks for it over 'himd-helper-start' and gets back
// { socketPath, token } to connect to. One prompt per app session: the helper
// stays up while the renderer's connection is open and exits after.
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')

let starting = null
let current = null

function helperScriptPath (app) {
  // Packaged: inside app.asar (Electron's Node reads asar, and the usb module
  // resolves from there); development: the repo's resources folder
  const candidates = [
    path.join(app.getAppPath(), 'resources', 'himd-usb-helper.js'),
    path.join(app.getAppPath(), '..', '..', 'resources', 'himd-usb-helper.js'),
    path.join(process.cwd(), 'resources', 'himd-usb-helper.js')
  ]
  const found = candidates.find(candidate => fs.existsSync(candidate))
  if (!found) throw new Error('The Hi-MD helper is missing from this build')
  return found
}

// Single-quote for /bin/sh, then escape for the AppleScript string around it
const shQuote = value => "'" + String(value).replace(/'/g, "'\\''") + "'"
const asQuote = value => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

function waitForSocket (socketPath, timeoutMs) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const check = () => {
      try {
        if (fs.statSync(socketPath).isSocket()) return resolve()
      } catch (error) {}
      if (Date.now() - started > timeoutMs) return reject(new Error('The Hi-MD helper did not start'))
      setTimeout(check, 150)
    }
    check()
  })
}

async function startHelper (app) {
  if (process.platform !== 'darwin') throw new Error('The Hi-MD helper is only needed on macOS')
  if (current && fs.existsSync(current.socketPath)) return current

  // A short path: macOS limits Unix socket paths to 104 characters
  const dir = fs.mkdtempSync('/tmp/pmd-himd-')
  fs.chmodSync(dir, 0o700)
  const socketPath = path.join(dir, 's')
  const token = crypto.randomBytes(32).toString('hex')
  const configPath = path.join(dir, 'config.json')
  fs.writeFileSync(configPath, JSON.stringify({ socketPath, token, uid: os.userInfo().uid, gid: os.userInfo().gid, parentPid: process.pid }), { mode: 0o600 })

  // Electron's own binary runs the helper as plain Node. In development the
  // usb module is the one built for Electron, so this is the right runtime.
  const command = `ELECTRON_RUN_AS_NODE=1 ${shQuote(process.execPath)} ${shQuote(helperScriptPath(app))} ${shQuote(configPath)} >/dev/null 2>&1 &`
  const script = `do shell script "${asQuote(command)}" with administrator privileges with prompt "Platinum-MD needs your password to talk to the Hi-MD recorder directly over USB."`

  await new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-e', script], (error, _stdout, stderr) => {
      if (!error) return resolve()
      // -128: the user pressed Cancel
      reject(new Error(/-128/.test(String(stderr)) ? 'Cancelled: Direct USB on macOS needs your administrator password.' : 'Could not start the Hi-MD helper: ' + (stderr || error.message).trim()))
    })
  })
  await waitForSocket(socketPath, 15000)
  current = { socketPath, token }
  return current
}

function setupHiMdHelper (ipcMain, app) {
  ipcMain.handle('himd-helper-start', async () => {
    // Concurrent requests share one prompt
    if (!starting) starting = startHelper(app).finally(() => { starting = null })
    return starting
  })
}

module.exports = { setupHiMdHelper }
