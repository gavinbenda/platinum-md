const fs = require('fs').promises
const path = require('path')
const os = require('os')

async function isHiMdRoot (dir) {
  if (!dir) return false
  try {
    const files = new Set((await fs.readdir(path.join(dir, 'HMDHIFI'))).map(name => name.toUpperCase()))
    for (const name of files) {
      const match = /^TRKIDX([0-9A-F]{2})\.HMA$/.exec(name)
      if (match && files.has('ATDATA' + match[1] + '.HMA') && files.has('MCLIST' + match[1] + '.HMA')) return true
    }
  } catch (error) {
    // A drive can be listed before its directory is readable.
  }
  return false
}

async function subdirs (dir) {
  try {
    return (await fs.readdir(dir)).map(name => path.join(dir, name))
  } catch (error) {
    return []
  }
}

async function candidates () {
  switch (process.platform) {
    case 'darwin': return subdirs('/Volumes')
    case 'win32': return 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => letter + ':\\')
    default: {
      const user = os.userInfo().username
      return (await Promise.all(['/media/' + user, '/run/media/' + user, '/media', '/mnt'].map(subdirs))).flat()
    }
  }
}

async function findHiMdVolume (preferred, list = candidates) {
  if (await isHiMdRoot(preferred)) return preferred
  const roots = await list()
  const ready = await Promise.all(roots.map(isHiMdRoot))
  const matches = roots.filter((_, i) => ready[i])
  return matches.length === 1 ? matches[0] : null
}

module.exports = { findHiMdVolume, isHiMdRoot }
