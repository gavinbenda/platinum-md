// Run with Electron, not Node. Exercises the renderer IPC -> main -> WASM
// worker boundary without opening or modifying a MiniDisc device.
const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('path')
const os = require('os')
const fs = require('fs')
const { transformSync } = require('@babel/core')
const { encodeAtrac3 } = require('../../src/main/atrac-encoder')
const { write } = require('../../bench/lib/wav')

const root = path.resolve(__dirname, '../..')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-electron-test-'))
app.setPath('userData', path.join(temp, 'profile'))
const wavPath = path.join(temp, 'test.wav')
write(wavPath, { sampleRate: 44100, data: [new Float64Array(44100), new Float64Array(44100)] })
const timer = setTimeout(() => app.exit(1), 30000)

app.whenReady().then(async () => {
  ipcMain.handle('atrac-encode', (_event, { wav, mode, encoder }) => {
    return encodeAtrac3(process.env.PMD_TEST_RESOURCES || path.join(root, 'resources'), wav, mode, encoder)
  })
  const window = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false }
  })
  await window.loadURL('about:blank')
  const { code } = transformSync(fs.readFileSync(path.join(root, 'src/renderer/atracdenc.js'), 'utf8'), {
    babelrc: false,
    configFile: false,
    presets: [['@babel/preset-env', { targets: { node: '18' } }]]
  })
  const result = await window.webContents.executeJavaScript(`(async () => {
    const exports = {};
    ${code}
    const wav = require('fs').readFileSync(${JSON.stringify(wavPath)});
    const results = [];
    for (const encoder of ['atrac-encoder', 'kai-h', 'atracdenc']) {
      for (const mode of ['LP2', 'LP4']) {
        const raw = await exports.encodeAtrac3(wav, mode, encoder);
        if (!Buffer.isBuffer(raw) || !raw.length) throw new Error('No encoded audio');
        results.push({ encoder, mode, bytes: raw.length });
      }
    }
    return results;
  })()`)
  console.log('Electron encoder IPC smoke passed:', result)
  window.destroy()
  clearTimeout(timer)
  app.exit(0)
}).catch(error => {
  console.error(error)
  app.exit(1)
})
