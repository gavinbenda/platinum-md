// Compatibility shim for Electron 28 with legacy packages.
// electron-store@6 and other legacy packages expect
// `require('electron').remote` which was removed in Electron 14.
// Patch it to use @electron/remote instead.
const electron = require('electron')
if (!electron.remote) {
  electron.remote = require('@electron/remote')
}
