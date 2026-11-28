// Where tracks in the file list come from. Each source is a module with:
//   id, label, icon
//   fetch(file, ctx)   a local audio file for this list entry, made just before
//                      conversion (local files: the file itself; a CD: read the
//                      track; Plex: download it). ctx: { tempDir, dir,
//                      progress(label, percent), record(type, details) }
// Browsable sources (Plex, and later Jellyfin/Subsonic) also have:
//   available()        whether to offer it now (e.g. signed in)
//   browse(node)       node null for the top: { trail, items } (folders to
//                      show; trail = levels it went through by itself) or
//                      { trail, tracks, art } (list entries to load)
// The transfer pipeline only calls fetchTrack(); it doesn't know about sources.
const local = require('./local')
const cd = require('./cd')
const plex = require('./plex')

const SOURCES = { local, cd, plex }

const sourceOf = file => SOURCES[(file && file.source) || 'local'] || local

function fetchTrack (file, ctx) {
  return sourceOf(file).fetch(file, ctx)
}

const browsable = () => Object.values(SOURCES).filter(source => source.browse)

module.exports = { SOURCES, sourceOf, fetchTrack, browsable }
