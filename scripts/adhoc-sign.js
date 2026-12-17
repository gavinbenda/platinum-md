// electron-builder afterPack hook. Without a signing certificate electron-builder leaves the Mac app
// with only the linker's signature on the main executable, which doesn't cover the rest of the bundle;
// once downloaded, macOS calls such an app "damaged" and offers no way to open it. An ad-hoc signature
// over the whole bundle makes it a normal unidentified-developer app instead, which can be opened from
// System Settings > Privacy & Security. With a certificate, electron-builder signs it properly afterwards.
const { execFileSync } = require('child_process')
const path = require('path')

exports.default = async function adhocSign (context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  require('./build-himd')(path.join(app, 'Contents/Resources/bin'))
  if (process.env.CSC_LINK || process.env.CSC_NAME) return
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
