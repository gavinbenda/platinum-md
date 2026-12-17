// Starts the dev app (or, with PMD_APP=<path to an installed app's executable>,
// that copy: a release build as downloaded) with remote debugging and drives its window over the
// Chrome DevTools protocol: page(fn, ...args) runs fn inside the window (with
// the test helpers from page-helpers.js as its first argument) and returns
// its result. The main process's output is kept, for checks on it.
const { spawn } = require('child_process')
const http = require('http')
const path = require('path')
const fs = require('fs')
const WebSocket = require('ws')

const PORT = 9229 + 4 // away from the dev app's usual 9223 and node's 9229
const ROOT = path.join(__dirname, '..', '..')
const APP = process.env.PMD_APP
const HELPERS = fs.readFileSync(path.join(__dirname, 'page-helpers.js'), 'utf8')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function targets () {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${PORT}/json`, res => {
      let body = ''
      res.on('data', d => { body += d })
      res.on('end', () => { try { resolve(JSON.parse(body)) } catch (e) { reject(e) } })
    }).on('error', reject)
  })
}

async function launch ({ log = () => {} } = {}) {
  const output = []
  const args = [`--remote-debugging-port=${PORT}`]
  if (process.env.PMD_TEST_PROFILE) args.push('--user-data-dir=' + process.env.PMD_TEST_PROFILE)
  const group = !APP && process.platform !== 'win32'
  const child = APP
    ? spawn(APP, args, { cwd: ROOT, env: process.env })
    : spawn('npm', ['run', 'dev', '--', ...args], { cwd: ROOT, env: process.env, detached: group })
  const collect = data => {
    for (const line of String(data).split('\n')) {
      if (!line.trim()) continue
      output.push(line)
      if (line.includes('[utility] faster SP')) log(line.trim())
    }
  }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)

  let ws = null
  let id = 0
  const pending = new Map()

  async function connect () {
    for (let i = 0; i < 180; i++) {
      try {
        const page = (await targets()).find(t => t.type === 'page' && t.url.startsWith(APP ? 'file://' : 'http://localhost:9080'))
        if (page) {
          ws = new WebSocket(page.webSocketDebuggerUrl)
          await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
          ws.on('message', raw => {
            const msg = JSON.parse(raw)
            if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
          })
          return
        }
      } catch (error) {
        // not up yet
      }
      await sleep(1000)
    }
    throw new Error('The app window never appeared')
  }

  function send (method, params = {}) {
    return new Promise(resolve => {
      id += 1
      pending.set(id, resolve)
      ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async function evaluate (expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.result.exceptionDetails) {
      const ex = r.result.exceptionDetails
      throw new Error((ex.exception && ex.exception.description) || ex.text)
    }
    return r.result.result.value
  }

  // Run fn(h, ...args) in the window; h is the helper object
  async function page (fn, ...args) {
    const json = JSON.stringify(args)
    return evaluate(`(async () => { ${HELPERS}; const h = window.__hw; return await (${fn.toString()})(h, ...${json}) })()`)
  }

  async function ready () {
    for (let i = 0; i < 120; i++) {
      const ok = await evaluate('(() => { const r = document.querySelector("#app"); return !!(r && r.__vue__ && (window.__pmdBus || ' + !!APP + ')) })()').catch(() => false)
      if (ok) return
      await sleep(1000)
    }
    throw new Error('The app never finished loading')
  }

  log('Starting the app…')
  await connect()
  await ready()
  // Bootstrap dialogs use animation frames to become visible. An occluded
  // test window can otherwise stall indefinitely before the confirm button.
  await evaluate("require('@electron/remote').getCurrentWebContents().setBackgroundThrottling(false)")

  async function close () {
    try { await evaluate('setTimeout(() => window.close(), 50); 1') } catch (error) { /* already gone */ }
    for (let i = 0; i < 15 && !output.some(l => /\[main\] closing:/.test(l)); i++) await sleep(500)
    try { ws.close() } catch (error) { /* ignore */ }
    if (group && child.exitCode === null) process.kill(-child.pid, 'SIGTERM')
    else child.kill()
  }

  return {
    page,
    evaluate,
    close,
    output,
    screenshot: async file => {
      const r = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'))
    }
  }
}

module.exports = { launch, sleep, PORT }
