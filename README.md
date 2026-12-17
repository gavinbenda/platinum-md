[![Build](https://github.com/gavinbenda/platinum-md/actions/workflows/build.yml/badge.svg)](https://github.com/gavinbenda/platinum-md/actions/workflows/build.yml)


# Platinum-MD

> An easy-to-use, cross-platform, modern interface for managing NetMD Minidisc devices.
> This project aims to make transferring audio files to NetMD players seamless and automatic.
> Allowing for the highest possible quality SP transfers, Platinum-MD can convert your music from almost any format including FLAC.
> When using an MZ-RH1 - there is also the ability to transfer tracks back to your computer from MD.

![Screenshot](https://i.imgur.com/ZGFvO9p.png)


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


## Release Notes

Please report any feature requests or bug reports using the [Issues Tracker](https://github.com/gavinbenda/platinum-md/issues).


## Troubleshooting

* Use the Troubleshooter (click `settings` -> `help` -> `troubleshooter`) as a first step.
* Make sure you have a disk in the device before connecting.
* If the interface shows "Negotiating with device" but won't connect, click the `retry` button.
* If using Windows, ensure you've correctly installed the driver using Zadig (instructions above).
* Some discs origionally made with Sonic Stage may not allow for tracks to be deleted by Platinum-MD.
* Windows anti-virus software may sometimes incorrectly mark the app as a positive.
* Set disc mode to "MD" - on your MD device, this is ususally under `Options` -> `Disc Mode` -> set to `MD`. This is ususally only an issue when using a blank disc.
* Interfacing devices that are almost 20 years old will always be a little finnicky, so expect sometimes you may just have to un-plug/plug-in again or encounter odd USB issues.


## Known bugs / future Plans

* Some pre-recorded discs made with SonicStage may show as blank
* Transfering tracks to MZ-NH700 (and possibly other Hi-MD devices) in NetMD mode fails when using a blank disc formatted as MD using a Hi-MD device. This is a bug in linux-minidisc. To work around this issue, format the disc in a non-himd recorder, or record a short track onto the disc using the NH700 and hit stop to save TOC, eject and power off the device, then insert disc and connect to computer.
* Some devices sometimes incorrectly show no tracks on disc, if this occurs clic refresh on the netmd pane. If the issue persists unplug the device from the computer, eject the disk and power down the device, then retry.
* The USB interface sometimes just fails, this is hard to fix as it seems to be the device itself (just unplug/plug-in again).
* Gapless LP transfers support LP2 at 132 kbps and LP4 with Platinum-ATRAC or Kai’s encoder.


## Thanks

The Linux-Minidisc project (this is the most up-to-date Fork I've found, but there are many contributers):
<https://github.com/vuori/linux-minidisc/>

The ATRAC Encoder by @dcherednik
<https://github.com/dcherednik/atracdenc>

Massive thanks to all of the open source community who have contributed features/fixes to the project.


## Donate

I do this as a personal project, and a few people have expressed interested in donating to keep the project going, this will simply go back into buying test hardware and/or possibly coffee.

[![Donate](https://img.shields.io/badge/Donate-PayPal-green.svg)](https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=XVS44CZYFPCJJ)

## Local development

Use Node 22.12 or newer in the 22.x line (`nvm use`) and Yarn Classic.
Run `yarn install --frozen-lockfile` and `yarn dev`. The conversion tests use
the bundled FFmpeg for the host platform or an FFmpeg executable on PATH.

## Encoder integration checks

Run `npm test` for the encoder and transfer regression tests, `npm run lint`,
and `npm run test:encoder:electron` for an Electron IPC smoke test (no device needed).
The old `npm run unit` Karma suite still contains a boilerplate welcome-page test
and needs migration to the current Webpack/Electron stack; it is not the default test command.
See [encoder provenance and update instructions](resources/atrac-encoder/README.md).
