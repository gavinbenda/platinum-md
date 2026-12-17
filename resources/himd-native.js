'use strict'
const { spawn, execFile } = require('child_process')
const path = require('path')
const assert = require('assert')

const binary = process.type === 'renderer'
  ? (process.env.NODE_ENV === 'development' ? path.resolve('resources/mac/bin/himd-usb') : path.join(process.resourcesPath, 'bin/himd-usb'))
  : __dirname.includes('.asar/')
    ? path.join(__dirname, '../../bin/himd-usb')
    : path.join(__dirname, 'mac/bin/himd-usb')

module.exports = async function openNative (productId, productName) {
  const child = spawn(binary, [String(productId)])
  let diagnostic = ''
  child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-2048) })
  child.on('error', error => { diagnostic = error.message })
  child.stdin.on('error', () => {}) // stdout also reaches EOF on worker exit
  const closed = new Promise(resolve => child.once('close', resolve))
  const source = child.stdout[Symbol.asyncIterator]()
  let pending = Buffer.alloc(0)
  async function take (length) {
    while (pending.length < length) {
      const { value, done } = await source.next()
      if (done) {
        await closed
        throw new Error(diagnostic.trim() || 'Hi-MD USB connection closed unexpectedly.')
      }
      pending = Buffer.concat([pending, value])
    }
    const data = pending.subarray(0, length)
    pending = pending.subarray(length)
    return data
  }

  async function close () {
    child.stdin.end()
    await closed
  }

  // The socket helper serializes requests. Match the native worker's
  // two-word header and limit before allocating or writing anything.
  async function op (code, length = 0, body) {
    assert(Number.isInteger(length) && length >= 0 && length <= 4 * 1024 * 1024)
    const header = Buffer.alloc(8)
    header.writeUInt32LE(code)
    header.writeUInt32LE(length, 4)
    child.stdin.write(body ? Buffer.concat([header, body]) : header)
    const reply = await take(8)
    const status = reply.readUInt32LE()
    const count = reply.readUInt32LE(4)
    assert(count <= length)
    const raw = code === 1 || code === 3 ? await take(count) : Buffer.alloc(0)
    if (status === 2) throw new Error('Hi-MD USB transfer timed out.')
    if ((status && code !== 1 && code !== 3) || (code === 2 && count !== length)) {
      throw new Error('Hi-MD USB transfer failed.')
    }
    // node-mass-storage reads data.buffer directly. Never expose the
    // framing header, an adjacent reply or the rest of a pooled buffer.
    return { status: status ? 'stall' : 'ok', bytesWritten: count, data: new DataView(Uint8Array.from(raw).buffer) }
  }

  const header = await take(8).catch(async error => { await close(); throw error })
  const endpoints = ['in', 'out'].map((direction, i) => ({
    direction, type: 'bulk', endpointNumber: header.readUInt32LE(i * 4)
  }))
  return {
    vendorId: 0x054c,
    productId,
    productName,
    configuration: { configurationValue: 1, interfaces: [{ interfaceNumber: 0, alternate: { endpoints } }] },
    claimInterface: async number => assert.strictEqual(number, 0),
    releaseInterface: async number => assert.strictEqual(number, 0),
    reset: () => op(4),
    controlTransferIn: async ({ request }) => {
      assert(request === 254 || request === 255)
      return request === 254 ? op(3, 1) : op(4)
    },
    clearHalt: async (direction, endpoint) => {
      assert(endpoints.some(e => e.direction === direction && e.endpointNumber === endpoint))
      await op(direction === 'in' ? 5 : 6)
    },
    transferIn: async (endpoint, length) => {
      assert.strictEqual(endpoint, endpoints[0].endpointNumber)
      return op(1, length)
    },
    transferOut: async (endpoint, data) => {
      assert.strictEqual(endpoint, endpoints[1].endpointNumber)
      return op(2, data.length, data)
    },
    close
  }
}

// Only unmount the disk below the selected USB service. Never force it.
const run = require('util').promisify(execFile)
module.exports.unmount = async productId => {
  try {
    await run(binary, [String(productId), '--unmount'])
  } catch (error) {
    if (error.code === 3) {
      if (/\/(mds|mds_stores|mdworker\w*)\)/.test(error.stderr)) throw new Error('Spotlight is using the Hi-MD drive.')
      throw new Error('Close files on the Hi-MD drive and retry Direct USB.')
    }
    throw error
  }
}

module.exports.ready = async productId => {
  try {
    await run(binary, [String(productId), '--ready'], { timeout: 2500 })
    return true
  } catch (error) {
    if (error.code === 2 || error.code === 1) return false
    throw error
  }
}
