// Finding a Hi-MD recorder's disc when the OS has mounted it as a drive: the
// drive with an HMDHIFI folder at its root.
const fs = require('fs')
const path = require('path')
const os = require('os')

const isHiMdRoot = dir => {
  try {
    return !!dir && fs.statSync(path.join(dir, 'HMDHIFI')).isDirectory()
  } catch (error) {
    return false
  }
}

const subdirs = dir => {
  try {
    return fs.readdirSync(dir).map(name => path.join(dir, name))
  } catch (error) {
    return []
  }
}

function candidates () {
  switch (process.platform) {
    case 'darwin': return subdirs('/Volumes')
    case 'win32': return 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => letter + ':\\')
    default: {
      const user = os.userInfo().username
      return [...subdirs('/media/' + user), ...subdirs('/run/media/' + user), ...subdirs('/media'), ...subdirs('/mnt')]
    }
  }
}

// The mounted Hi-MD disc's root, or null
function findHiMdVolume () {
  return candidates().find(isHiMdRoot) || null
}

module.exports = { findHiMdVolume, isHiMdRoot }
