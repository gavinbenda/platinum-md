const fs = require('fs')
const path = require('path')
const { pipeline } = require('stream/promises')
const files = fs.promises

async function writeDump (output, chunks, blockSize, onProgress) {
  async function * audio () {
    let written = 0
    for await (const { data, total } of chunks) {
      yield Buffer.from(data)
      written += data.length
      if (onProgress && total > 0) onProgress(Math.min(100, Math.floor(written * 100 / (total * blockSize))) + '%')
    }
  }
  await pipeline(audio(), fs.createWriteStream(output, { flags: 'wx' }))
}

// Publish only completed audio. A hard link creates the name atomically without
// replacing anything. FAT and some network drives need an exclusive copy.
async function publish (source, destination) {
  const { dir, name, ext } = path.parse(destination)
  for (let i = 1; ; i++) {
    const target = i === 1 ? destination : path.join(dir, name + ' (' + i + ')' + ext)
    try {
      try {
        await files.link(source, target)
      } catch (error) {
        if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'ENOSYS'].includes(error.code)) throw error
        await files.copyFile(source, target, fs.constants.COPYFILE_EXCL)
      }
      return target
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
}

async function saveDownload (folder, name, format, receive, convert) {
  const stage = await files.mkdtemp(path.join(folder, '.pmd-'))
  try {
    const raw = await receive(stage)
    if (!raw) throw new Error('Download failed')
    const ext = format === 'RAW' ? path.extname(raw) : '.' + format.toLowerCase()
    const audio = format === 'RAW' ? raw : path.join(stage, 'converted' + ext)
    if (audio !== raw) {
      try {
        await convert(raw, audio)
      } catch (error) {
        const saved = await publish(raw, path.join(folder, name + path.extname(raw)))
        throw new Error(error.message + '. Original recording saved to ' + saved)
      }
    }
    return await publish(audio, path.join(folder, name + ext))
  } finally {
    await files.rm(stage, { recursive: true, force: true }).catch(error => console.warn('Download cleanup failed:', error.message))
  }
}

// A recovery retry near the start of a track can request a negative hour.
// netmd-js cannot encode a negative value in BCD and loops indefinitely.
// Limit the guard to this download, leaving the shared interface untouched.
function recoveryInterface (iface) {
  const guarded = Object.create(iface)
  guarded.gotoTime = (track, ...time) => {
    if (time.some(value => !Number.isFinite(value) || value < 0)) {
      throw new Error('Invalid service-mode seek before the start of the track')
    }
    return iface.gotoTime(track, ...time)
  }
  return guarded
}

module.exports = { saveDownload, writeDump, recoveryInterface }
