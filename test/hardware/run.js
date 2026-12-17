#!/usr/bin/env node
// Hardware test suite: drives the real app against a connected recorder.
//
//   npm run test:hardware                  ordinary recorder tests
//   npm run test:hardware -- --sp-album    ONLY the experimental N910 test, leaves tracks on an empty disc
//   npm run test:hardware -- --only groups  cases whose id matches
//   npm run test:hardware -- --no-manual    skip steps that need hands
//   npm run test:hardware -- --list         list the cases
//
// MD runs need a disc it may erase (it asks first) and finish with it blank.
// For Hi-MD, set the device mode to Hi-MD in Settings and insert a Hi-MD disc.
// Close any running dev copy of the app first: only one can own the recorder.
const net = require('net')
const readline = require('readline')
const { launch, sleep, PORT } = require('./app')
const { makeFixtures, readTags } = require('./fixtures')
const cases = require('./cases')

const args = process.argv.slice(2)
const flag = name => args.includes(name)
const only = args.includes('--only') ? new RegExp(args[args.indexOf('--only') + 1]) : null
const albumOnly = flag('--sp-album')
if (only && only.source.includes('spalbum')) throw new Error('Use --sp-album by itself for the N910 trial')
if (albumOnly && (only || flag('--erase'))) throw new Error('--sp-album must run alone, without --only or --erase')
const manualAllowed = !flag('--no-manual')

const c = { green: s => `\x1b[32m${s}\x1b[0m`, red: s => `\x1b[31m${s}\x1b[0m`, dim: s => `\x1b[2m${s}\x1b[0m`, bold: s => `\x1b[1m${s}\x1b[0m` }

if (flag('--list')) {
  for (const k of cases) console.log(`${k.id.padEnd(30)} ${k.title}${k.manual ? c.dim(' (manual)') : ''}`)
  process.exit(0)
}

function ask (question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  return new Promise(resolve => rl.question(question, answer => { rl.close(); resolve(answer.trim()) }))
}

function portInUse (port) {
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1')
    socket.on('connect', () => { socket.destroy(); resolve(true) })
    socket.on('error', () => resolve(false))
  })
}

// What the connected recorder can do, for each case's `needs`
function capabilities (s) {
  const name = s.recorder || ''
  const portable = /^(Sony|Aiwa)\b/i.test(name) && !/RH1\b|M200|LAM|CMT|MDS|DS-HMD|PCGA|NW-|PCLK/i.test(name)
  return {
    md: s.mode === 'md',
    himd: s.mode === 'himd',
    himdDirect: s.mode === 'himd' && s.himdAccessMode === 'direct',
    download: s.canDownload,
    typeS: s.mode === 'md' && portable && !/NH\d|RH\d|DH10/i.test(name),
    serviceDownload: s.mode === 'md' && portable && !s.canDownload,
    anyDownload: s.canDownload || (s.mode === 'md' && portable)
  }
}

