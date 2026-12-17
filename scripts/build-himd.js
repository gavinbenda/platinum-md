const { execFileSync } = require('child_process')
const path = require('path')
const fs = require('fs')

function buildHiMd (dir = path.join(__dirname, '../resources/mac/bin')) {
  if (process.platform !== 'darwin') return
  fs.mkdirSync(dir, { recursive: true })
  execFileSync('xcrun', ['clang', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
    '-O2', '-fobjc-arc', '-framework', 'Foundation', '-framework', 'IOKit', '-framework', 'IOUSBHost',
    path.join(__dirname, '../resources/mac/himd-usb.m'), '-o', path.join(dir, 'himd-usb')], { stdio: 'inherit' })
}

if (require.main === module) buildHiMd()
module.exports = buildHiMd
