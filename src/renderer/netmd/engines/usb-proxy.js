// The root helper owns the driver handoff only. Open the native USB
// interface in the user's session, then release it before reattaching.
const openNative = require('../../../../resources/himd-native')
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

const ProxyUSBDevice = {
  async open (client) {
    const { result } = await client.call('open')
    try {
      const native = await openNative(result.productId, result.productName)
      return {
        ...native,
        opened: true,
        async close () {
          if (!this.opened) return
          this.opened = false
          try { await native.close() } finally { await client.call('close') }
        }
      }
    } catch (error) {
      await client.call('close').catch(() => {})
      throw error
    }
  }
}

module.exports = { connectHelper, ProxyUSBDevice, encode, decoder }
