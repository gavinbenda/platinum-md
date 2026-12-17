const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const format = require('../../src/renderer/netmd/engines/himd-format')
const { findHiMdVolume } = require('../../src/renderer/himd-volume')

test('Hi-MD labels distinguish ATRAC3plus modes without relabelling other codecs', () => {
  assert.equal(format({ encoding: 'A3+', bitrate: 256 }), 'Hi-SP')
  assert.equal(format({ encoding: 'A3+', bitrate: 64 }), 'Hi-LP')
  assert.equal(format({ encoding: 'A3+', bitrate: 96 }), 'AT3+')
  assert.equal(format({ encoding: 'MP3', bitrate: 256 }), 'MP3')
  assert.equal(format({ encoding: 'AT3', bitrate: 132 }), 'LP2')
  assert.equal(format({ encoding: 'AT3', bitrate: 66 }), 'LP4')
  assert.equal(format({ encoding: 'AT3', bitrate: 105 }), 'AT3')
  assert.equal(format({ encoding: 'PCM' }), 'LPCM')
})

test('volume detection waits for matching files and avoids ambiguous mounts', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'himd-'))
  t.after(() => fs.rm(tmp, { recursive: true, force: true }))
  const drives = ['first', 'second'].map(name => path.join(tmp, name))
  const list = async () => drives
  const add = (i, file) => fs.writeFile(path.join(drives[i], 'HMDHIFI', file), '')
  for (let i = 0; i < 2; ++i) {
    await fs.mkdir(path.join(drives[i], 'HMDHIFI'), { recursive: true })
    await add(i, 'TRKIDX01.HMA')
    await add(i, 'MCLIST06.HMA')
    await add(i, 'atdata06.hma')
  }
  assert.equal(await findHiMdVolume('', list), null)
  await add(1, 'TRKIDX06.HMA')
  assert.equal(await findHiMdVolume(drives[0], list), drives[1])
  await add(0, 'TRKIDX06.HMA')
  assert.equal(await findHiMdVolume('', list), null)
  assert.equal(await findHiMdVolume(drives[1], list), drives[1])
})

test('macOS USB bridge maps mass storage commands and returns exactly the received bytes', async t => {
  const { EventEmitter } = require('node:events')
  const { PassThrough } = require('node:stream')
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough()
  })
  const header = (a, b) => {
    const buf = Buffer.alloc(8)
    buf.writeUInt32LE(a)
    buf.writeUInt32LE(b, 4)
    return buf
  }
  const commands = []
  child.stdin.on('data', packet => {
    commands.push(Array.from(packet))
    switch (packet.readUInt32LE()) {
      case 1:
        child.stdout.write(header(0, 2))
        child.stdout.write(Buffer.from([21, 22]))
        break
      case 2: child.stdout.write(header(0, 3)); break
      case 3: child.stdout.write(Buffer.concat([header(0, 1), Buffer.from([0])])); break
      default: child.stdout.write(header(0, 0))
    }
  })
  child.stdin.once('end', () => { child.stdout.end(); child.emit('close', 0) })
  t.mock.method(require('child_process'), 'spawn', (binary, args) => {
    assert.equal(path.basename(binary), 'himd-usb')
    assert.deepEqual(args, ['647'])
    child.stdout.write(header(1, 2))
    return child
  })
  const { ProxyUSBDevice } = require('../../src/renderer/netmd/engines/usb-proxy')
  const calls = []
  const client = {
    async call (op) {
      calls.push(op)
      if (op === 'close') assert.equal(child.stdin.writableEnded, true)
      return { result: { productId: 647, productName: 'RH1' } }
    }
  }
  const device = await ProxyUSBDevice.open(client)
  await device.claimInterface(0)
  await device.controlTransferIn({ request: 255 }, 1)
  assert.deepEqual(commands[0], Array.from(header(4, 0)))
  const lun = await device.controlTransferIn({ request: 254 }, 1)
  assert.equal(lun.data.getUint8(0), 0)
  const result = await device.transferIn(1, 512)
  assert.equal(result.data.byteLength, 2)
  // node-mass-storage consumes the backing buffer, ignoring view offsets.
  assert.deepEqual(Array.from(new Uint8Array(result.data.buffer)), [21, 22])
  assert.equal(result.data.getUint8(1), 22)
  assert.equal((await device.transferOut(2, Buffer.from([3, 4, 5]))).bytesWritten, 3)
  assert.deepEqual(commands[3].slice(8), [3, 4, 5])
  await assert.rejects(device.transferIn(2, 512))
  await assert.rejects(device.transferIn(1, 4194305))
  await assert.rejects(device.controlTransferIn({ request: 123 }))
  assert.equal(commands.length, 4)
  await device.close()
  await device.close()
  assert.deepEqual(calls, ['open', 'close'])
})

test('Hi-MD USB append waits for the FAT seek and leaves existing audio untouched', async () => {
  const { HiMD, UMSCHiMDFilesystem, BLOCK_SIZE } = require('himd-js')
  const { Chain } = require('nufatfs/dist/chained-structures')
  const { FatFSFileHandle } = require('nufatfs/dist/high-level')
  const openAppendStream = require('../../src/renderer/netmd/engines/himd-append')
  const written = []
  const block = index => ({
    length: BLOCK_SIZE,
    read: async () => new Uint8Array(BLOCK_SIZE),
    write: async () => written.push(index)
  })
  const chain = new Chain([block(0)], async () => [block(1)])
  const filesystem = new UMSCHiMDFilesystem({})
  filesystem.fatfs = {
    listDir: async () => [],
    open: async name => {
      assert.equal(name.toUpperCase(), '/HMDHIFI/ATDATA06.HMA')
      return new FatFSFileHandle({}, chain, true, {}, {})
    }
  }
  const disc = new HiMD(filesystem)
  disc.datanum = 6
  const stream = await openAppendStream(disc)
  assert.equal(chain.cursor, BLOCK_SIZE)
  await stream.atdata.write(new Uint8Array(BLOCK_SIZE))
  assert.deepEqual(written, [1])
  assert.equal(chain.cursor, 2 * BLOCK_SIZE)
})
