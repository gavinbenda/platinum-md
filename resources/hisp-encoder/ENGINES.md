# Platinum-ATRAC for Hi-MD

Hi-SP (256 kbps) and Hi-LP (64 kbps) always use the standalone Platinum-ATRAC
worker. The LP2 / LP4 preference applies only to ATRAC3. There is no
Hi-MD engine selector, environment override or fallback.

Run `./build-standalone-worker.sh` in the platinum-atrac-himd checkout.
Copy `worker.js` and `platinum-himd.wasm` together from
`encoder/target/standalone-worker/` into this directory. Run
`npm run test:encoder` to compare the standalone output with the Sony
impulse file digests. These tests cover specific inputs. Playback has
also been checked on a real player.
