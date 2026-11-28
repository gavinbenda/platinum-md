// Hi-MD Direct USB on macOS, part 3: a stand-in USB device for himd-js whose
// transfers are carried out by the root helper (resources/himd-usb-helper.js).
// It implements just the WebUSB calls himd-js and node-mass-storage make:
// claim/release, bulk in/out, control in, clear-halt, reset, close, and the
// vendorId/productId/configuration they read. Plain CommonJS, tested in
// test/himd/usb-proxy.test.js against a fake helper.
const net = require('net')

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
      if (pending.length < 8 + headerLength) return
      const bodyLength = pending.readUInt32LE(4 + headerLength)
      const total = 8 + headerLength + bodyLength
      if (pending.length < total) return
      const header = JSON.parse(pending.subarray(4, 4 + headerLength).toString())
      const body = Buffer.from(pending.subarray(8 + headerLength, total))
      pending = pending.subarray(total)
      onMessage(header, body)
    }
  }
}

// One connection to the helper; requests are answered in order
function connectHelper ({ socketPath, token }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath)
    let nextId = 1
    const waiting = new Map()
    let closed = false
    const call = (op, args = {}, body) => new Promise((_resolve, _reject) => {
      if (closed) return _reject(new Error('The Hi-MD helper is no longer running'))
      const id = nextId++
      waiting.set(id, { resolveCall: _resolve, rejectCall: _reject })
      socket.write(encode({ id, op, args }, body))
    })
    socket.on('data', decoder((header, body) => {
      const pending = waiting.get(header.id)
      if (!pending) return
      waiting.delete(header.id)
      if (header.ok) pending.resolveCall({ result: header.result, body })
      else pending.rejectCall(new Error(header.error))
    }))
    const fail = error => {
      closed = true
      for (const { rejectCall } of waiting.values()) rejectCall(error)
      waiting.clear()
    }
    socket.on('error', error => { fail(error); reject(error) })
    socket.on('close', () => fail(new Error('The Hi-MD helper closed the connection')))
    socket.on('connect', () => {
      const id = nextId++
      waiting.set(id, {
        resolveCall: () => resolve({ call, close: () => socket.end(), get closed () { return closed } }),
        rejectCall: reject
      })
      socket.write(encode({ id, op: 'auth', token }))
    })
  })
}

const dataView = body => new DataView(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength))
const toBuffer = data => {
  if (Buffer.isBuffer(data)) return data
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  return Buffer.from(data)
}

class ProxyUSBDevice {
  constructor (client, info) {
    this.client = client
    this.vendorId = info.vendorId
    this.productId = info.productId
    this.productName = info.productName
    this.configuration = info.configuration
    this.opened = true
  }

  static async open (client) {
    const { result } = await client.call('open')
    return new ProxyUSBDevice(client, result)
  }

  async open () { /* opened by the helper */ }
  async selectConfiguration () { /* the helper keeps the active one */ }
  async claimInterface (number) { await this.client.call('claimInterface', { number }) }
  async releaseInterface (number) { await this.client.call('releaseInterface', { number }) }
  async reset () { await this.client.call('reset') }
  async clearHalt (direction, endpoint) { await this.client.call('clearHalt', { direction, endpoint }) }

  async transferOut (endpoint, data) {
    const { result } = await this.client.call('transferOut', { endpoint }, toBuffer(data))
    return result
  }

  async transferIn (endpoint, length) {
    const { result, body } = await this.client.call('transferIn', { endpoint, length })
    return { status: result.status, data: dataView(body) }
  }

  async controlTransferIn (setup, length) {
    const { result, body } = await this.client.call('controlTransferIn', { setup, length })
    return { status: result.status, data: dataView(body) }
  }

  async close () {
    this.opened = false
    await this.client.call('close').catch(() => {})
  }
}

module.exports = { connectHelper, ProxyUSBDevice, encode, decoder }
