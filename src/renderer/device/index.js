// The app's one recorder orchestrator (./orchestrator.js), connected to the
// real engines, USB plug events, the window and the settings. Components read
// device.state and call device.run(); nothing else talks to an engine.
import Vue from 'vue'
import bus from '@/bus'
import { directReady, authorizeDirect } from '@/netmd/engines/himdJsEngine'
import { getEngine } from '@/netmd/engines'
import { identifyDevice } from '@/deviceIDs'
import usbDetect from '@/usb-device-monitor'
import { history } from '@/history'
import { parseTime } from '@/tracklist'
const { createOrchestrator, STATUS, LockedError } = require('./orchestrator')
const { findHiMdVolume, isHiMdRoot } = require('../himd-volume')
const Store = require('electron-store')
const store = new Store()

// The linux-minidisc engine (netmdcli) is no longer offered: its bundled macOS
// binary is Intel-only and it lacks what the orchestrator relies on (disc
// checks, abandoning a stuck command, groups). Anyone who chose it moves to
// netmd-js. The engine's code stays in netmd/engines.
if (store.get('mdEngine') === 'linux-minidisc') store.set('mdEngine', 'netmd-js')

function engineSettings () {
  return {
    mode: store.get('mode', 'md'),
    mdEngine: store.get('mdEngine', 'netmd-js'),
    himdPath: store.get('himdPath', ''),
    himdAccessMode: store.get('himdAccessMode', 'filesystem')
  }
}

let settings = engineSettings()
const engineFor = (s, volume) => getEngine(s.mode, s.mdEngine, volume || s.himdPath, s.himdAccessMode)

// Known recorders on USB right now
function recorders () {
  try {
    return require('usb').getDeviceList()
      .map(device => identifyDevice(device.deviceDescriptor.idVendor, device.deviceDescriptor.idProduct))
      .filter(Boolean)
      .map(known => ({ mode: known.mode, name: known.name }))
  } catch (error) {
    return []
  }
}

const device = createOrchestrator({
  engine: volume => engineFor(settings, volume),
  mountedMode: () => settings.mode === 'himd' && settings.himdAccessMode === 'filesystem',
  directMode: () => settings.mode === 'himd' && settings.himdAccessMode === 'direct' && process.platform === 'darwin',
  directReady,
  authorizeDirect,
  findVolume: () => findHiMdVolume(settings.himdPath),
  volumeReady: isHiMdRoot,
  mode: () => settings.mode,
  recorders,
  observe: Vue.observable,
  record: (type, details) => history().record(type, details)
})

// A change refused because the disc is locked shows one explanation, however
// it was started (DiscLockedModal.vue)
const runOnRecorder = device.run
device.run = (label, work, options) => runOnRecorder(label, work, options).catch(error => {
  if (error instanceof LockedError) bus.$emit('disc-locked', { action: label })
  throw error
})

// True (and the explanation shown) when the listed disc is locked; for
// checking before asking for a confirmation or a new title
function discLocked () {
  const locked = !!(device.state.disc && device.state.disc.info.writeProtected)
  if (locked) bus.$emit('disc-locked', {})
  return locked
}

// Other parts of the app follow the recorder through the bus: the header shows
// its name, the file panel checks free space before a transfer
const ONLINE = [STATUS.READY, STATUS.NO_DISC, STATUS.WORKING, STATUS.TRANSFERRING]
const watcher = new Vue()
watcher.$watch(() => [device.state.status, device.state.recorder && device.state.recorder.name, device.state.disc], () => {
  const { status, recorder, disc } = device.state
  const online = ONLINE.includes(status)
  const name = online && recorder ? recorder.name : ''
  bus.$emit('netmd-status', { deviceName: name })
  bus.$emit('netmd-status', { discFreeSeconds: online && disc && settings.mode === 'md' ? parseTime(disc.info.availableTime) : null })
  // History stamps each entry with the recorder and disc in use
  history().setContext({ device: name, disc: disc ? (disc.info.title || '').trim() : '' })
})

// A recorder in the other mode (the MZ-RH1 is a NetMD device with an MD disc
// and a Hi-MD one with a Hi-MD disc): switch the app to match. The settings
// window owns the setting, so it makes the change (and the reconnect).
watcher.$watch(() => device.state.status === STATUS.WRONG_MODE && device.state.recorder && device.state.recorder.mode, mode => {
  if (!mode) return
  history().record('mode', { device: device.state.recorder.name, mode: mode === 'himd' ? 'Hi-MD' : 'MD', ok: true })
  bus.$emit('device-mode', { mode })
})

let started = false
function start () {
  if (started) return
  started = true
  usbDetect.startMonitoring()
  // USB release can report detach and attach in quick succession. Read
  // the final list once and ignore unrelated peripherals entirely.
  let usbTimer
  const changed = ({ vendorId, productId }) => {
    if (!identifyDevice(vendorId, productId)) return
    clearTimeout(usbTimer)
    usbTimer = setTimeout(() => device.usbChanged(), settings.mode === 'himd' ? 600 : 300)
  }
  usbDetect.on('add', changed)
  usbDetect.on('remove', changed)
  // The user may have swapped the disc while away from the window
  window.addEventListener('focus', () => device.checkDisc())
  // Only settings that change which recorder or engine to use reconnect
  bus.$on('config-update', () => {
    const next = engineSettings()
    if (JSON.stringify(next) === JSON.stringify(settings)) return
    const previous = engineFor(settings)
    const sameMode = settings.mode === next.mode
    const unchanged = next.mode === 'md'
      ? next.mdEngine === settings.mdEngine
      : next.himdAccessMode === settings.himdAccessMode && (next.himdAccessMode === 'direct' || next.himdPath === settings.himdPath)
    settings = next
    if (sameMode && unchanged) return
    device.reconfigure(previous)
  })
  // Tearing the window down with the recorder open aborts it (libusb asserts
  // in its close), so before closing or reloading main asks for it to be
  // released (src/main/index.js releaseRecorder) and waits
  const { ipcRenderer } = require('electron')
  const { finishForClose } = require('./batch')
  ipcRenderer.on('app-closing', async (_event, forUpdate) => {
    try {
      // A restart must never request cancellation, even between tracks.
      if (forUpdate && [STATUS.CONNECTING, STATUS.TRANSFERRING, STATUS.WORKING].includes(device.state.status)) {
        return ipcRenderer.send('app-closing-done', false)
      }
      const ready = await finishForClose(() => forUpdate ? false : ipcRenderer.invoke('confirm-stop-batch'))
      if (!ready) return ipcRenderer.send('app-closing-done', false)
      await device.close()
      usbDetect.stopMonitoring()
      ipcRenderer.send('app-closing-done', true)
    } catch (error) {
      console.error('Recorder release failed:', error)
      ipcRenderer.send('app-closing-done', false)
    }
  })
  ipcRenderer.send('recorder-ready')
  device.start()
}

export { device, start, STATUS, engineSettings, discLocked }
