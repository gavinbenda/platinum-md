// The hardware test cases, run in this order by run.js. Each runs against the
// real app and recorder:
//   needs   what it requires: 'md' / 'himd' (device mode), 'download' (the
//           recorder can send tracks back), 'typeS' (faster SP candidates),
//           'serviceDownload' (download through service mode), 'anyDownload'
//           (either way)
//   manual  something the person running it has to do (asked in the terminal)
//   run(t)  throws on failure. t.page(fn, ...args) runs fn(h, ...args) in the
//           app window (h: page-helpers.js); t.expect(ok, message).
const fs = require('fs')
const path = require('path')
const os = require('os')

const { decodeJoined, findDips } = require('./joins')

const count = t => t.page(h => h.tracks.length)

// Send files and check how many tracks arrived and in which mode
async function transfer (t, files, settings, { added, format, names = [] }) {
  const before = await count(t)
  await t.page((h, files, settings) => h.send(files, settings), files, settings)
  const tracks = await t.page(h => h.tracks)
  t.expect(tracks.length === before + added, `expected ${added} new track(s), disc has ${tracks.length - before}`)
  const fresh = tracks.slice(before)
  if (format) t.expect(fresh.every(track => track.format === format), `expected ${format}, got ${fresh.map(x => x.format).join(', ')}`)
  names.forEach((name, i) => t.expect(fresh[i].name.includes(name), `track ${before + i + 1} is "${fresh[i].name}", expected it to include "${name}"`))
  return fresh
}

// Rename a track; the list must match what a fresh read of the disc shows
async function renameTrack (t, no, title) {
  await t.page((h, no, title) => { h.disc.renameTrackId = no; h.disc.renameTrackDisc = h.state.disc; h.disc.renameTrackName = title; return h.disc.renameTrack() }, no, title)
  const listed = await t.page((h, no) => h.tracks[no].name, no)
  const onDisc = await t.page(async (h, no) => (await h.readDisc()).tracks[no].name, no)
  t.expect(listed === onDisc, `the list shows "${listed}" but the disc has "${onDisc}"`)
  return onDisc
}

// Download tracks as the Download button does, into a fresh folder
async function download (t, nos, format) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-hw-dl-'))
  await t.page(async (h, nos, format, dir) => {
    const store = h.store()
    const open = store.get('openAfterDownload', true)
    const keep = { dir: h.disc.downloadDir, format: h.disc.downloadFormat }
    store.set('openAfterDownload', false)
    h.disc.downloadDir = dir
    h.disc.downloadFormat = format
    h.disc.selected = h.disc.tracks.filter(track => nos.includes(track.no))
    try {
      await h.disc.downloadTracks()
    } finally {
      store.set('openAfterDownload', open)
      h.disc.downloadDir = keep.dir
      h.disc.downloadFormat = keep.format
      h.disc.selected = []
    }
  }, nos, format, dir)
  const found = []
  const walk = d => fs.readdirSync(d).forEach(name => {
    const full = path.join(d, name)
    if (fs.statSync(full).isDirectory()) walk(full)
    else found.push(full)
  })
  walk(dir)
  return found
}

