'use strict'
// Hi-MD Direct USB on macOS, part 1: a small helper that runs as root.
//
// macOS only lets root take a USB device away from its mass-storage driver,
// which Direct USB needs. Rather than run the whole app as root, the app
// starts this helper once with the standard administrator prompt
// (src/main/himd-helper.js), and the renderer relays raw USB transfers through
// it (src/renderer/netmd/engines/usb-proxy.js). All Hi-MD logic stays in the
// app; this file only:
//   - opens Sony Hi-MD devices (himd-js's own device list) and nothing else,
//   - relays claim/release, bulk and control transfers, clear-halt, reset, close,
//   - never reads or writes files apart from its one-time config file.
// It talks over a Unix socket only the user can open, every connection must
// present a one-time token, and it exits when the app goes away.
//
//   ELECTRON_RUN_AS_NODE=1 <electron> himd-usb-helper.js <config.json>
// config.json (0600, deleted once read): { socketPath, token, uid, gid, parentPid }

const fs = require('fs')
const net = require('net')

const configPath = process.argv[2]
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
try { fs.unlinkSync(configPath) } catch (error) {}

const { usb, WebUSBDevice } = require('usb')
const { DevicesIds } = require('himd-js')

const log = (...args) => { if (process.env.PMD_HELPER_DEBUG) console.error('[himd-helper]', ...args) }

// ---- Framing: [u32 header length][JSON header][u32 body length][body] ----
function encode (header, body = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(header))
  const head = Buffer.alloc(4)
  head.writeUInt32LE(json.length, 0)
  const bodyLength = Buffer.alloc(4)
  bodyLength.writeUInt32LE(body.length, 0)
  return Buffer.concat([head, json, bodyLength, body])
}

function decoder (onMessage) {
  let pending = Buffer.alloc(0)
  return chunk => {
    pending = Buffer.concat([pending, chunk])
    for (;;) {
      if (pending.length < 4) return
      const headerLength = pending.readUInt32LE(0)
      if (pending.length < 4 + headerLength + 4) return
      const bodyLength = pending.readUInt32LE(4 + headerLength)
      const total = 4 + headerLength + 4 + bodyLength
      if (pending.length < total) return
      const header = JSON.parse(pending.subarray(4, 4 + headerLength).toString())
      const body = pending.subarray(8 + headerLength, total)
      pending = pending.subarray(total)
      onMessage(header, body)
    }
  }
}

// ---- The one device we may hold ----
let device = null

function isHiMd (legacy) {
  const { idVendor, idProduct } = legacy.deviceDescriptor
  return DevicesIds.some(({ vendorId, deviceId }) => vendorId === idVendor && deviceId === idProduct)
}

function describe (webusb) {
  const configuration = webusb.configuration
  return {
    vendorId: webusb.vendorId,
    productId: webusb.productId,
    productName: webusb.productName || '',
    configuration: configuration && {
      configurationValue: configuration.configurationValue,
      interfaces: configuration.interfaces.map(iface => ({
        interfaceNumber: iface.interfaceNumber,
        alternate: {
          endpoints: iface.alternate.endpoints.map(e => ({ endpointNumber: e.endpointNumber, direction: e.direction, type: e.type, packetSize: e.packetSize }))
        }
      }))
    }
  }
}

async function openHiMd () {
  if (device) {
    try { await device.close() } catch (error) {}
    device = null
  }
  const legacy = usb.getDeviceList().find(isHiMd)
  if (!legacy) throw new Error('No Hi-MD USB device found. Connect the recorder with a Hi-MD disc in it.')
  // As root, libusb can take the device from the macOS mass-storage driver
  legacy.open()
  try {
    for (const iface of legacy.interfaces) {
      try { if (iface.isKernelDriverActive()) iface.detachKernelDriver() } catch (error) { log('detach', error.message) }
    }
  } finally {
    legacy.close()
  }
  device = await WebUSBDevice.createInstance(legacy)
  await device.open()
  return describe(device)
}

function requireDevice () {
  if (!device) throw new Error('No Hi-MD device is open')
  return device
}

const toBuffer = view => view ? Buffer.from(view.buffer, view.byteOffset, view.byteLength) : Buffer.alloc(0)

const OPS = {
  async open () { return { result: await openHiMd() } },
  async claimInterface ({ number }) { await requireDevice().claimInterface(number); return {} },
  async releaseInterface ({ number }) { await requireDevice().releaseInterface(number); return {} },
  async reset () { await requireDevice().reset(); return {} },
  async clearHalt ({ direction, endpoint }) { await requireDevice().clearHalt(direction, endpoint); return {} },
  async transferOut ({ endpoint }, body) {
    const result = await requireDevice().transferOut(endpoint, body)
    return { result: { status: result.status, bytesWritten: result.bytesWritten } }
  },
  async transferIn ({ endpoint, length }) {
    const result = await requireDevice().transferIn(endpoint, length)
    return { result: { status: result.status }, body: toBuffer(result.data) }
  },
  async controlTransferIn ({ setup, length }) {
    const result = await requireDevice().controlTransferIn(setup, length)
    return { result: { status: result.status }, body: toBuffer(result.data) }
  },
  async close () {
    if (device) { try { await device.close() } catch (error) {} }
    device = null
    return {}
  }
}

// ---- Socket server ----
let clients = 0
const server = net.createServer(socket => {
  let authed = false
  // One request at a time per connection keeps transfers in order
  let chain = Promise.resolve()
  socket.on('data', decoder((header, body) => {
    chain = chain.then(async () => {
      if (!authed) {
        if (header.op === 'auth' && header.token === config.token) {
          authed = true
          clients++
          socket.write(encode({ id: header.id, ok: true }))
        } else {
          socket.destroy()
        }
        return
      }
      const op = OPS[header.op]
      try {
        if (!op) throw new Error('Unknown operation ' + header.op)
        const { result, body: out } = await op(header.args || {}, body)
        socket.write(encode({ id: header.id, ok: true, result }, out))
      } catch (error) {
        socket.write(encode({ id: header.id, ok: false, error: (error && error.message) || String(error) }))
      }
    })
  }))
  socket.on('error', () => {})
  socket.on('close', () => {
    // Only the app's (authenticated) connection keeps us alive; a stray
    // connection with a wrong token is just dropped
    if (!authed) return
    clients--
    if (clients === 0) shutdown()
  })
})

function shutdown () {
  Promise.resolve(OPS.close()).finally(() => {
    try { fs.unlinkSync(config.socketPath) } catch (error) {}
    process.exit(0)
  })
}

try { fs.unlinkSync(config.socketPath) } catch (error) {}
server.listen(config.socketPath, () => {
  // Only the user who started us may connect
  fs.chownSync(config.socketPath, config.uid, config.gid)
  fs.chmodSync(config.socketPath, 0o600)
  log('listening on', config.socketPath)
})

// Leave if the app goes away without connecting or closing cleanly
setInterval(() => {
  try { process.kill(config.parentPid, 0) } catch (error) { shutdown() }
}, 2000).unref()
// And if nobody connects within a minute of starting
setTimeout(() => { if (clients === 0) shutdown() }, 60000).unref()
