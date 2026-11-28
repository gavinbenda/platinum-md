// Reading audio CDs on each platform. Every backend has:
//   listDrives()      -> [{ id, name }] drives holding an audio CD
//   readToc(id)       -> { tracks: [{ number, lba, audio }], leadoutLba }
// and either
//   trackFile(id, n)  -> a file the OS already exposes for track n (macOS)
// or
//   open(id)          -> { read(lba, count) -> Promise<Buffer>, close() }
//                        raw CD audio: 2352 bytes a sector, 16-bit little-endian stereo
//
// LBAs here are logical block addresses (the first track usually starts at 0);
// MusicBrainz counts from 150, which discid.js adds.
const fs = require('fs')
const path = require('path')
const { parsePlist } = require('./plist')

const SECTOR_BYTES = 2352

// ---- macOS -----------------------------------------------------------------
// macOS mounts an audio CD as a volume of "N Audio Track.aiff" files with a
// hidden .TOC.plist. Its block numbers include the 150-sector pregap.
function macBackend () {
  const volumesDir = '/Volumes'
  const volume = id => path.join(volumesDir, id)
  return {
    kind: 'files',
    async listDrives () {
      let names = []
      try { names = fs.readdirSync(volumesDir) } catch (error) { return [] }
      return names.filter(name => fs.existsSync(path.join(volume(name), '.TOC.plist'))).map(name => ({ id: name, name }))
    },
    async readToc (id) {
      return tocFromMacPlist(fs.readFileSync(path.join(volume(id), '.TOC.plist'), 'utf8'))
    },
    trackFile (id, number) {
      const files = fs.readdirSync(volume(id)).filter(name => /\.aiff?$/i.test(name) && !name.startsWith('.'))
      const match = files.find(name => parseInt(name, 10) === number)
      return match ? path.join(volume(id), match) : null
    }
  }
}

function tocFromMacPlist (xml) {
  const plist = parsePlist(xml)
  const sessions = (plist && plist.Sessions) || []
  const tracks = []
  for (const session of sessions) {
    for (const track of session['Track Array'] || []) {
      tracks.push({ number: track.Point, lba: track['Start Block'] - 150, audio: !track.Data })
    }
  }
  const last = sessions[sessions.length - 1]
  return { tracks: tracks.sort((a, b) => a.number - b.number), leadoutLba: last['Leadout Block'] - 150 }
}

// ---- Linux -----------------------------------------------------------------
// /dev/srN through the kernel's CD-ROM ioctls (linux/cdrom.h), via koffi.
// Desktop distributions give the logged-in user access to the drive.
function linuxBackend () {
  const koffi = require('koffi')
  const libc = koffi.load('libc.so.6')
  const open = libc.func('int open(const char *path, int flags)')
  const close = libc.func('int close(int fd)')
  // ioctl is variadic; one pointer argument is passed the same way on x64 and arm64
  const ioctl = libc.func('int ioctl(int fd, unsigned long request, void *arg)')
  const ioctlInt = libc.func('int ioctl(int fd, unsigned long request, long arg)')
  const O_NONBLOCK = 0o4000
  const CDROMREADTOCHDR = 0x5305
  const CDROMREADTOCENTRY = 0x5306
  const CDROMREADAUDIO = 0x530e
  const CDROM_DRIVE_STATUS = 0x5326
  const CDS_DISC_OK = 4
  const CDROM_LBA = 0x01
  const CDROM_LEADOUT = 0xaa

  const device = id => '/dev/' + id
  const withFd = (id, fn) => {
    const fd = open(device(id), O_NONBLOCK)
    if (fd < 0) throw new Error(`Can't open ${device(id)} (errno ${koffi.errno()})`)
    try { return fn(fd) } finally { close(fd) }
  }

  function tocEntry (fd, number) {
    const entry = Buffer.alloc(12)
    entry[0] = number
    entry[2] = CDROM_LBA
    if (ioctl(fd, CDROMREADTOCENTRY, entry) < 0) throw new Error('Could not read the CD contents')
    return { control: entry[1] >> 4, lba: entry.readInt32LE(4) }
  }

  return {
    kind: 'raw',
    async listDrives () {
      let names = []
      try { names = fs.readdirSync('/dev').filter(name => /^sr\d+$/.test(name)) } catch (error) { return [] }
      const drives = []
      for (const id of names) {
        try {
          const ok = withFd(id, fd => ioctlInt(fd, CDROM_DRIVE_STATUS, 0) === CDS_DISC_OK)
          if (!ok) continue
          const toc = await this.readToc(id)
          if (!toc.tracks.some(track => track.audio)) continue
          let model = ''
          try { model = fs.readFileSync(`/sys/block/${id}/device/model`, 'utf8').trim() } catch (error) {}
          drives.push({ id, name: model ? `${model} (${id})` : id })
        } catch (error) {
          // no access, or not ready: skip
        }
      }
      return drives
    },
    async readToc (id) {
      return withFd(id, fd => {
        const header = Buffer.alloc(2)
        if (ioctl(fd, CDROMREADTOCHDR, header) < 0) throw new Error('No disc')
        const tracks = []
        for (let number = header[0]; number <= header[1]; number++) {
          const { control, lba } = tocEntry(fd, number)
          tracks.push({ number, lba, audio: (control & 0x04) === 0 })
        }
        return { tracks, leadoutLba: tocEntry(fd, CDROM_LEADOUT).lba }
      })
    },
    open (id) {
      const fd = open(device(id), O_NONBLOCK)
      if (fd < 0) throw new Error(`Can't open ${device(id)} (errno ${koffi.errno()})`)
      const maxFrames = 75
      const native = koffi.alloc('uint8_t', maxFrames * SECTOR_BYTES)
      const request = Buffer.alloc(24) // struct cdrom_read_audio on 64-bit
      request.writeBigUInt64LE(BigInt(koffi.address(native)), 16)
      return {
        read (lba, count) {
          return new Promise((resolve, reject) => {
            request.writeInt32LE(lba, 0)
            request[4] = CDROM_LBA
            request.writeInt32LE(count, 8)
            ioctl.async(fd, CDROMREADAUDIO, request, (error, result) => {
              if (error) return reject(error)
              if (result < 0) return reject(new Error(`Read error at sector ${lba} (errno ${koffi.errno()})`))
              resolve(Buffer.from(koffi.view(native, count * SECTOR_BYTES)))
            })
          })
        },
        maxSectors: maxFrames,
        close () { close(fd); koffi.free(native) }
      }
    }
  }
}