const md = [
  {
    id: 'md.read',
    title: 'Reads the disc: name, free space, no tracks',
    needs: ['md'],
    async run (t) {
      const s = await t.page(h => h.summary())
      t.expect(s.status === 'ready', 'not ready: ' + s.status)
      t.expect(s.tracks.length === 0 && s.free, 'expected a blank disc with free space')
    }
  },
  // ---- Transfers ----------------------------------------------------------
  {
    id: 'md.space',
    title: 'An oversized track triggers the space warning before any write',
    needs: ['md'],
    async run (t) {
      const blocked = await t.page(async h => {
        const f = h.files
        const keep = { files: f.files, selected: f.selected }
        try {
          f.files = [{ title: 'Too long', time: 24 * 3600 }]
          f.selected = f.files.slice()
          const checking = f.confirmFit()
          await h.answer('OK')
          return !(await checking)
        } finally {
          Object.assign(f, keep)
        }
      })
      t.expect(blocked, 'the oversized track was accepted')
    }
  },
  {
    id: 'md.transfer.sp.wav',
    title: 'Sends a WAV in SP',
    needs: ['md'],
    run: t => transfer(t, [t.fixtures.wav], { conversionMode: 'SP', gaplessSP: false }, { added: 1, format: 'SP', names: ['Tone A'] })
  },
  {
    id: 'md.transfer.sp.flac',
    title: 'Sends a tagged FLAC in SP, titled from its tags',
    needs: ['md'],
    run: t => transfer(t, [t.fixtures.flac], { conversionMode: 'SP', gaplessSP: false }, { added: 1, format: 'SP', names: ['Tagged Flac'] })
  },
  {
    id: 'md.transfer.sp.mp3',
    title: 'Sends a tagged MP3 in SP',
    needs: ['md'],
    run: t => transfer(t, [t.fixtures.mp3], { conversionMode: 'SP', gaplessSP: false }, { added: 1, format: 'SP', names: ['Tagged Mp3'] })
  },
  {
    id: 'md.transfer.lp2',
    title: 'Sends in LP2 (bundled encoder)',
    needs: ['md'],
    run: t => transfer(t, [t.fixtures.flac], { conversionMode: 'LP2', atracEncoder: 'atrac-encoder', gaplessSP: false }, { added: 1, format: 'LP2' })
  },
  {
    id: 'md.transfer.lp4',
    title: 'Sends in LP4 (bundled encoder)',
    needs: ['md'],
    run: t => transfer(t, [t.fixtures.flac], { conversionMode: 'LP4', atracEncoder: 'atrac-encoder', gaplessSP: false }, { added: 1, format: 'LP4' })
  },
  // Check all three formats before the group and deletion cases remove tracks.
  ...['FLAC', 'MP3', 'WAV', 'RAW'].map(format => ({
    id: 'md.download.' + format.toLowerCase(),
    title: `Downloads one SP, LP2 and LP4 track as ${format}` + (format === 'RAW' ? ' (as recorded)' : ', with tags'),
    needs: ['md', 'download'],
    async run (t) {
      const picks = await t.page(h => ['SP', 'LP2', 'LP4'].map(mode => (h.tracks.find(x => x.format === mode) || {}).no).filter(no => no !== undefined))
      t.expect(picks.length === 3, 'needs an SP, LP2 and LP4 track on the disc')
      const files = await download(t, picks, format)
      t.expect(files.length === 3, `expected 3 files, got ${files.map(f => path.basename(f)).join(', ') || 'none'}`)
      if (format === 'RAW') {
        t.expect(files.some(f => f.endsWith('.aea')) && files.filter(f => f.endsWith('.wav')).length === 2, 'expected one .aea (SP) and two .wav (LP2/LP4): ' + files.map(f => path.basename(f)).join(', '))
        return
      }
      t.expect(files.every(f => f.toLowerCase().endsWith('.' + format.toLowerCase())), 'wrong extensions: ' + files.map(f => path.basename(f)).join(', '))
      for (const file of files) {
        const tags = t.readTags(file)
        t.expect(tags.seconds > 5, `${path.basename(file)} is ${tags.seconds}s long`)
        if (format !== 'WAV') t.expect(tags.title && tags.track, `${path.basename(file)} has no title/track tags: ${JSON.stringify(tags)}`)
      }
    }
  })),
  {
    id: 'md.download.collision',
    title: 'A bracketed download leaves both the original and its neighbour intact',
    needs: ['md', 'download'],
    async run (t) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-collision-'))
      const folder = path.join(dir, 'Collision')
      fs.mkdirSync(folder)
      const original = path.join(folder, 'Song [1].flac')
      const neighbour = path.join(folder, 'Song 1.wav')
      fs.writeFileSync(original, 'original')
      fs.writeFileSync(neighbour, 'neighbour')
      await t.page(async (h, dir) => {
        const d = h.disc
        const store = h.store()
        const open = store.get('openAfterDownload', true)
        const keep = { info: d.info, selected: d.selected, downloadDir: d.downloadDir, downloadFormat: d.downloadFormat, useSonicStageNos: d.useSonicStageNos }
        try {
          store.set('openAfterDownload', false)
          d.info = { ...d.info, title: 'Collision' }
          d.downloadDir = dir
          d.useSonicStageNos = false
          d.downloadFormat = 'FLAC'
          d.selected = [{ ...d.tracks.find(track => track.format === 'LP2'), name: 'Song [1]' }]
          await d.downloadTracks()
        } finally {
          Object.assign(d, keep)
          store.set('openAfterDownload', open)
        }
      }, dir)
      const saved = path.join(folder, 'Song [1] (2).flac')
      t.expect(t.readTags(saved).seconds > 5, 'no playable second file: ' + fs.readdirSync(folder).join(', '))
      t.expect(fs.readFileSync(original, 'utf8') === 'original' && fs.readFileSync(neighbour, 'utf8') === 'neighbour', 'existing recordings were changed')
    }
  },
  {
    id: 'md.transfer.lp2.atracdenc',
    title: 'Sends in LP2 with the alternative encoder (atracdenc)',
    needs: ['md'],
    run: t => transfer(t, [t.fixtures.wav], { conversionMode: 'LP2', atracEncoder: 'atracdenc', gaplessSP: false }, { added: 1, format: 'LP2' })
  },
  {
    id: 'md.transfer.gapless.lp2',
    title: 'Sends an album gapless in LP2 (one continuous encode)',
    needs: ['md'],
    run: t => transfer(t, t.fixtures.album, { conversionMode: 'LP2', atracEncoder: 'atrac-encoder', gaplessSP: true }, { added: 3, format: 'LP2', names: ['Album Track 1', 'Album Track 2', 'Album Track 3'] })
  },
  {
    id: 'md.transfer.spalbum',
    title: 'Record a continuous SP tone, split it and check the downloaded audio',
    needs: ['md'],
    async run (t) {
      await t.page(async (h, paths) => {
        const s = h.summary()
        if (s.recorder !== 'Sony MZ-N910' || s.mode !== 'md' || s.tracks.length || s.locked) throw new Error('Expected blank N910')
        await Promise.all([
          h.send(paths, { conversionMode: 'SP', gaplessSpAlbum: true }),
          h.answer('Record and split', 30000)
        ])
        if (h.landing.transferError) throw new Error(h.landing.transferError)
      }, t.fixtures.toneCut)
      const tracks = await t.page(async h => (await h.readDisc()).tracks)
      t.expect(tracks.length === 3 && tracks.every((track, i) => track.format === 'SP' && track.name.includes('Cut Tone ' + (i + 1))), JSON.stringify(tracks))
      const saved = await t.page(h => h.store().get('factoryDownload', false))
      let files
      try {
        await t.page(h => { h.store().set('factoryDownload', true); h.disc.readConfig() })
        await t.page(h => h.waitFor(() => h.disc.download, 5000, 'Download to be offered'))
        files = await download(t, tracks.map(track => track.no), 'RAW')
      } finally {
        await t.page((h, value) => { h.store().set('factoryDownload', value); h.disc.readConfig() }, saved)
      }
      t.expect(files.length === 3 && files.every(file => file.endsWith('.aea')), 'Expected three SP recordings')
      const pcm = decodeJoined(files.sort())
      t.expect(Math.abs(pcm.length - 920887) < 44100 && pcm.some(n => Math.abs(n) > 1000), 'Unexpected tone duration or level')
      const dips = findDips(pcm)
      t.expect(!dips.length, 'Audio dips: ' + JSON.stringify(dips))
    }
  },
  {
    id: 'md.transfer.gapless.joins',
    title: 'Gapless LP2 plays straight through: a tone cut into 3 tracks has no dip at the joins',
    needs: ['md', 'anyDownload'],
    async run (t) {
      const fresh = await transfer(t, t.fixtures.toneCut, { conversionMode: 'LP2', atracEncoder: 'atrac-encoder', gaplessSP: true }, { added: 3, format: 'LP2', names: ['Cut Tone 1', 'Cut Tone 2', 'Cut Tone 3'] })
      // Portables that can't send tracks the usual way read them through service mode
      const service = !(await t.page(h => h.summary().canDownload))
      if (service) await t.page(h => { h.store().set('factoryDownload', true); h.disc.readConfig() })
      let files
      try {
        if (service) await t.page(h => h.waitFor(() => h.disc.download, 5000, 'Download to be offered'))
        files = await download(t, fresh.map(track => track.no), 'RAW')
      } finally {
        if (service) await t.page(h => { h.store().set('factoryDownload', false); h.disc.readConfig() })
      }
      t.expect(files.length === 3, `expected 3 files, got ${files.length}`)
      const dips = findDips(decodeJoined(files.sort()))
      t.expect(!dips.length, 'dips in the tone: ' + dips.map(d => `${d.ms} ms at ${d.seconds}s`).join(', '))
    }
  },
  {
    id: 'md.transfer.stop',
    title: 'Stop during a batch finishes the current track and sends no more',
    needs: ['md'],
    async run (t) {
      const before = await count(t)
      await t.page(async (h, files) => {
        const f = h.files
        const keep = f.files
        const mode = f.conversionMode
        f.conversionMode = 'SP'
        f.files = []
        await f.addPaths(files)
        f.selected = f.files.slice()
        const sending = f.upload()
        await h.waitFor(() => h.state.status === 'transferring', 60000, 'the first transfer')
        f.stopUpload()
        await sending
        f.files = keep
        f.selected = []
        f.conversionMode = mode
      }, t.fixtures.album)
      const added = (await count(t)) - before
      t.expect(added === 1, `expected 1 track sent before stopping, got ${added}`)
    }
  },
  {
    id: 'md.transfer.fastersp',
    title: 'Faster SP transfer (Type-S portables)',
    needs: ['md', 'typeS'],
    async run (t) {
      const previous = await t.page(h => h.store().get('fasterSp', false))
      await t.page(h => h.store().set('fasterSp', true))
      try {
        await transfer(t, [t.fixtures.wav], { conversionMode: 'SP', gaplessSP: false }, { added: 1, format: 'SP' })
      } finally {
        await t.page((h, value) => h.store().set('fasterSp', value), previous)
      }
    }
  },
  // ---- Titles -------------------------------------------------------------
  {
    id: 'md.rename.track',
    title: 'Renames a track',
    needs: ['md'],
    async run (t) {
      const name = await renameTrack(t, 0, 'Renamed One')
      t.expect(name === 'Renamed One', 'got ' + name)
    }
  },
  {
    id: 'md.rename.track.punctuation',
    title: 'Typographic quotes, dashes and ellipses become plain ones',
    needs: ['md'],
    async run (t) {
      const name = await renameTrack(t, 1, 'Don’t Stop — Now…')
      t.expect(name === 'Don\'t Stop - Now...', 'got ' + name)
    }
  },
  {
    id: 'md.rename.track.japanese',
    title: 'A Japanese title is kept and shown',
    needs: ['md'],
    async run (t) {
      const name = await renameTrack(t, 2, '東京タワー')
      t.expect(name === '東京タワー', 'the list shows "' + name + '"')
    }
  },
  {
    id: 'md.rename.disc',
    title: 'Renames the disc',
    needs: ['md'],
    async run (t) {
      await t.page(h => { h.disc.info.title = 'HW Test Disc'; return h.disc.renameDisc() })
      const title = await t.page(async h => (await h.readDisc()).title)
      t.expect(title === 'HW Test Disc', 'got ' + title)
    }
  },
  // ---- Groups -------------------------------------------------------------
  {
    id: 'md.groups.create',
    title: 'Groups two tracks',
    needs: ['md'],
    async run (t) {
      const title = await t.page(h => h.summary().title)
      await t.page(async h => {
        h.disc.selected = h.disc.tracks.filter(track => track.no <= 1)
        await h.disc.groupSelected()
        h.disc.groupNameDraft = 'Group A'
        h.disc.$refs['group-name'].hide()
        await h.disc.confirmGroupName()
      })
      t.expect((await t.page(h => h.summary().title)) === title, 'grouping changed the disc title')
      const groups = await t.page(h => h.groups)
      t.expect(groups.length === 1 && groups[0].name === 'Group A' && groups[0].tracks.join() === '0,1', JSON.stringify(groups))
    }
  },
  {
    id: 'md.groups.rename',
    title: 'Renames the group',
    needs: ['md'],
    async run (t) {
      await t.page(async h => {
        h.disc.renameGroupPrompt(h.disc.groups.findIndex(g => g.name === 'Group A'))
        h.disc.groupNameDraft = 'Group B'
        h.disc.$refs['group-name'].hide()
        await h.disc.confirmGroupName()
      })
      const groups = await t.page(h => h.groups)
      t.expect(groups.length === 1 && groups[0].name === 'Group B', JSON.stringify(groups))
    }
  },
  {
    id: 'md.groups.transfer-into',
    title: 'A transfer with the group as target lands inside it',
    needs: ['md'],
    async run (t) {
      await t.page(h => h.disc.toggleTarget(h.disc.groups.findIndex(g => g.name === 'Group B')))
      try {
        await transfer(t, [t.fixtures.wav], { conversionMode: 'SP', gaplessSP: false }, { added: 1 })
      } finally {
        await t.page(h => { h.disc.setTarget(null) })
      }
      const groups = await t.page(h => h.groups)
      t.expect(groups[0] && groups[0].tracks.join() === '0,1,2', JSON.stringify(groups))
    }
  },
  {
    id: 'md.groups.disc-rename-keeps',
    title: 'Renaming the disc keeps its groups',
    needs: ['md'],
    async run (t) {
      await t.page(h => { h.disc.info.title = 'HW Test Disc 2'; return h.disc.renameDisc() })
      const s = await t.page(h => ({ title: h.state.disc.info.title, groups: h.groups }))
      t.expect(s.title === 'HW Test Disc 2' && s.groups.length === 1 && s.groups[0].tracks.length === 3, JSON.stringify(s))
    }
  },
  {
    id: 'md.groups.move-into',
    title: 'Moving the last track into the group',
    needs: ['md'],
    async run (t) {
      const last = (await count(t)) - 1
      await t.page((h, last) => h.disc.moveWithGroups(last, 3, h.disc.namedIndex(h.disc.groups.findIndex(g => g.name === 'Group B'))), last)
      const groups = await t.page(h => h.groups)
      t.expect(groups[0] && groups[0].tracks.join() === '0,1,2,3', JSON.stringify(groups))
    }
  },
  {
    id: 'md.groups.delete-keeps',
    title: 'Deleting a track in the group shrinks it; the others stay put',
    needs: ['md'],
    async run (t) {
      const before = await count(t)
      await t.page(async h => {
        const deleting = h.disc.deleteTrackSingle(0)
        await h.answer('Delete')
        await deleting
      })
      const s = await t.page(h => ({ n: h.tracks.length, groups: h.groups }))
      t.expect(s.n === before - 1 && s.groups[0] && s.groups[0].tracks.join() === '0,1,2', JSON.stringify(s))
    }
  },
  {
    id: 'md.groups.ungroup',
    title: 'Ungroups, keeping the tracks',
    needs: ['md'],
    async run (t) {
      const before = await count(t)
      await t.page(h => h.disc.ungroupGroup(h.disc.groups.findIndex(g => g.name === 'Group B')))
      const s = await t.page(h => ({ n: h.tracks.length, groups: h.groups }))
      t.expect(s.n === before && s.groups.length === 0, JSON.stringify(s))
    }
  },
  {
    id: 'md.groups.delete-with-tracks',
    title: 'Deletes a group with its tracks',
    needs: ['md'],
    async run (t) {
      const before = await count(t)
      await t.page(async h => {
        h.disc.selected = h.disc.tracks.filter(track => track.no >= h.disc.tracks.length - 2)
        await h.disc.groupSelected()
        h.disc.groupNameDraft = 'Doomed'
        h.disc.$refs['group-name'].hide()
        await h.disc.confirmGroupName()
        const deleting = h.disc.deleteGroupWithTracks(h.disc.groups.findIndex(g => g.name === 'Doomed'))
        await h.answer('Delete')
        await deleting
      })
      const s = await t.page(h => ({ n: h.tracks.length, groups: h.groups }))
      t.expect(s.n === before - 2 && s.groups.length === 0, JSON.stringify(s))
    }
  },
  // ---- Track list ---------------------------------------------------------
  {
    id: 'md.move.dialog',
    title: 'Moves a track with the Move dialog',
    needs: ['md'],
    async run (t) {
      const before = await t.page(h => h.tracks.map(x => x.name))
      await t.page(async h => {
        h.disc.showMoveTrackModal(0)
        h.disc.newTrackPosition = 2
        h.disc.$refs['move-track'].hide()
        await h.disc.moveTrack()
      })
      const after = await t.page(h => h.tracks.map(x => x.name))
      t.expect(after[1] === before[0] && after[0] === before[1], JSON.stringify({ before, after }))
    }
  },
  {
    id: 'md.delete.selected',
    title: 'Deletes two selected tracks that aren\'t next to each other',
    needs: ['md'],
    async run (t) {
      const before = await t.page(h => h.tracks.map(x => x.name))
      t.expect(before.length >= 4, 'needs at least 4 tracks')
      await t.page(async h => {
        h.disc.selected = h.disc.tracks.filter(track => track.no === 0 || track.no === 2)
        const deleting = h.disc.deleteSelectedTracks()
        await h.answer('Delete')
        await deleting
      })
      const after = await t.page(h => h.tracks.map(x => x.name))
      const expected = before.filter((name, i) => i !== 0 && i !== 2)
      t.expect(JSON.stringify(after) === JSON.stringify(expected), JSON.stringify({ expected, after }))
    }
  },
  {
    id: 'md.titles.export',
    title: 'Exports the track list in every format',
    needs: ['md'],
    async run (t) {
      const result = await t.page(async h => {
        const modal = h.disc.$refs.tracklist
        modal.open('export')
        await h.sleep(300)
        const names = h.tracks.map(x => x.name).filter(Boolean)
        const out = {}
        for (const key of Object.keys(modal.exporters)) {
          modal.format = key
          await h.sleep(50)
          out[key] = names.every(name => modal.exportPreview.includes(name))
        }
        modal.close()
        return out
      })
      const missing = Object.keys(result).filter(key => !result[key])
      t.expect(Object.keys(result).length && !missing.length, 'titles missing from: ' + missing.join(', '))
    }
  },
  {
    id: 'md.titles.import',
    title: 'Imports titles from a pasted list',
    needs: ['md'],
    async run (t) {
      const n = await count(t)
      const titles = Array.from({ length: n }, (v, i) => `Imported ${i + 1}`)
      await t.page(async (h, text) => {
        const modal = h.disc.$refs.tracklist
        modal.open('import')
        await h.sleep(300)
        modal.pasted = text
        modal.importFromPaste()
        await h.sleep(100)
        await modal.apply()
        modal.close()
      }, titles.join('\n'))
      const names = await t.page(h => h.tracks.map(x => x.name))
      t.expect(JSON.stringify(names) === JSON.stringify(titles), JSON.stringify(names))
    }
  },
  // ---- Playback -----------------------------------------------------------
  {
    id: 'md.playback',
    title: 'Play, pause, next, previous, stop and play a chosen track',
    needs: ['md'],
    async run (t) {
      const failed = await t.page(async h => {
        const failures = []
        for (const [action, no] of [['play', 0], ['pause'], ['play'], ['next'], ['previous'], ['stop'], ['play', 1], ['stop']]) {
          try {
            await h.disc.device.run(action, engine => engine.runAction(action, no || 0), { kind: 'control', guard: false, reread: false })
          } catch (error) {
            failures.push(action + ': ' + error.message)
          }
          await h.sleep(800)
        }
        return failures
      })
      t.expect(!failed.length, failed.join('; '))
      t.expect((await t.page(h => h.state.status)) === 'ready', 'not ready afterwards')
    }
  },
  // ---- Downloads ----------------------------------------------------------
  {
    id: 'md.download.service',
    title: 'Downloads through service mode (portables that can\'t normally send tracks)',
    needs: ['md', 'serviceDownload'],
    async run (t) {
      await t.page(h => { h.store().set('factoryDownload', true); h.disc.readConfig() })
      try {
        await t.page(h => h.waitFor(() => h.disc.download, 5000, 'Download to be offered'))
        const files = await download(t, [0], 'WAV')
        t.expect(files.length === 1 && t.readTags(files[0]).seconds > 5, 'no playable file: ' + files.join(', '))
      } finally {
        await t.page(h => { h.store().set('factoryDownload', false); h.disc.readConfig() })
      }
    }
  },
  // ---- Things that need hands ---------------------------------------------
  {
    id: 'md.locked',
    title: 'A locked disc is shown as locked and edits are refused with the popup',
    needs: ['md'],
    manual: true,
    async run (t) {
      await t.prompt('Take the disc out, slide its record-protect tab so the hole is OPEN (locked), and put it back in.')
      await t.page(h => h.waitFor(() => h.state.disc && h.state.disc.info.writeProtected, 30000, 'the disc to show as locked'))
      const before = await t.page(h => h.tracks[0].name)
      const r = await t.page(async h => {
        // A rename: refused by the orchestrator, popup instead of an error box
        h.disc.renameTrackId = 0; h.disc.renameTrackDisc = h.state.disc
        h.disc.renameTrackName = 'Should not happen'
        await h.disc.renameTrack()
        await h.sleep(600)
        const afterRename = h.openModals()
        h.closeModals()
        await h.sleep(600)
        // Erase: the popup comes up before the confirmation
        h.disc.eraseDisc()
        await h.sleep(800)
        const afterErase = h.openModals()
        h.closeModals()
        await h.sleep(400)
        return { afterRename, afterErase, name: h.tracks[0].name }
      })
      t.expect(r.name === before, 'the track was renamed on a locked disc')
      t.expect(r.afterRename.length === 1 && /This disc is locked/i.test(r.afterRename[0]), 'rename: ' + JSON.stringify(r.afterRename))
      t.expect(r.afterErase.length === 1 && /This disc is locked/i.test(r.afterErase[0]), 'erase: ' + JSON.stringify(r.afterErase))
      await t.prompt('Now take it out, slide the tab back so the hole is COVERED, and put it back in.')
      await t.page(h => h.waitFor(() => h.state.disc && !h.state.disc.info.writeProtected && h.state.status === 'ready', 30000, 'the disc to show as unlocked'))
    }
  },
  {
    id: 'md.swap',
    title: 'Ejecting and inserting a disc is noticed with the app in front',
    needs: ['md'],
    manual: true,
    async run (t) {
      await t.prompt('Eject the disc (leave the app in front).')
      await t.page(h => h.waitFor(() => h.state.status === 'no-disc', 30000, '"no disc"'))
      await t.prompt('Put the same disc back in.')
      await t.page(h => h.waitFor(() => h.state.status === 'ready' && h.tracks.length > 0, 40000, 'the disc to be read again'))
    }
  },
  {
    id: 'md.erase',
    title: 'Erases the disc (after the confirmation)',
    needs: ['md'],
    async run (t) {
      await t.page(async h => {
        const erasing = h.disc.eraseDisc()
        await h.answer('Erase disc')
        await erasing
      })
      const s = await t.page(h => h.summary())
      t.expect(s.tracks.length === 0 && !s.title, JSON.stringify(s))
    }
  },
  {
    id: 'md.unplug',
    title: 'Unplugging and replugging the recorder',
    needs: ['md'],
    manual: true,
    async run (t) {
      await t.prompt('Unplug the recorder\'s USB cable.')
      await t.page(h => h.waitFor(() => h.state.status === 'absent', 20000, '"no recorder"'))
      await t.prompt('Plug it back in.')
      await t.page(h => h.waitFor(() => h.state.status === 'ready' || h.state.status === 'no-disc', 60000, 'the recorder to reconnect'))
    }
  }
]

