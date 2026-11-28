// Where the bundled audio-only ffmpeg lives (built by scripts/build-ffmpeg.sh).
// Plain CommonJS so the renderer, tests and bench scripts can all use it.
//   packaged: <resources>/ffmpeg/ffmpeg[.exe]   (electron-builder extraResources)
//   dev:      resources/ffmpeg/<os>-<arch>/ffmpeg[.exe] in the repo
// PMD_FFMPEG overrides both; a plain "ffmpeg" from PATH is the last resort.
const fs = require('fs')
const path = require('path')

const OS_NAMES = { darwin: 'mac', win32: 'win', linux: 'linux' }

function targetName (platform = process.platform, arch = process.arch) {
  return `${OS_NAMES[platform] || platform}-${arch}`
}

function ffmpegPath (env = process.env) {
  if (env.PMD_FFMPEG) return env.PMD_FFMPEG
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const candidates = []
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'ffmpeg', exe))
  candidates.push(path.join(process.cwd(), 'resources', 'ffmpeg', targetName(), exe))
  return candidates.find(candidate => fs.existsSync(candidate)) || exe
}

module.exports = { ffmpegPath, targetName }
