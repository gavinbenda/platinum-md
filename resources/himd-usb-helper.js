'use strict'
// Hi-MD Direct USB on macOS, part 1: a small helper that runs as root.
//
// macOS only lets root take a USB device away from its mass-storage driver,
// which Direct USB needs. Rather than run the whole app as root, the app
// starts this helper once with the standard administrator prompt
// (src/main/himd-helper.js). The helper only unmounts a known recorder,
// detaches its driver, then reattaches on close. All transfers run as the
// logged-in user via the native reader.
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

const { usb } = require('usb')
const openNative = require('./himd-native')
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
  return idVendor === 0x054c && DevicesIds.some(({ vendorId, deviceId }) => vendorId === idVendor && deviceId === idProduct)
}

async function openHiMd () {
  if (device) {
    try { await device.close() } catch (error) {}
    device = null
  }
  const devices = usb.getDeviceList().filter(isHiMd)
  if (devices.length !== 1) throw new Error('Connect exactly one Sony Hi-MD recorder with a disc in it.')
  const { idProduct } = devices[0].deviceDescriptor
  const model = DevicesIds.find(d => d.vendorId === 0x054c && d.deviceId === idProduct)
  await openNative.unmount(idProduct)
  const recorder = devices[0]
  recorder.open()
  let detached = false
  const release = () => {
    try {
      if (detached) recorder.interface(0).attachKernelDriver()
    } finally {
      recorder.close()
    }
  }
  try {
    const iface = recorder.interface(0)
    if (iface.isKernelDriverActive()) {
      iface.detachKernelDriver()
      detached = true
    }
    device = { close: release }
    return { productId: idProduct, productName: model.name }
  } catch (error) {
    release()
    throw error
  }
}

const OPS = {
  async open () { return { result: await openHiMd() } },
  async close () {
    const current = device
    device = null
    if (current) current.close()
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
      const op = Object.prototype.hasOwnProperty.call(OPS, header.op) && OPS[header.op]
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
    if (clients === 0) chain.finally(shutdown)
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
