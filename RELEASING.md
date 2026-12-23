# Releasing

Checks for in-app updates before a public release.

## Mac updates

Run `node --test test/updater/*.test.js` for the offline release and restart checks. A local ad-hoc build should only offer the manual download link.

Before a public rollout, test two signed releases with increasing versions on both Apple silicon and Intel. The tag must be `v` followed by the exact package version. The Mac build job runs `scripts/package-mac-updates.js` after signing and notarisation. A signed draft should contain the DMGs and matching versioned ZIP and JSON pairs for arm64 and x64. The updater ignores drafts. Keep prerelease tags marked as prereleases.

1. Start the older signed build from Applications with automatic checks enabled. Choose Later and confirm no archive downloads. Then choose Update in Help & updates and confirm it selects its own architecture and shows the restart action after staging.
2. During a transfer, confirm the restart button is unavailable and that no track or batch is stopped. After the transfer finishes, restart and check the installed version and recorder reconnection.
3. Repeat with Update, then On quit and a normal quit. Confirm the new version is present on the next launch.
4. Disable automatic checks and check manually. Confirm the offer appears without staging an update until Update is pressed.

## Linux updates

The release workflow signs x64 AppImage and DEB files with Ed25519. Keep the private PEM outside this repository. For release signing, configure the complete multiline PKCS#8 PEM as the GitHub Actions secret `LINUX_UPDATE_PRIVATE_KEY`. Only the public key in `src/main/linux-update-key.json` ships with the app. Back up the private key securely. Changing the public key without a transition release will strand installed copies on the old key.

1. Run `node --test test/updater/linux.test.js`. Tests use disposable keys. On a tagged build the tag must match the package version. A missing signing secret leaves manual downloads available. A mismatched key fails the signing step.
2. Inspect the release draft for a 64-byte .sig file next to each unchanged installer filename. Keep the installers and signatures together. An update with the wrong bytes, name, format or version must fail verification.
3. On a Linux desktop, upgrade between two signed releases using both the AppImage and the DEB. Verify Later, approval, recorder busy protection, authentication cancellation, restart, version and recorder reconnection. Check that the original AppImage filename is preserved. Windows must offer only a link.
