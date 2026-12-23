[![Build](https://github.com/gavinbenda/platinum-md/actions/workflows/build.yml/badge.svg)](https://github.com/gavinbenda/platinum-md/actions/workflows/build.yml)


# Platinum-MD

Platinum-MD is a free app for macOS, Windows and Linux that puts your music on NetMD and Hi-MD MiniDiscs and manages
what's on them. It converts almost any audio format, including FLAC, and can copy recordings back from the MZ-RH1 and
Hi-MD recorders.

**[platinum-md.app](https://platinum-md.app)** · [Download](https://github.com/gavinbenda/platinum-md/releases/latest)

![Platinum-MD sending an album to a Sony MZ-RH1](art/screenshot.webp)


#### Download & Installation

---

##### macOS

Download the Apple silicon or Intel DMG from [GitHub Releases](https://github.com/gavinbenda/platinum-md/releases). Open the DMG, drag Platinum-MD into Applications and launch it from there.

Versions through 2.0.0-alpha.3 can only link to a release. Install the first release with the new updater manually. After that, signed Mac releases check for updates at launch and every six hours. Choose **Update** to download the offered version, or **Later** to dismiss it without downloading. Choose **Restart & Update** to apply it immediately once recorder activity finishes. Once downloaded, the update also installs on normal quit.

Use **Settings → Help & updates** to turn off scheduled checks, check manually or accept a previously dismissed update. Stable builds skip prereleases. If a compatible update archive is missing, the app offers the installer instead.

---

##### Windows

Download the Windows x64 setup EXE from [GitHub Releases](https://github.com/gavinbenda/platinum-md/releases) and run it.

For NetMD, use [Zadig](https://zadig.akeo.ie/) to install WinUSB for the NetMD device if needed. Replacing the SonicStage driver prevents SonicStage from accessing the recorder until you restore that driver.

---

##### Linux

Download the x64 AppImage or DEB from [GitHub Releases](https://github.com/gavinbenda/platinum-md/releases). Install the first version with Linux update support manually.

Platinum-MD asks before downloading a new version. **Later** skips the download. **Update** downloads and verifies the package. After recorder activity finishes, choose **Restart & Update** to install it. Closing the app without installing discards the staged Linux download.

The AppImage needs a writable parent directory. DEB installs require PolicyKit (pkexec), dpkg and administrator approval. If your installation does not support in-app upgrades or the release has no signature, use the release page. Windows also uses the release page.

If the recorder is missing, check that your user has USB access to the recorder. Use a device-specific udev rule if needed.

---


## Features

* NetMD recording modes include SP stereo, SP Mono on compatible Sony and Aiwa portables, LP2 (132 or 105 kbps) and LP4 (66 kbps).
* SP Mono mixes both channels and uses a temporary recorder patch. The recorder encodes ATRAC1. LP2 at 105 kbps always uses Platinum-ATRAC and takes the same disc space as 132 kbps.
* LP2 at 132 kbps and LP4 with Platinum-ATRAC (default), [kai-h/atrac-encoder](https://github.com/kai-h/atrac-encoder) or atracdenc. All run locally. Gapless LP2/LP4 for albums.
* Sources: folders and files, audio CDs (with MusicBrainz lookup) and Plex.
* Rename, move, group and delete tracks; rename or erase the disc; import and export track lists.
* Download from the MZ-RH1 and Hi-MD recorders as FLAC, WAV, MP3 or the original ATRAC.
* Hi-MD supports MP3 with either access mode. Direct USB also supports Hi-SP, Hi-LP, LP2, LP4 and PCM. Platinum-ATRAC handles all Hi-SP and Hi-LP encoding.
* Experimental: faster SP transfers and downloads from other Sony portables (service mode), WLED lights.


## Troubleshooting

* Put a disc in the recorder before connecting it. A disc can take a few seconds to load.
* If the recorder isn't responding, unplug it and plug it back in, or switch it off and on. The app reconnects by itself.
* Weak batteries can make a recorder drop the connection during a transfer.
* On Windows, check that the WinUSB driver is installed (see above).
* On a Hi-MD recorder, a blank disc may be formatted as Hi-MD. To use it as a normal MiniDisc, set the recorder's disc mode
  to MD, usually under `Options` -> `Disc Mode`.
* Tracks sent from SonicStage may be protected, and can't always be deleted here.
* **Settings → Help & updates** lists the USB devices the app can see.

Found a bug, or have an idea? Please use the [issue tracker](https://github.com/gavinbenda/platinum-md/issues), and include
your recorder's model, your operating system and the version of Platinum-MD.


## Thanks

* [netmd-js](https://github.com/cybercase/netmd-js), [himd-js](https://github.com/asivery/himd-js) and
  [netmd-exploits](https://github.com/asivery/netmd-exploits), which talk to the recorders
* [linux-minidisc](https://github.com/vuori/linux-minidisc), which version 1 was built on
* [atracdenc](https://github.com/dcherednik/atracdenc) and [atrac-encoder](https://github.com/kai-h/atrac-encoder), the
  alternative ATRAC encoders

Massive thanks to all of the open source community who have contributed features/fixes to the project.


## Donate

I do this as a personal project, and a few people have expressed interested in donating to keep the project going, this will simply go back into buying test hardware and/or possibly coffee.

[![Donate](https://img.shields.io/badge/Donate-PayPal-green.svg)](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=XVS44CZYFPCJJ)

## Local development

You need Node 22.12 or newer in the 22.x line (`nvm use`), [Yarn Classic](https://classic.yarnpkg.com/) and a 64-bit
computer. macOS also needs the Xcode command line tools (`xcode-select --install`).

```bash
git clone https://github.com/gavinbenda/platinum-md
cd platinum-md
yarn install --frozen-lockfile
yarn build:ffmpeg      # once: FFmpeg isn't included in the repository
yarn dev
```

`yarn build:ffmpeg` compiles FFmpeg for your computer, so it needs a C compiler, `make`, `curl` and `pkg-config`. It runs on
macOS and Linux. The Windows version is cross-compiled on Linux with `scripts/build-ffmpeg.sh win-x64` (needs `mingw-w64`).

`yarn build` makes an installer in `build/` for the system you're on.

## Encoder integration checks

Run `npm test` for the encoder and transfer regression tests, `npm run lint`,
and `npm run test:encoder:electron` for an Electron IPC smoke test (no device needed).
The old `npm run unit` Karma suite still contains a boilerplate welcome-page test
and needs migration to the current Webpack/Electron stack; it is not the default test command.
See [encoder provenance and update instructions](resources/atrac-encoder/README.md).
