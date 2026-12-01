# Private macOS Developer ID qualification

PI 2.31 establishes a local preflight and an ad hoc baseline for [#268](https://github.com/rheiger/markWriter/issues/268), the private distribution study under [#125](https://github.com/rheiger/markWriter/issues/125). The private signing trial has a two-engineering-day budget. Keep the public release on its existing package path. Production signing and updater changes each require their own approval. Notarization is in the backlog.

## Reuse the existing signing identity

1. On the maintainer-controlled signing Mac, open **Keychain Access → My Certificates** and look for **Developer ID Application** under the intended Apple Developer team. Expand the entry and confirm the matching private key is under the certificate. A downloaded certificate alone cannot sign. An Apple Development, Developer ID Installer or Mac App Distribution identity cannot sign these app bundles and DMG. Prefer signing on the Mac that already holds the key. If moving to another Mac is necessary, the maintainer can use their existing protected backup and Apple's local identity import workflow. Keep the key, any backup, its password and signing logs containing account details within the maintainer's control. [Apple certificate guidance](https://developer.apple.com/documentation/technotes/tn3161-inside-code-signing-certificates) · [Apple identity transfer guidance](https://developer.apple.com/documentation/xcode/sharing-your-teams-signing-certificates)
2. Run the read-only preflight from the repo on that Mac. Pass the intended team ID as its single argument to narrow the query. Its output contains only a status and a count. Exit 0 reports a valid matching identity in the current keychain search list, 1 means pending and 2 means invalid arguments. A matching entry still requires the maintainer to confirm that the signing process can use the key. If there is no match, check the keychain search list, certificate validity, team, matching private key and Apple intermediate certificate. The maintainer can share the preflight status without sharing certificate names, fingerprints or credentials. [Apple Developer ID intermediate certificate](https://developer.apple.com/support/developer-id-intermediate-certificate/)

   ```sh
   tools/research/developer-id/preflight.sh
   tools/research/developer-id/preflight.sh EXPECTED_TEAM_ID
   ```

3. Before a signing trial, obtain specific authorization covering one exact private candidate and its private download route. Record the reviewed source commit, hosted build and manifest, input DMG SHA-256, architecture, signing host OS and Xcode version. Confirm an Apple silicon test Mac or fresh test VM snapshot with ordinary Gatekeeper settings, an isolated profile and a browser that marks downloads with quarantine. A snapshot previously used to approve the app cannot establish a fresh first launch.

## Signing one private candidate

In a private local shell, select the exact identity from `security find-identity -v -p codesigning` by comparing its Developer ID Application name and team to the intended identity. Use its certificate SHA-1 selector for `signing_identity`. Keep the selection local and keep shell tracing off.

Verify the reviewed input DMG against its manifest. Mount it read-only. Use `mktemp -d` to create a private working directory and make a `stage` subdirectory. Use `ditto` to copy the mounted `MarkWriter.app` to `"$stage/MarkWriter.app"`. Eject the input DMG after the copy. Add the normal installer shortcut with `ln -s /Applications "$stage/Applications"`. Use the reviewed candidate checkout for the commands below. Before signing, confirm the app and Quick Look identifiers, versions and arm64 executable architecture against the manifest. Inventory nested executable code. The baseline contains only the app executable and the Quick Look provider executable. If the candidate adds code, determine its signing order and entitlements before proceeding.

Use absolute paths for `stage` and the new `private_dmg`, outside the staging directory. Confirm `codesign --display --xml --entitlements -` yields no app entitlements and the reviewed Quick Look entitlement set on the input. The extension needs its sandbox, read-only user-selected file entitlement and WebKit network-client entitlement. Its renderer installs the existing offline policy. Avoid inheriting debug entitlements or adding runtime exceptions to get a passing launch.

```sh
app="$stage/MarkWriter.app"
extension="$app/Contents/PlugIns/MarkWriterQuickLook.appex"

codesign --force --options runtime --timestamp --sign "$signing_identity" \
  --entitlements native/quicklook/Preview.entitlements "$extension"
codesign --force --options runtime --timestamp --sign "$signing_identity" "$app"

tools/package-quicklook-macos.sh dmg "$stage" "$private_dmg"
codesign --timestamp --sign "$signing_identity" \
  --identifier com.markwriter.app.dmg "$private_dmg"
```

The app signature seals the already-signed extension. The DMG signature comes last once the image bytes are final. Apple's timestamp service requires network access from the signing Mac. [Apple distribution signing](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac/) · [Apple disk-image packaging](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution)

### Verify the finished artifact

1. Run `hdiutil verify "$private_dmg"` and `codesign --verify --strict "$private_dmg"`. Mount the finished DMG read-only and run `codesign --verify --strict "$extension"` and `codesign --verify --deep --strict "$app"` against the **mounted** paths. Verify the mounted app and provider executable SHA-256 values against the private staging copy and verify the bundled renderer bytes against the reviewed input. Recheck identifiers, versions and architecture. Compare the extension's XML entitlements with `native/quicklook/Preview.entitlements` via `plutil -p` and confirm the app's entitlement output is empty.
2. Inspect each of the three objects with `codesign -dvvv` and `codesign -d -r-`. Require the intended Developer ID Application authority, Apple trust chain and secure timestamp on each. Verify the team with the explicit requirement below. Require the expected identifiers and `runtime` flag on the app and extension. For a chain-and-team check, verify with `codesign --verify --strict -R "=$requirement" "$object"` using a requirement of the form below. Set the identifier independently for the app, extension and image. Retain sanitized outcomes plus the new DMG SHA-256, executable and renderer hashes, and CDHashes. [Apple signature verification and requirements](https://developer.apple.com/library/archive/technotes/tn2206/)

   ```text
   identifier "com.markwriter.app" and anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "EXPECTED_TEAM_ID"
   ```

### Test from a clean browser download

1. Download the exact signed image from the approved private route on the test Mac. Compare SHA-256 with the signing receipt and use `xattr -p com.apple.quarantine "$downloaded_dmg"` to confirm quarantine without copying its value into shared logs. Open the image normally, copy the app into an owned Applications folder in the disposable guest account, eject the image and inspect app quarantine. Record the installation result and whether the copy is quarantined. Use `syspolicy_check distribution "$installed_app"` where available as a diagnostic. Test opening through Launch Services with an isolated profile and a writable synthetic fixture. Run this in an ordinary logged-in test desktop so the confirmation or block is visible.

   ```sh
   profile=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-developer-id-profile.XXXXXX")
   open -n -a "$installed_app" --env "MARKWRITER_PROFILE_DIR=$profile" "$fixture"
   ```

   A Gatekeeper block is a qualification result. Record the macOS version, UI outcome and diagnostic status with quarantine intact. If it blocks, record launch and Finder tests as blocked for that download.
2. After a successful normal launch, confirm the synthetic document is open and quit normally. Use `pluginkit -m -ADvv -i com.markwriter.app.quicklook` to check the precise installed extension path. In Finder, invoke Quick Look on a disposable copy of [the components fixture](../native/quicklook/tests/fixtures/components/components.md). Confirm the preview shows the Gateway, Service and Storage diagram. While the preview is live, correlate its renderer request with the provider PID and the process's executable path, for example with `lsof -a -p "$provider_pid" -d txt`. The exact executable must belong to the installed candidate. A registration listing establishes discovery. The PID/path, renderer events, rendered diagram and unchanged fixture bytes establish the live Finder result.

   ```sh
   log stream --style compact --level info \
     --predicate 'subsystem == "com.markwriter.app.quicklook" AND category == "renderer"'
   ```

   Retain the correlated start and completion for the same request, a cropped preview, provider and renderer hashes and the fixture hash before and after. Keep raw signed artifacts and evidence private. Restore the clean guest snapshot after the run. The [SupportOS procedure](supportos-qualification.md) covers a separate offline release qualification.

## Notarization and GitHub delivery

Developer ID identifies the signer and seals the bytes. GitHub Releases can host the signed DMG and a SHA-256 checksum for comparing the download to the published artifact. For any separately approved public signing change, sign the final DMG before generating checksums and package metadata, document notarization status, and re-download the GitHub asset to verify the published bytes. The current public manifest and package checks are built around the existing ad hoc app and extension seals.

Gatekeeper also checks Apple's notarization policy. A signed DMG with notarization deferred can be blocked on first launch, especially when offline. Notarization applies to independent distribution from GitHub and is separate from App Store review. For later approved work, submit the signed final DMG via `xcrun notarytool submit` using a maintainer-managed local keychain profile, wait for acceptance and review its log. Staple and validate the ticket with `xcrun stapler`, then record a new final SHA-256. Re-run the clean quarantined download on the stapled image and test first launch offline to establish ticket availability without a network lookup. [Apple notarization workflow](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

## PI 2.31 baseline receipt

On 1 December 2026, the local preflight on arm64 macOS 27.3 (`26C5047e`) with Xcode 27.2 (`27B52`) reported zero valid Developer ID Application identities in the searched keychains. Syntax and pending exit 1 were checked both without a team filter and with a synthetic team. Invalid team and excess argument cases exited 2. An in-memory synthetic keychain listing verified the result count, exact team filtering and suppression of identity metadata. The ready path with a real identity is pending.

The [v2.30.2 public DMG](https://github.com/rheiger/markWriter/releases/tag/v2.30.2), source `e5d56b7e293430ed9738addc57d02dd3a8b560d0`, matched its manifest and release checksum `eebe8594f0b7a2412feeef8ffd3e09e378e5bda3a1dbcc6580fb209495762e0b`. The DMG passed `hdiutil verify` and mounted read-only. It has no DMG signature. The arm64 app and provider passed strict signature verification with ad hoc seals, version 2 sealed resources and no team identifier. The app had no entitlements. The provider had the three expected entitlements. The explicit Developer ID requirement compiled locally.

| Object | Bundle identifier | CDHash or SHA-256 |
| --- | --- | --- |
| App seal | `com.markwriter.app` | `ade82406b1ff26e76adb06cb3e7ae0448be765ba` |
| Quick Look seal | `com.markwriter.app.quicklook` | `a41d67621da7e43e22842ab476de68f40bbf01e3` |
| App executable | | `ed43cc3d063b4f003768d5e5ac747603b84ed5e85e7aacf16575febb2cf1650e` |
| Quick Look executable | | `ae203fd367dab87b8f222a3b85b79629d2c42354fbc2cfd073804d757194e492` |
| Quick Look renderer | | `e23a38603486adb6aa3aadcab9736436409c4530e64930483a15bc5ef9d23cc0` |

This local receipt covers package bytes and seals. Prior installed and SupportOS checks are recorded in the [tagged v2.30.2 qualification](https://github.com/rheiger/markWriter/issues/259#issuecomment-7295666990). Private qualification remains pending a usable local identity, explicit authorization for the exact candidate, and provision of a private route and clean test Mac or guest. Secure-timestamp and chain verification, the signed image, quarantined Gatekeeper outcome, ordinary app launch and live provider/renderer verification are pending. Notarization and stapling remain deferred.