// Hi-MD: run with the device mode set to Hi-MD and a Hi-MD disc in. The
// upload format follows the access mode (mounted drive: MP3; direct: LP2/PCM).
const himd = [
  {
    id: 'himd.enter',
    title: 'The app follows the recorder into Hi-MD mode',
    needs: ['md'],
    manual: true,
    async run (t) {
      await t.prompt('Put a Hi-MD disc in the recorder (on an MZ-RH1 with its Disc Mode set to Hi-MD, a blank disc becomes one).')
      await t.page(h => h.waitFor(() => h.disc.mode === 'himd' && h.state.status === 'ready', 120000, 'the app to switch to Hi-MD and read the disc'))
    }
  },
  {
    id: 'himd.read',
    title: 'Reads the Hi-MD disc',
    needs: ['himd'],
    async run (t) {
      const s = await t.page(h => h.summary())
      t.expect(s.status === 'ready', 'not ready: ' + s.status + (s.error ? ' (' + s.error + ')' : ''))
    }
  },
  ...['MP3', 'LP2', 'LP4', 'Hi-SP', 'Hi-LP', 'PCM'].map(format => ({
    id: 'himd.transfer.' + format.toLowerCase(),
    title: `Sends in ${format}` + (format === 'MP3' ? '' : ' (direct USB only)'),
    needs: format === 'MP3' ? ['himd'] : ['himdDirect'],
    async run (t) {
      const expected = format === 'PCM' ? 'LPCM' : format
      const [added] = await transfer(t, [t.fixtures.flac], { himdUploadFormat: format }, { added: 1, format: expected })
      // Confirm the mode on a fresh read, even when every fixture has the same title.
      const fresh = await t.page(h => h.readDisc())
      const track = fresh.tracks.find(x => x.no === added.no)
      t.expect(track && track.format === expected, 'Expected ' + expected + ' on disc, got ' + (track ? track.format : 'no track'))
    }
  })),
  {
    id: 'himd.rename',
    title: 'Renames a track and the disc',
    needs: ['himd'],
    async run (t) {
      const name = await renameTrack(t, 0, 'HiMD Renamed')
      t.expect(name === 'HiMD Renamed', 'got ' + name)
      await t.page(h => { h.disc.info.title = 'HiMD Test'; return h.disc.renameDisc() })
      t.expect((await t.page(h => h.state.disc.info.title)) === 'HiMD Test', 'disc title not changed')
    }
  },
  {
    id: 'himd.move',
    title: 'Moves a track',
    needs: ['himd'],
    async run (t) {
      const before = await t.page(h => h.tracks.map(x => x.name))
      t.expect(before.length >= 2, 'needs 2 tracks')
      await t.page(h => h.disc.moveWithGroups(0, 1))
      const after = await t.page(h => h.tracks.map(x => x.name))
      t.expect(after[0] === before[1] && after[1] === before[0], JSON.stringify({ before, after }))
    }
  },
  {
    id: 'himd.download',
    title: 'Downloads a track',
    needs: ['himd'],
    async run (t) {
      const files = await download(t, [0], 'FLAC')
      t.expect(files.length === 1 && t.readTags(files[0]).seconds > 5, 'no playable file: ' + files.join(', '))
    }
  },
  {
    id: 'himd.delete',
    title: 'Deletes the test tracks',
    needs: ['himd'],
    async run (t) {
      const added = await t.page(h => h.tracks.filter(x => /HiMD Renamed|Tagged Flac/.test(x.name)).map(x => x.no))
      await t.page(async (h, nos) => {
        h.disc.selected = h.disc.tracks.filter(track => nos.includes(track.no))
        const deleting = h.disc.deleteSelectedTracks()
        await h.answer('Delete')
        await deleting
      }, added)
      const left = await t.page(h => h.tracks.filter(x => /HiMD Renamed|Tagged Flac/.test(x.name)).length)
      t.expect(left === 0, left + ' test tracks left')
    }
  }
]

module.exports = [...md, ...himd]
