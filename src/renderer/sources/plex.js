// Plex music libraries (src/main/plex.js does the requests; the token stays
// there). Browse servers > libraries > artists > albums; an album loads its
// tracks into the list, and each is downloaded as the original file just
// before conversion.
const path = require('path')
const store = () => new (require('electron-store'))()

async function call (channel, ...args) {
  const { ipcRenderer } = require('electron')
  const result = await ipcRenderer.invoke(channel, ...args)
  if (!result.ok) {
    const error = new Error(result.error)
    error.status = result.status
    throw error
  }
  return result.value
}

const UNTITLED = { server: 'Plex server', library: 'Music', artist: 'Unknown artist', album: 'Untitled album' }
const node = (kind, serverId, item, subtitle = '') => ({ kind, serverId, key: item.key || item.id, title: item.title || item.name || UNTITLED[kind], subtitle, thumb: item.thumb || null })
// eslint-disable-next-line no-control-regex
const safe = name => String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80)

function entry (serverId, track) {
  const container = track.container || 'audio'
  return {
    path: null,
    fileName: `${String(track.trackNo || 0).padStart(2, '0')} ${safe(track.title)}.${container}`,
    title: track.title || 'Untitled',
    artist: track.artist,
    albumArtist: track.albumArtist,
    album: track.album,
    year: track.year || '',
    trackNo: track.trackNo || 0,
    format: container,
    bitrate: track.bitrate ? track.bitrate + 'kbps' : '-',
    codec: (track.codec || container).toUpperCase(),
    time: track.seconds,
    no_metadata: track.title,
    _transferred: false,
    source: 'plex',
    ref: { serverId, partKey: track.partKey, size: track.size, key: track.key }
  }
}

module.exports = {
  id: 'plex',
  label: 'Plex',
  icon: 'fa-server',

  async available () {
    try {
      return (await call('plex-status')).signedIn
    } catch (error) {
      return false
    }
  },

  // Levels with only one choice (one server, one music library) are passed
  // through and returned in `trail`. The top opens the server used last,
  // unless `choose` asks for the list of servers.
  async browse (at = null, trail = [], { choose = false } = {}) {
    if (!at) {
      const servers = (await call('plex-servers')).filter(s => s.online)
      if (!servers.length) throw new Error('No Plex servers are online on your account.')
      const last = !choose && servers.find(s => s.id === store().get('plexServerId'))
      if (last || servers.length === 1) return this.browse(node('server', (last || servers[0]).id, last || servers[0]), trail)
      return { trail, items: servers.map(s => node('server', s.id, s, s.owned ? '' : 'Shared with you')) }
    }
    const here = [...trail, at]
    switch (at.kind) {
      case 'server': {
        store().set('plexServerId', at.serverId)
        const libraries = await call('plex-libraries', at.serverId)
        if (!libraries.length) throw new Error(`"${at.title}" has no music libraries.`)
        if (libraries.length === 1) return this.browse(node('library', at.serverId, libraries[0]), here)
        return { trail: here, items: libraries.map(l => node('library', at.serverId, l)) }
      }
      case 'library':
        return { trail: here, items: (await call('plex-artists', at.serverId, at.key)).map(a => node('artist', at.serverId, a)) }
      case 'artist':
        return { trail: here, items: (await call('plex-albums', at.serverId, at.key)).map(a => node('album', at.serverId, a, [a.year, a.tracks && a.tracks + ' tracks'].filter(Boolean).join(' · '))) }
      case 'album': {
        const tracks = (await call('plex-tracks', at.serverId, at.key)).filter(t => t.partKey)
        return { trail: here, tracks: tracks.map(t => entry(at.serverId, t)) }
      }
      default:
        throw new Error('Unknown Plex item: ' + at.kind)
    }
  },

  // Cover art for an item, as { data, type }, or null
  async art (at) {
    if (!at || !at.thumb) return null
    return call('plex-art', at.serverId, at.thumb).catch(() => null)
  },

  async fetch (file, ctx) {
    const { ipcRenderer } = require('electron')
    const { serverId, partKey, size, key } = file.ref
    const out = path.join(ctx.tempDir, `plex-${key}.${file.format}`)
    const label = `Downloading "${file.title}" from Plex`
    ctx.progress(label, 0)
    const onProgress = (_event, data) => { if (data.out === out) ctx.progress(label, data.percent) }
    ipcRenderer.on('plex-download-progress', onProgress)
    try {
      await call('plex-download', { serverId, partKey, out, size })
    } finally {
      ipcRenderer.removeListener('plex-download-progress', onProgress)
    }
    return out
  },

  // Account (Settings)
  status: () => call('plex-status'),
  async signIn ({ timeout = 300000 } = {}) {
    const { pinId } = await call('plex-login')
    const end = Date.now() + timeout
    while (Date.now() < end) {
      await new Promise(resolve => setTimeout(resolve, 2000))
      const result = await call('plex-login-check', pinId)
      if (result.token) return result.user
    }
    throw new Error('Signing in to Plex timed out. Try again.')
  },
  signOut: () => call('plex-logout')
}
