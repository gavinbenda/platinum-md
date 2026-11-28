# Hardware test plan

What to check on real recorders before a release. The automated tests (`npm test`) cover the
encoders, title/group logic and the device orchestrator against a fake recorder; this covers what
only hardware can show. Use a disc you don't mind writing to.

## Setup

- `yarn && yarn build:ffmpeg && yarn dev` (or a packaged build, see the last section)
- A few short audio files (FLAC/MP3/WAV), ideally one album folder with tags and cover art
- Keep **History** open: every step below should leave an entry there, failures included
- Note for the results table: recorder, OS, build (dev/packaged, commit)

## 1. Automated suite (`npm run test:hardware`)

Drives the real app against the connected recorder: it starts the dev app, runs every case the
recorder supports, prints PASS/FAIL/SKIP per case and closes the app. Close any running dev copy
first. On MD it needs a disc it may erase (it asks), and leaves it blank. Steps that need hands
(lock tab, eject, unplug) are asked for in the terminal; `--no-manual` skips them, `--only <regex>`
picks cases, `--list` lists them. The cases are in `test/hardware/cases.js`.

It covers most of sections 2 to 7 below. Still by hand: 2.6 (wrong mode), 3.6 (not enough space),
drag to reorder, and the packaged build (section 8).

## 2. Connection (the orchestrator)

| # | Do | Expect |
|---|----|--------|
| 2.1 | Start the app with the recorder already plugged in | "Connecting…", then the listing. No error |
| 2.2 | With the app open, unplug the recorder | "No NetMD recorder connected" within ~1 s; header shows no device; History: disconnect |
| 2.3 | Plug it back in | Connects by itself; listing back |
| 2.4 | Eject the disc (app in the background), switch back to the app | "No disc"; insert a disc → listing appears by itself within a few seconds |
| 2.5 | Swap to a different disc while the app is in the background, switch back | The new disc is listed |
| 2.6 | Connect a Hi-MD recorder in MD mode, or an MD recorder in Hi-MD mode | Says which mode to switch to; nothing is read |
| 2.7 | Swap the disc, then (without switching away from the app) rename a track | Refused with "The disc in the recorder has changed…"; nothing written; new disc listed |

## 3. Transfers

| # | Do | Expect |
|---|----|--------|
| 3.1 | Send one track in SP | Progress moves; track appears at the end with the right title and SP |
| 3.2 | Same in LP2, then LP4 | Plays on the recorder; mode column shows LP2/LP4 |
| 3.3 | Send an album (3+ tracks) in LP2 or LP4 with Gapless on | All arrive in order; no gap heard between tracks (the suite checks a cut tone's joins: `md.transfer.gapless.joins`) |
| 3.4 | Choose a group as the target, send a track | Track lands inside that group |
| 3.5 | Start a batch, press Stop | Stops after the current track; History: "stopped, n of m" |
| 3.6 | Select more than fits on the disc | "Not enough space" offer; only the ones that fit are sent |
| 3.7 | Unplug during a transfer | Transfer failed in History; panel shows no recorder; replug reconnects (a partial track may exist) |
| 3.8 | Type-S portable only: Experiments > Faster SP on, send SP | Noticeably faster; track plays; recorder behaves normally afterwards |

## 4. Edits

| # | Do | Expect |
|---|----|--------|
| 4.1 | Rename a track inline (click title, Tab to the next) | Saved; listing doesn't blank |
| 4.2 | Rename with Japanese text | Shows correctly on the recorder (full-width title) |
| 4.3 | Rename the disc (with groups on the disc) | Title changes; groups kept |
| 4.4 | Move a track with the Move dialog, and by dragging | Order correct; group ranges still right |
| 4.5 | Create a group, rename it, ungroup it | Shown on the recorder too |
| 4.6 | Delete one track, several, and a group with its tracks | Correct tracks gone; later groups still point at the right tracks |
| 4.7 | Import titles from a CUE/text file | Preview first; only titles change |
| 4.8 | Erase disc (spare disc!) | Empty disc, no title |

## 5. Downloads

| # | Do | Expect |
|---|----|--------|
| 5.1 | MZ-RH1/M200: download one track as FLAC, one as MP3 | Files in the download folder; tags: title, artist, album, track n/N |
| 5.2 | Other Sony/Aiwa portable with the setting off: press Download | Settings open on Experiments; message names the recorder; the option has a red border |
| 5.3 | Turn it on and download | Slower, but the file plays; recorder behaves normally afterwards |
| 5.4 | Unplug during a download | Download failed in History; replugging reconnects |

## 6. Playback

Play, pause, stop, next, previous from the header, and play from a track row. The recorder follows;
the panel stays ready.

## 7. Hi-MD

| # | Do | Expect |
|---|----|--------|
| 7.1 | Mounted drive mode: send an MP3, rename, move, delete | As for MD |
| 7.2 | Direct USB mode (Linux, or macOS with the admin prompt): send LP2 and PCM | Plays on the recorder |
| 7.3 | Download a track | Plays |

## 8. Packaged build

`yarn build:dir`, open the app from `build/`, then repeat 1 (core smoke can't be pasted there: do
3.1, 4.1, 4.6 and 5.1 by hand). This checks the upload utility, ffmpeg and the encoders load from
the packaged app.
