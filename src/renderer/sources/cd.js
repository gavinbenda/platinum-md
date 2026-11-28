// Audio CDs (src/main/cd). On macOS the OS exposes each track as a file;
// elsewhere the track is read from the drive to a WAV first.
const path = require('path')

module.exports = {
  id: 'cd',
  label: 'Audio CD',
  icon: 'fa-compact-disc',
  async fetch (file, ctx) {
    if (file.path) return file.path
    const { ipcRenderer } = require('electron')
    const { drive, number, lba, sectors } = file.ref
    const out = path.join(ctx.tempDir, `cd-track-${number}.wav`)
    const label = 'Reading track ' + number + ' from the CD'
    ctx.progress(label, 0)
    const onProgress = (_event, data) => { if (data.out === out) ctx.progress(label, data.percent) }
    ipcRenderer.on('cd-rip-progress', onProgress)
    try {
      const result = await ipcRenderer.invoke('cd-rip', { drive, lba, sectors, out })
      if (result.unreadable) {
        ctx.record('error', { action: 'Read CD', message: `${result.unreadable} unreadable ${result.unreadable === 1 ? 'sector' : 'sectors'} in track ${number} were replaced with silence` })
      }
    } finally {
      ipcRenderer.removeListener('cd-rip-progress', onProgress)
    }
    return out
  }
}
