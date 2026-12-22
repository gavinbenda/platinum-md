// Plex as a music source: sign in with a PIN in the browser, find the user's
// servers, browse music libraries, and download the original files (not a
// transcode) for the normal transfer pipeline. Runs in the main process; the
// renderer talks to it over the plex-* IPC channels registered by setupPlex().
//
// plex.tv (sign-in PIN, account, server list) goes through @lukehagar/plexjs.
// Its server-side models are written for films and TV and don't fit music
// (library items require fields artists don't have; children leave out the
// Media/Part file references), so the three music listings, cover art and the
// file download are plain requests to the server.
//
// The token is kept by the main process (electron-store) and never leaves it.
const fs = require('fs')
const crypto = require('crypto')
const { pipeline } = require('stream/promises')
const { PlexAPI } = require('@lukehagar/plexjs')
const { IncludeHttps, IncludeRelay, IncludeIPv6 } = require('@lukehagar/plexjs/sdk/models/operations')
const { ResponseValidationError, SDKError } = require('@lukehagar/plexjs/sdk/models/errors')

const AUTH_APP = 'https://app.plex.tv/auth'

class PlexError extends Error {
  constructor (message, status) {
    super(message)
    this.name = 'PlexError'
    this.status = status
  }
}

function createPlexService ({ store, product = 'Platinum-MD', version = '0', fetchImpl = global.fetch, connectTimeout = 4000 } = {}) {
  let clientId = store.get('plexClientId')
  if (!clientId) {
    clientId = crypto.randomUUID()
    store.set('plexClientId', clientId)
  }
  const token = () => store.get('plexToken', '')
  const servers = new Map() // clientIdentifier -> { name, uri, token }
  const client = { clientID: clientId, clientName: product, clientVersion: version, platform: process.platform, deviceNickname: product }
  const plexTv = () => new PlexAPI({ accessToken: token() || undefined, timeoutMs: 15000 })

  // A plex.tv call through plexjs. Its schemas are stricter than what plex.tv
  // sends at times; when only validation fails, use the response as received
  // (rawValue is the SDK's envelope, with the body under its PascalCase key).
  async function viaSdk (call, pick) {
    try {
      return pick(await call())
    } catch (error) {
      if (error instanceof ResponseValidationError && error.rawValue) return pick(error.rawValue, true)
      if (error instanceof SDKError && error.httpMeta && error.httpMeta.response.status === 401) {
        throw new PlexError('Plex refused the request: sign in again in Settings.', 401)
      }
      throw new PlexError('Plex: ' + (error.message || String(error)).split('\n')[0], error.httpMeta && error.httpMeta.response.status)
    }
  }

  const headers = (extra = {}) => ({
    Accept: 'application/json',
    'X-Plex-Product': product,
    'X-Plex-Version': version,
    'X-Plex-Client-Identifier': clientId,
    'X-Plex-Device-Name': product,
    'X-Plex-Platform': process.platform,
    ...extra
  })

  // A request to a Plex server (not plex.tv)
  async function request (url, { authToken, timeout = 15000 } = {}) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const response = await fetchImpl(url, { headers: headers(authToken ? { 'X-Plex-Token': authToken } : {}), signal: controller.signal })
      if (response.status === 401) throw new PlexError('The Plex server refused the request: sign in again in Settings.', 401)
      if (!response.ok) throw new PlexError(`The Plex server answered ${response.status} ${response.statusText}`, response.status)
      return response.json()
    } catch (error) {
      if (error.name === 'AbortError') throw new PlexError('The Plex server took too long to answer.')
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  // ---- Signing in (PIN flow: the password is only ever typed into plex.tv) --
  async function startLogin () {
    const pin = await viaSdk(() => plexTv().plex.getPin({ ...client, strong: true }), (r, raw) => raw ? r.AuthPinContainer : r.authPinContainer)
    const params = new URLSearchParams({ clientID: clientId, code: pin.code, 'context[device][product]': product })
    return { pinId: pin.id, url: `${AUTH_APP}#?${params}` }
  }

  // { token: true, user } once the user has approved the PIN, else { token: false }
  async function checkLogin (pinId) {
    const pin = await viaSdk(() => plexTv().plex.getTokenByPinId({ ...client, pinID: Number(pinId) }), (r, raw) => raw ? r.AuthPinContainer : r.authPinContainer)
    if (!pin || !pin.authToken) return { token: false }
    store.set('plexToken', pin.authToken)
    servers.clear()
    return { token: true, user: await account() }
  }

  async function account () {
    if (!token()) return null
    const user = await viaSdk(() => plexTv().authentication.getTokenDetails(), (r, raw) => raw ? r.UserPlexAccount : r.userPlexAccount)
    const info = { name: (user && (user.title || user.username || user.email)) || 'Plex user' }
    store.set('plexUser', info)
    return info
  }

  function logout () {
    store.delete('plexToken')
    store.delete('plexUser')
    servers.clear()
  }

  async function status () {
    // The account name, if it wasn't fetched when signing in
    if (token() && !store.get('plexUser')) await account().catch(() => null)
    return { signedIn: !!token(), user: store.get('plexUser', null) }
  }

  // ---- Servers ---------------------------------------------------------------
  // Each server offers several addresses (local network, remote, Plex's relay).
  // Try them local first, relay last, and keep the first that answers.
  function rankConnections (connections) {
    const rank = c => (c.relay ? 2 : c.local ? 0 : 1)
    return [...connections].sort((a, b) => rank(a) - rank(b))
  }

  async function listServers () {
    const devices = await viaSdk(
      () => plexTv().plex.getServerResources(clientId, IncludeHttps.Enable, IncludeRelay.Enable, IncludeIPv6.Disable),
      (r, raw) => raw ? r.PlexDevices : r.plexDevices)
    return (devices || [])
      .filter(d => (d.provides || '').split(',').includes('server'))
      .map(d => ({ id: d.clientIdentifier, name: d.name, owned: !!d.owned, online: d.presence !== false, connections: rankConnections(d.connections || []), token: d.accessToken || token() }))
  }

  async function connect (serverId) {
    if (servers.has(serverId)) return servers.get(serverId)
    const server = (await listServers()).find(s => s.id === serverId)
    if (!server) throw new PlexError('That Plex server is no longer on your account.')
    for (const connection of server.connections) {
      try {
        await request(`${connection.uri}/identity`, { authToken: server.token, timeout: connectTimeout })
        const chosen = { name: server.name, uri: connection.uri, token: server.token, relay: !!connection.relay, local: !!connection.local }
        servers.set(serverId, chosen)
        return chosen
      } catch (error) {
        // try the next address
      }
    }
    throw new PlexError(`Couldn't reach the Plex server "${server.name}" on any of its addresses.`)
  }

  const serverGet = async (serverId, path) => {
    const server = await connect(serverId)
    try {
      return await request(server.uri + path, { authToken: server.token })
    } catch (error) {
      // The address may have changed (e.g. left the home network): look again next time
      if (!(error instanceof PlexError) || !error.status) servers.delete(serverId)
      throw error
    }
  }
  const items = container => (container && container.MediaContainer && (container.MediaContainer.Metadata || container.MediaContainer.Directory)) || []

  // ---- Browsing --------------------------------------------------------------
  async function libraries (serverId) {
    return items(await serverGet(serverId, '/library/sections'))
      .filter(section => section.type === 'artist')
      .map(section => ({ key: section.key, title: section.title }))
  }

  async function artists (serverId, libraryKey) {
    return items(await serverGet(serverId, `/library/sections/${encodeURIComponent(libraryKey)}/all?type=8`))
      .map(a => ({ key: a.ratingKey, title: a.title, thumb: a.thumb || null }))
  }

  async function albums (serverId, artistKey) {
    return items(await serverGet(serverId, `/library/metadata/${encodeURIComponent(artistKey)}/children`))
      .map(a => ({ key: a.ratingKey, title: a.title, year: a.year || null, artist: a.parentTitle || '', thumb: a.thumb || null, tracks: a.leafCount || null }))
  }

  async function tracks (serverId, albumKey) {
    return items(await serverGet(serverId, `/library/metadata/${encodeURIComponent(albumKey)}/children`)).map(t => {
      const media = (t.Media || [])[0] || {}
      const part = (media.Part || [])[0] || {}
      return {
        key: t.ratingKey,
        title: t.title,
        // A compilation's track artist is in originalTitle
        artist: t.originalTitle || t.grandparentTitle || '',
        albumArtist: t.grandparentTitle || '',
        album: t.parentTitle || '',
        year: t.parentYear || t.year || null,
        trackNo: t.index || null,
        discNo: t.parentIndex || null,
        seconds: t.duration ? t.duration / 1000 : 0,
        partKey: part.key || null,
        container: part.container || ((part.file || '').split('.').pop() || '').toLowerCase() || null,
        size: part.size || null,
        codec: media.audioCodec || null,
        bitrate: media.bitrate || null, // kbps
        thumb: t.parentThumb || t.thumb || null
      }
    })
  }

  // Cover art, resized by the server
  async function art (serverId, thumb, size = 400) {
    if (!thumb) return null
    const server = await connect(serverId)
    const params = new URLSearchParams({ width: size, height: size, minSize: 1, upscale: 1, url: thumb, 'X-Plex-Token': server.token })
    const response = await fetchImpl(`${server.uri}/photo/:/transcode?${params}`, { headers: headers() })
    if (!response.ok) return null
    return { data: Buffer.from(await response.arrayBuffer()), type: response.headers.get('content-type') || 'image/jpeg' }
  }

  // ---- Downloading -------------------------------------------------------------
  // The file exactly as it is on the server, to `out`, reporting progress
  async function download ({ serverId, partKey, out, size }, onProgress = () => {}) {
    const server = await connect(serverId)
    const url = `${server.uri}${partKey}?download=1&X-Plex-Token=${encodeURIComponent(server.token)}`
    const response = await fetchImpl(url, { headers: headers() })
    if (response.status === 401 || response.status === 403) {
      throw new PlexError(`The owner of "${server.name}" hasn't allowed downloads, so this track can't be copied.`, response.status)
    }
    if (!response.ok) throw new PlexError(`Plex answered ${response.status} ${response.statusText} for this track.`, response.status)
    const total = Number(response.headers.get('content-length')) || size || 0
    let received = 0
    let lastPercent = -1
    async function * chunks () {
      const reader = response.body.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          received += value.length
          yield Buffer.from(value)
          const percent = total ? Math.floor(received / total * 100) : 0
          if (percent !== lastPercent) { lastPercent = percent; onProgress(percent, received) }
        }
      } finally {
        // Writing failed (e.g. a full disk): stop downloading too
        reader.cancel().catch(() => {})
      }
    }
    // Rejects if either side fails, and closes both
    await pipeline(chunks, fs.createWriteStream(out))
    if (total && received < total) throw new PlexError('The download from Plex stopped before the end of the file.')
    return { out, bytes: received, relay: server.relay }
  }

  return { startLogin, checkLogin, account, logout, status, listServers, connect, libraries, artists, albums, tracks, art, download }
}