// ---- Windows ---------------------------------------------------------------
// \\.\D: through DeviceIoControl (ntddcdrm.h), via koffi.
function windowsBackend () {
  const koffi = require('koffi')
  const kernel32 = koffi.load('kernel32.dll')
  const GetLogicalDrives = kernel32.func('uint32_t __stdcall GetLogicalDrives()')
  const GetDriveTypeW = kernel32.func('uint32_t __stdcall GetDriveTypeW(const char16_t *root)')
  const CreateFileW = kernel32.func('void * __stdcall CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t creation, uint32_t flags, void *template)')
  const DeviceIoControl = kernel32.func('int __stdcall DeviceIoControl(void *device, uint32_t code, void *inBuf, uint32_t inSize, void *outBuf, uint32_t outSize, uint32_t *returned, void *overlapped)')
  const CloseHandle = kernel32.func('int __stdcall CloseHandle(void *handle)')
  const GetLastError = kernel32.func('uint32_t __stdcall GetLastError()')
  const DRIVE_CDROM = 5
  const GENERIC_READ = 0x80000000
  const FILE_SHARE_READ_WRITE = 3
  const OPEN_EXISTING = 3
  const IOCTL_CDROM_READ_TOC = 0x24000
  const IOCTL_CDROM_RAW_READ = 0x2403e
  const CDDA = 2

  // INVALID_HANDLE_VALUE is (HANDLE)-1
  const isInvalid = handle => {
    if (!handle) return true
    const address = BigInt(koffi.address(handle))
    return address === 0n || address === 0xffffffffffffffffn
  }
  const openDrive = letter => {
    const handle = CreateFileW(`\\\\.\\${letter}:`, GENERIC_READ, FILE_SHARE_READ_WRITE, null, OPEN_EXISTING, 0, null)
    if (isInvalid(handle)) throw new Error(`Can't open drive ${letter}: (error ${GetLastError()})`)
    return handle
  }

  function readToc (letter) {
    const handle = openDrive(letter)
    try {
      const toc = Buffer.alloc(804)
      const returned = Buffer.alloc(4)
      if (!DeviceIoControl(handle, IOCTL_CDROM_READ_TOC, null, 0, toc, toc.length, returned, null)) {
        throw new Error('No disc')
      }
      const first = toc[2]
      const last = toc[3]
      const tracks = []
      let leadoutLba = 0
      for (let i = 0; i <= last - first + 1; i++) {
        const at = 4 + i * 8
        const control = toc[at + 1] & 0x0f
        const number = toc[at + 2]
        const lba = (toc[at + 5] * 60 + toc[at + 6]) * 75 + toc[at + 7] - 150
        if (number === 0xaa) leadoutLba = lba
        else tracks.push({ number, lba, audio: (control & 0x04) === 0 })
      }
      return { tracks, leadoutLba }
    } finally {
      CloseHandle(handle)
    }
  }

  return {
    kind: 'raw',
    async listDrives () {
      const mask = GetLogicalDrives()
      const drives = []
      for (let i = 0; i < 26; i++) {
        if (!(mask & (1 << i))) continue
        const letter = String.fromCharCode(65 + i)
        if (GetDriveTypeW(`${letter}:\\`) !== DRIVE_CDROM) continue
        try {
          const toc = readToc(letter)
          if (toc.tracks.some(track => track.audio)) drives.push({ id: letter, name: `Audio CD (${letter}:)` })
        } catch (error) {
          // empty drive
        }
      }
      return drives
    },
    async readToc (letter) {
      return readToc(letter)
    },
    open (letter) {
      const handle = openDrive(letter)
      const maxSectors = 20 // keeps each request under the common 64 KB limit
      const request = Buffer.alloc(16) // RAW_READ_INFO
      const returned = Buffer.alloc(4)
      return {
        read (lba, count) {
          return new Promise((resolve, reject) => {
            const out = Buffer.alloc(count * SECTOR_BYTES)
            request.writeBigInt64LE(BigInt(lba) * 2048n, 0)
            request.writeUInt32LE(count, 8)
            request.writeUInt32LE(CDDA, 12)
            DeviceIoControl.async(handle, IOCTL_CDROM_RAW_READ, request, 16, out, out.length, returned, null, (error, ok) => {
              if (error) return reject(error)
              if (!ok) return reject(new Error(`Read error at sector ${lba} (error ${GetLastError()})`))
              resolve(out)
            })
          })
        },
        maxSectors,
        close () { CloseHandle(handle) }
      }
    }
  }
}

