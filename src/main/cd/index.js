// Audio CDs as a source: find discs, look them up on MusicBrainz, and read
// tracks to WAV for the normal transfer pipeline. Runs in the main process;
// the renderer talks to it over the cd-* IPC channels registered by setupCd().
//
// MusicBrainz is free and needs no key, but asks every client to identify
// itself with a User-Agent and keep to about one request a second.
const fs = require('fs')
const { createBackend, SECTOR_BYTES } = require('./backends')
const { discId, tocParam, tocFromTracks, parseLookup } = require('./discid')

const MB_API = 'https://musicbrainz.org/ws/2'
const COVER_API = 'https://coverartarchive.org'

function createCdService ({ backend = createBackend(), userAgent, fetchImpl = global.fetch } = {}) {
  let lastRequest = 0

  // One request a second, retrying when the server says it's busy
  async function mbFetch (url, attempt = 0) {
    const wait = lastRequest + 1100 - Date.now()
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    lastRequest = Date.now()
    const response = await fetchImpl(url, { headers: { 'User-Agent': userAgent, Accept: 'application/json' } })
    if ((response.status === 503 || response.status === 429) && attempt < 3) {
      await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
      return mbFetch(url, attempt + 1)
    }
    return response
  }

  // Each drive holding an audio CD, with its track layout and disc ID
  async function listDiscs () {
    if (!backend) return []
    const discs = []
    for (const drive of await backend.listDrives()) {
      try {
        const { tracks, leadoutLba } = await backend.readToc(drive.id)
        const toc = tocFromTracks(tracks, leadoutLba)
        if (!toc) continue
        const audio = tracks.filter(track => track.audio)
        discs.push({
          drive: drive.id,
          name: drive.name,
          discId: discId(toc),
          toc,
          tracks: audio.map(track => {
            const next = tracks.find(t => t.number === track.number + 1)
            // An audio track ends where the next starts; before a data track,
            // the gap between sessions isn't audio
            const end = next ? (next.audio ? next.lba : next.lba - 11400) : leadoutLba
            const sectors = end - track.lba
            return {
              number: track.number,
              lba: track.lba,
              sectors,
              seconds: sectors / 75,
              file: backend.kind === 'files' ? backend.trackFile(drive.id, track.number) : null
            }
          })
        })
      } catch (error) {
        console.warn('[cd] could not read', drive.id, error.message)
      }
    }
    return discs
  }

  // Releases containing this disc; a fuzzy match by track lengths when the
  // exact disc ID isn't known
  async function lookup (disc) {
    const url = `${MB_API}/discid/${encodeURIComponent(disc.discId)}?toc=${tocParam(disc.toc)}&inc=artists+recordings+release-groups&cdstubs=no&fmt=json`
    const response = await mbFetch(url)
    if (response.status === 404) return []
    if (!response.ok) throw new Error(`MusicBrainz returned ${response.status}`)
    return parseLookup(await response.json(), disc.discId)
  }

  // This edition's front cover, or else the album's (the release group's),
  // since many editions have no scan of their own
  async function cover ({ id, cover: hasOwn, releaseGroup }) {
    const urls = []
    if (hasOwn) urls.push(`${COVER_API}/release/${id}/front-500`)
    if (releaseGroup) urls.push(`${COVER_API}/release-group/${releaseGroup}/front-500`)
    for (const url of urls) {
      const response = await fetchImpl(url, { headers: { 'User-Agent': userAgent } })
      if (response.ok) return { data: Buffer.from(await response.arrayBuffer()), type: response.headers.get('content-type') || 'image/jpeg' }
    }
    return null
  }

  // Read one track to a WAV file. Read errors are retried, then sector by
  // sector; a sector that still won't read becomes silence and is counted.
  async function rip ({ drive, lba, sectors, out }, onProgress = () => {}) {
    const reader = backend.open(drive)
    const fd = fs.openSync(out, 'w')
    let unreadable = 0
    try {
      fs.writeSync(fd, wavHeader(sectors * SECTOR_BYTES))
      const chunk = reader.maxSectors || 20
      for (let done = 0; done < sectors;) {
        const count = Math.min(chunk, sectors - done)
        let data
        try {
          data = await readWithRetry(reader, lba + done, count)
        } catch (error) {
          data = Buffer.alloc(count * SECTOR_BYTES)
          for (let i = 0; i < count; i++) {
            try {
              (await readWithRetry(reader, lba + done + i, 1)).copy(data, i * SECTOR_BYTES)
            } catch (sectorError) {
              unreadable++
            }
          }
        }
        fs.writeSync(fd, data)
        done += count
        onProgress(Math.floor((done / sectors) * 100))
      }
    } finally {
      fs.closeSync(fd)
      reader.close()
    }
    return { unreadable }
  }

  return { listDiscs, lookup, cover, rip, available: Boolean(backend) }
}

async function readWithRetry (reader, lba, count, attempts = 3) {
  let lastError
  for (let i = 0; i < attempts; i++) {
    try {
      return await reader.read(lba, count)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

// 44.1 kHz, 16-bit, stereo: CD audio exactly as read
function wavHeader (dataBytes) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(2, 22)
  header.writeUInt32LE(44100, 24)
  header.writeUInt32LE(44100 * 4, 28)
  header.writeUInt16LE(4, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataBytes, 40)
  return header
}

// IPC for the renderer. Lookups and cover art are off when the user has
// turned MusicBrainz off in Settings (cdLookup).
function setupCd (ipcMain, { userAgent, lookupsEnabled }) {
  let service = null
  const getService = () => {
    if (!service) {
      try {
        service = createCdService({ userAgent })
      } catch (error) {
        console.warn('[cd] CD support unavailable:', error.message)
        service = { listDiscs: async () => [], available: false }
      }
    }
    return service
  }
  ipcMain.handle('cd-list', () => getService().listDiscs())
  ipcMain.handle('cd-lookup', (_event, disc) => lookupsEnabled() ? getService().lookup(disc) : [])
  ipcMain.handle('cd-cover', (_event, release) => lookupsEnabled() ? getService().cover(release).catch(() => null) : null)
  ipcMain.handle('cd-rip', (event, job) => getService().rip(job, percent => {
    if (!event.sender.isDestroyed()) event.sender.send('cd-rip-progress', { out: job.out, percent })
  }))
}

module.exports = { createCdService, setupCd, wavHeader }
