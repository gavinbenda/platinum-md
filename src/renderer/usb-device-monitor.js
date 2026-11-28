// Drop-in replacement for usb-detection using the N-API based `usb` package.
// usb-detection uses non-context-aware native bindings that fail in Electron 12+.
import { usb, getDeviceList } from 'usb'
import EventEmitter from 'events'

class UsbDeviceMonitor extends EventEmitter {
  // Safe to call more than once: it used to add another pair of listeners on
  // every call (Settings > Help called it too), so one plug-in fired several
  // connection attempts at the same recorder at once.
  startMonitoring () {
    if (this._monitoring) return
    this._monitoring = true
    this._onAttach = device => this.emit('add', this._deviceInfo(device))
    this._onDetach = device => this.emit('remove', this._deviceInfo(device))
    usb.on('attach', this._onAttach)
    usb.on('detach', this._onDetach)
  }

  find (callback) {
    return new Promise((resolve, reject) => {
      try {
        const devices = getDeviceList().map(d => this._deviceInfo(d))
        if (typeof callback === 'function') {
          callback(null, devices)
        }
        resolve(devices)
      } catch (err) {
        if (typeof callback === 'function') {
          callback(err)
        }
        reject(err)
      }
    })
  }

  _deviceInfo (device) {
    const desc = device.deviceDescriptor || {}
    return {
      vendorId: desc.idVendor,
      productId: desc.idProduct,
      deviceName: '',
      manufacturer: '',
      serialNumber: ''
    }
  }

  stopMonitoring () {
    if (!this._monitoring) return
    usb.removeListener('attach', this._onAttach)
    usb.removeListener('detach', this._onDetach)
    this._monitoring = false
  }
}

export default new UsbDeviceMonitor()
