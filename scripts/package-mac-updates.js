// Run after electron-builder has signed, notarised and stapled both apps.
const { execFileSync } = require('child_process')
const { writeFileSync } = require('fs')
const { macFiles } = require('../src/main/mac-update')
const { version } = require('../package.json')

const tag = 'v' + version
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag) {
  throw new Error('Release tag must match ' + tag)
}
for (const arch of ['x64', 'arm64']) {
  const app = 'build/' + (arch === 'arm64' ? 'mac-arm64' : 'mac') + '/platinum-md.app'
  const files = macFiles(tag, arch)
  const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim()
  const built = run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', app + '/Contents/Info.plist')
  if (built !== version) throw new Error('Unexpected bundle version ' + built)
  run('lipo', app + '/Contents/MacOS/platinum-md', '-verify_arch', arch === 'x64' ? 'x86_64' : 'arm64')
  run('codesign', '--verify', '--deep', '--strict', app)
  run('xcrun', 'stapler', 'validate', app)
  run('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, 'downloads/' + files.zip)
  writeFileSync('downloads/' + files.feed, JSON.stringify({ url: files.url, name: version }))
}