async function main () {
  if (await portInUse(PORT)) throw new Error('Hardware test port ' + PORT + ' is already in use. Close the previous test app first.')
  if (await portInUse(9080)) {
    console.error('The app\'s dev server is already running (port 9080). Close the running dev copy first: only one copy can own the recorder.')
    process.exit(2)
  }
  const fixtures = makeFixtures()
  const app = await launch({ log: line => console.log(c.dim(line)) })
  const results = []
  try {
    // Wait for the recorder
    let s
    for (let i = 0; i < 90; i++) {
      s = await app.page(h => ({ ...h.summary(), himdAccessMode: h.landing.himdAccessMode }))
      if (['ready', 'no-disc', 'error', 'unresponsive', 'wrong-mode'].includes(s.status)) break
      if (s.status === 'absent' && i === 10 && manualAllowed) await ask('No recorder found. Connect one and press Enter… ')
      await sleep(1000)
    }
    if (s.status !== 'ready') throw new Error(`The recorder isn't ready (${s.status}${s.error ? ': ' + s.error : ''})`)
    console.log(c.bold(`\n${s.recorder}, ${s.mode === 'himd' ? 'Hi-MD' : 'MD'} mode, disc "${s.title || 'untitled'}" with ${s.tracks.length} tracks\n`))

    if (albumOnly) {
      if (s.mode !== 'md' || s.recorder !== 'Sony MZ-N910' || s.tracks.length || s.locked) {
        throw new Error('SP album trial requires a blank writable MD in an MZ-N910')
      }
    } else if (s.mode === 'md') {
      if (s.locked) {
        if (!manualAllowed) throw new Error('The disc is locked (record-protect tab).')
        await ask('The disc is locked. Slide its record-protect tab so the hole is covered, put it back in, and press Enter… ')
        await app.page(h => h.waitFor(() => h.state.status === 'ready' && !h.state.disc.info.writeProtected, 30000, 'an unlocked disc'))
      }
      const n = await app.page(h => h.tracks.length)
      if (n) {
        const answer = flag('--erase') ? 'erase' : await ask(`The MD tests start from a blank disc. Erase "${s.title || 'untitled'}" (${n} tracks)? Type "erase" to continue: `)
        if (answer !== 'erase') throw new Error('Stopped: the disc wasn\'t erased.')
        await app.page(async h => { const erasing = h.disc.eraseDisc(); await h.answer('Erase disc'); await erasing })
      }
    }

    const prompt = async text => { await ask(c.bold('\n  → ' + text) + ' Press Enter when done… ') }
    const expect = (ok, message) => { if (!ok) throw new Error(message) }

    for (const k of cases) {
      if (albumOnly !== (k.id === 'md.transfer.spalbum')) continue
      if (only && !only.test(k.id)) continue
      // Checked before each case: the recorder can change mode during a run
      const caps = capabilities(await app.page(h => ({ ...h.summary(), himdAccessMode: h.landing.himdAccessMode })))
      const missing = k.needs.filter(need => !caps[need])
      if (missing.length) { results.push({ k, skipped: 'needs ' + missing.join(', ') }); continue }
      if (k.manual && !manualAllowed) { results.push({ k, skipped: 'needs hands (--no-manual)' }); continue }
      const started = Date.now()
      process.stdout.write(`  ${k.id.padEnd(30)} `)
      try {
        const offset = app.output.length
        await k.run({ page: app.page, prompt, expect, fixtures, readTags })
        if (k.id === 'md.transfer.fastersp') {
          const log = app.output.slice(offset).join('\n')
          if (/faster SP: not (supported|for)/.test(log)) {
            console.log(c.dim('SKIP  Recorded in regular SP'))
            results.push({ k, skipped: 'recorder does not support Faster SP' })
            continue
          }
          expect(log.includes('faster SP: on') && log.includes('faster SP: off'), 'Faster SP activation and removal were not confirmed')
        }
        const seconds = ((Date.now() - started) / 1000).toFixed(1)
        console.log(c.green('PASS') + c.dim(`  ${k.title} (${seconds}s)`))
        results.push({ k, ok: true })
      } catch (error) {
        console.log(c.red('FAIL') + `  ${k.title}\n      ${c.red(error.message.split('\n')[0])}`)
        results.push({ k, ok: false, error })
        if (albumOnly) {
          for (const line of app.output.filter(line => /upload-track:|upload-done|upload-error|\[utility\]|Transfer failed/.test(line)).slice(-16)) console.log(line)
        }
        // Leave nothing half-open for the next case
        await app.page(h => h.closeModals()).catch(() => {})
        const state = await app.page(h => h.state.status).catch(() => 'gone')
        if (!['ready', 'no-disc'].includes(state)) {
          console.log(c.red(`\nStopping: the recorder is ${state}.`))
          break
        }
      }
    }
  } finally {
    // Closing releases the recorder first (main logs how)
    if (!albumOnly && (!only || only.test('app.close'))) {
      await app.close()
      const released = app.output.find(line => /\[main\] closing:/.test(line)) || ''
      const ok = /recorder released/.test(released)
      console.log(`  ${'app.close'.padEnd(30)} ${ok ? c.green('PASS') : c.red('FAIL')}${c.dim('  Closing the window releases the recorder first')}${ok ? '' : '\n      ' + c.red(released || 'the window never reported closing')}`)
      results.push({ k: { id: 'app.close' }, ok })
    } else {
      await app.close()
    }
  }

  const passed = results.filter(r => r.ok).length
  const failed = results.filter(r => r.ok === false)
  const skipped = results.filter(r => r.skipped)
  console.log(`\n${c.bold(passed + ' passed')}, ${failed.length ? c.red(failed.length + ' failed') : '0 failed'}, ${skipped.length} skipped`)
  for (const r of skipped) console.log(c.dim(`  skipped ${r.k.id}: ${r.skipped}`))
  process.exit(failed.length ? 1 : 0)
}

main().catch(error => {
  console.error(c.red('\n' + error.message))
  process.exit(2)
})