function setupPlex (ipcMain, { store, product, version, openExternal }) {
  const service = createPlexService({ store, product, version })
  const wrap = fn => async (_event, ...args) => {
    try {
      return { ok: true, value: await fn(...args) }
    } catch (error) {
      return { ok: false, error: error.message, status: error.status || null }
    }
  }
  ipcMain.handle('plex-status', wrap(() => service.status()))
  ipcMain.handle('plex-login', wrap(async () => {
    const { pinId, url } = await service.startLogin()
    openExternal(url)
    return { pinId }
  }))
  ipcMain.handle('plex-login-check', wrap(pinId => service.checkLogin(pinId)))
  ipcMain.handle('plex-logout', wrap(() => service.logout()))
  ipcMain.handle('plex-servers', wrap(async () => (await service.listServers()).map(({ id, name, owned, online }) => ({ id, name, owned, online }))))
  ipcMain.handle('plex-libraries', wrap(serverId => service.libraries(serverId)))
  ipcMain.handle('plex-artists', wrap((serverId, key) => service.artists(serverId, key)))
  ipcMain.handle('plex-albums', wrap((serverId, key) => service.albums(serverId, key)))
  ipcMain.handle('plex-tracks', wrap((serverId, key) => service.tracks(serverId, key)))
  ipcMain.handle('plex-art', wrap((serverId, thumb) => service.art(serverId, thumb)))
  ipcMain.handle('plex-download', async (event, job) => {
    try {
      const value = await service.download(job, percent => {
        if (!event.sender.isDestroyed()) event.sender.send('plex-download-progress', { out: job.out, percent })
      })
      return { ok: true, value }
    } catch (error) {
      return { ok: false, error: error.message, status: error.status || null }
    }
  })
  return service
}

module.exports = { createPlexService, setupPlex, PlexError }
