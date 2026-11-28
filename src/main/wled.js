// WLED lights (Settings > Experiments). Runs in the main process so requests
// aren't subject to the page's cross-origin rules. The renderer decides what
// to show (src/renderer/wled.js); this only finds devices and talks to them.
//
// WLED's JSON API: GET /json/info, GET/POST /json/state.
// Discovery: WLED announces itself over mDNS as _wled._tcp.local.

const TIMEOUT_MS = 2500

function baseUrl (address) {
  const trimmed = String(address || '').trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('No WLED address set')
  return /^https?:\/\//i.test(trimmed) ? trimmed : 'http://' + trimmed
}

async function request (address, path, body) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetch(baseUrl(address) + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    })
    if (!response.ok) throw new Error('WLED answered ' + response.status)
    return await response.json()
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('No answer from ' + address)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

// Find WLED devices on the local network for a few seconds:
// [{ name, address, ip }]
function discover (seconds = 3) {
  return new Promise(resolve => {
    let mdns
    try {
      mdns = require('multicast-dns')()
    } catch (error) {
      resolve([])
      return
    }
    const found = new Map()
    const hosts = new Map() // target host -> instance name
    mdns.on('response', response => {
      const records = [...response.answers, ...(response.additionals || [])]
      for (const record of records) {
        if (record.type === 'SRV' && /_wled\._tcp\.local$/i.test(record.name)) {
          hosts.set(record.data.target, { name: record.name.replace(/\._wled\._tcp\.local$/i, ''), port: record.data.port })
        }
      }
      for (const record of records) {
        if (record.type === 'A' && hosts.has(record.name)) {
          const host = hosts.get(record.name)
          const address = host.port && host.port !== 80 ? `${record.data}:${host.port}` : record.data
          found.set(record.data, { name: host.name, address, ip: record.data })
        }
      }
    })
    mdns.query({ questions: [{ name: '_wled._tcp.local', type: 'PTR' }] })
    // Ask again once: some devices miss the first query
    setTimeout(() => mdns.query({ questions: [{ name: '_wled._tcp.local', type: 'PTR' }] }), 1000)
    setTimeout(() => {
      mdns.destroy()
      resolve([...found.values()].sort((a, b) => a.name.localeCompare(b.name)))
    }, seconds * 1000)
  })
}

function setupWled (ipcMain) {
  ipcMain.handle('wled-discover', () => discover())
  ipcMain.handle('wled-info', async (_event, address) => {
    const info = await request(address, '/json/info')
    return { name: info.name, version: info.ver, leds: info.leds && info.leds.count }
  })
  ipcMain.handle('wled-get-state', (_event, address) => request(address, '/json/state'))
  ipcMain.handle('wled-set-state', (_event, address, state) => request(address, '/json/state', state))
}

module.exports = { setupWled, discover }
