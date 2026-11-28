// History: what happened with which device and disc, kept as one JSON object
// per line in <userData>/history.jsonl so a crash never corrupts earlier
// entries. Shown by the History panel (components/LandingPage/HistoryPanel.vue).
//
// Entry: { t: ISO time, type, ...details }. Types:
// Every entry also carries the device and disc it happened on (setContext).
// (Older files may hold connect/disconnect entries; they're no longer shown.)
//   transfer { title, file, mode, ok, error?, seconds }
//   download { title, ok, error? }
//   rename / rename-disc / move / delete / erase / titles  { ...what changed, ok, error? }
//   mode           { device, mode }  the app switched to the recorder's mode
//   error    { action, message }
const fs = require('fs')
const path = require('path')

const MAX_BYTES = 1024 * 1024 // trim once the file passes 1 MB...
const KEEP_LINES = 3000 // ...back to the newest entries

function createHistory (filePath) {
  const listeners = new Set()
  // The device and disc in use, stamped on each entry
  let context = {}

  function setContext (next = {}) {
    context = { device: next.device || '', disc: next.disc || '' }
  }

  function record (type, details = {}) {
    const entry = { t: new Date().toISOString(), type, ...context, ...details }
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.appendFileSync(filePath, JSON.stringify(entry) + '\n')
      if (fs.statSync(filePath).size > MAX_BYTES) trim()
    } catch (error) {
      console.warn('history: could not write', error.message)
    }
    listeners.forEach(listener => listener(entry))
    return entry
  }

  function trim () {
    const lines = fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean)
    fs.writeFileSync(filePath, lines.slice(-KEEP_LINES).join('\n') + '\n')
  }

  // Newest last; a corrupt line (say, a half-written one) is skipped
  function read () {
    let content = ''
    try {
      content = fs.readFileSync(filePath, 'utf8')
    } catch (error) {
      return []
    }
    const entries = []
    for (const line of content.split('\n')) {
      if (!line.trim()) continue
      try { entries.push(JSON.parse(line)) } catch (error) {}
    }
    return entries
  }

  function clear () {
    try { fs.unlinkSync(filePath) } catch (error) {}
    listeners.forEach(listener => listener(null))
  }

  function subscribe (listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return { record, read, clear, subscribe, setContext, getContext: () => ({ ...context }), filePath }
}

// Group entries into sessions, newest first. A new session starts when the
// device or disc changes, or after a long gap.
const SESSION_GAP_MS = 30 * 60 * 1000
const HIDDEN = new Set(['connect', 'disconnect'])

function groupSessions (entries) {
  const sessions = []
  let current = null
  for (const entry of entries) {
    if (HIDDEN.has(entry.type)) continue
    const device = entry.device || ''
    const disc = entry.disc || ''
    const gap = current ? Date.parse(entry.t) - Date.parse(current.end) : 0
    if (!current || device !== current.device || disc !== current.disc || gap > SESSION_GAP_MS) {
      current = { start: entry.t, end: entry.t, device, disc, entries: [], errors: 0 }
      sessions.push(current)
    }
    current.entries.push(entry)
    current.end = entry.t
    if (entry.type === 'error' || entry.ok === false) current.errors++
  }
  for (const session of sessions) session.entries.reverse()
  return sessions.reverse()
}

// One readable line per entry, used by the panel and by "Copy"
function describe (entry) {
  const fail = entry.ok === false ? ` (failed: ${entry.error || 'unknown error'})` : ''
  switch (entry.type) {
    case 'connect': return `Connected ${entry.device || 'device'}, disc "${entry.disc || 'Untitled'}" (${entry.tracks} ${entry.tracks === 1 ? 'track' : 'tracks'})`
    case 'disconnect': return `Disconnected ${entry.device || 'device'}`
    case 'transfer':
      if (entry.ok === false) return `Could not send "${entry.title}" as ${entry.mode}: ${entry.error || 'unknown error'}`
      return `Sent "${entry.title}" as ${entry.mode}` + (entry.seconds ? ` in ${Math.round(entry.seconds)}s` : '')
    case 'download':
      if (entry.ok === false) return `Could not download "${entry.title}": ${entry.error || 'unknown error'}`
      return `Downloaded "${entry.title}"`
    case 'rename': return `Renamed track ${entry.track} to "${entry.title}"` + fail
    case 'rename-disc': return `Renamed disc to "${entry.title}"` + fail
    case 'move': return `Moved track ${entry.from} to ${entry.to}` + fail
    case 'delete': return (entry.group ? `Deleted the group "${entry.group}" (${entry.count} ${entry.count === 1 ? 'track' : 'tracks'})` : `Deleted ${entry.count === 1 ? 'track ' + entry.tracks : entry.count + ' tracks'}`) + fail
    case 'erase': return `Erased disc (${entry.count} ${entry.count === 1 ? 'track' : 'tracks'})` + fail
    case 'titles': return `Applied ${entry.count} ${entry.count === 1 ? 'title' : 'titles'} from ${entry.source}` + fail
    case 'stopped': return `Stopped the transfer: ${entry.sent} of ${entry.total} sent`
    case 'groups': return (entry.summary || 'Updated groups') + (entry.ok === false ? ` (failed: ${entry.error || 'unknown error'})` : '')
    case 'export': return `Exported track list as ${entry.format}`
    case 'mode': return `${entry.device || 'The recorder'} is in ${entry.mode} mode: switched to match`
    case 'error': return `${entry.action ? entry.action + ': ' : ''}${entry.message}`
    default: return entry.type
  }
}

function sessionText (session) {
  const head = `${session.device || 'No device'}${session.disc ? ' · ' + session.disc : ''} · ${session.start}`
  const lines = session.entries.slice().reverse().map(entry => `${entry.t}  ${describe(entry)}`)
  return [head, ...lines].join('\n')
}

let shared = null
// The app-wide history, stored next to the electron-store config
function history () {
  if (!shared) {
    const { app } = require('@electron/remote')
    shared = createHistory(path.join(app.getPath('userData'), 'history.jsonl'))
  }
  return shared
}

module.exports = { createHistory, groupSessions, describe, sessionText, history }