// ---- Development stand-in --------------------------------------------------
// PMD_FAKE_CD=<folder of 44.1 kHz 16-bit stereo WAVs> presents the folder as an
// audio CD through the same raw-read path Windows and Linux use.
function fakeBackend (folder) {
  const files = () => fs.readdirSync(folder).filter(name => /\.wav$/i.test(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  // PCM byte count from the header (the 'data' chunk sits within the first 4 KB)
  const pcmBytes = file => {
    const fd = fs.openSync(path.join(folder, file), 'r')
    const head = Buffer.alloc(4096)
    try { fs.readSync(fd, head, 0, head.length, 0) } finally { fs.closeSync(fd) }
    const at = head.indexOf('data')
    return head.readUInt32LE(at + 4)
  }
  function layout () {
    let lba = 0
    const tracks = files().map((file, i) => {
      const sectors = Math.ceil(pcmBytes(file) / SECTOR_BYTES)
      const track = { number: i + 1, lba, audio: true, file }
      lba += sectors
      return track
    })
    return { tracks, leadoutLba: lba }
  }
  return {
    kind: 'raw',
    async listDrives () { return files().length ? [{ id: 'fake', name: 'Test CD (' + path.basename(folder) + ')' }] : [] },
    async readToc () {
      const { tracks, leadoutLba } = layout()
      return { tracks: tracks.map(({ number, lba, audio }) => ({ number, lba, audio })), leadoutLba }
    },
    open () {
      // Read from the files on demand, so a full-length test disc needn't fit in memory
      const { tracks } = layout()
      const spans = tracks.map(track => {
        const file = path.join(folder, track.file)
        const fd = fs.openSync(file, 'r')
        const head = Buffer.alloc(4096)
        try { fs.readSync(fd, head, 0, head.length, 0) } finally { fs.closeSync(fd) }
        const at = head.indexOf('data')
        return { lba: track.lba, file, start: at + 8, bytes: head.readUInt32LE(at + 4) }
      })
      return {
        async read (lba, count) {
          await new Promise(resolve => setTimeout(resolve, 2)) // a little drive-like latency
          const out = Buffer.alloc(count * SECTOR_BYTES)
          for (const span of spans) {
            const from = Math.max(lba * SECTOR_BYTES, span.lba * SECTOR_BYTES)
            const to = Math.min((lba + count) * SECTOR_BYTES, span.lba * SECTOR_BYTES + span.bytes)
            if (to <= from) continue
            const fd = fs.openSync(span.file, 'r')
            try {
              fs.readSync(fd, out, from - lba * SECTOR_BYTES, to - from, span.start + from - span.lba * SECTOR_BYTES)
            } finally {
              fs.closeSync(fd)
            }
          }
          return out
        },
        maxSectors: 26,
        close () {}
      }
    }
  }
}

function createBackend (platform = process.platform, env = process.env) {
  if (env.PMD_FAKE_CD) return fakeBackend(env.PMD_FAKE_CD)
  if (platform === 'darwin') return macBackend()
  if (platform === 'linux') return linuxBackend()
  if (platform === 'win32') return windowsBackend()
  return null
}

module.exports = { createBackend, tocFromMacPlist, fakeBackend, SECTOR_BYTES }
