# PI 2.41 release qualification

[Tracker #370](https://github.com/rheiger/markWriter/issues/370) · [PR #374](https://github.com/rheiger/markWriter/pull/374) · [Previous release](https://github.com/rheiger/markWriter/releases/tag/v2.40.2) · [Planning lessons](../plans/README.md#lessons-from-pi-241)

## Outcome

[2.41.1](https://github.com/rheiger/markWriter/releases/tag/v2.41.1) was the only product patch. Finder can distinguish fields, comments, section headings and simple macro references in a convincing RPM spec. The short `example.spec` remains plain. The [two sample exercises](../examples.md#task-inventory) brought the 30-task inventory to 19 existing, five partial, zero missing and six non-file tasks. The archive still has 51 entries and matches v2.40.2 byte for byte.

## Which build passed

[Independent review](https://github.com/rheiger/markWriter/issues/370#issuecomment-7893436002) checked the final packages. The [reviewed head](https://github.com/rheiger/markWriter/commit/9d2eca81d476a8f50b515544be88fdc397400515), [test merge](https://github.com/rheiger/markWriter/commit/a5adf9d70ec12ad6f84f56f69d993cd972ad76d3) and [merged main](https://github.com/rheiger/markWriter/commit/842e294593e6f3dfc486f8cd130b664357b95991) share tree `6db0b3af26580562645dbfd058041372fafd5a1a`. The annotated [v2.41.1 tag](https://github.com/rheiger/markWriter/tree/v2.41.1) points to the merged commit. Main and the tag each passed 13 hosted jobs. Their installers were verified separately.

| Revision | Workflows | Original failures |
| --- | --- | --- |
| [Main](https://github.com/rheiger/markWriter/issues/370#issuecomment-7892815889) | [Quality and native builds](https://github.com/rheiger/markWriter/actions/runs/50665003275) · [Installers](https://github.com/rheiger/markWriter/actions/runs/50665003273) · [Shell previews](https://github.com/rheiger/markWriter/actions/runs/50665003283) | PackageKit held the Debian package manager lock during the GNOME test. The second run confirmed the thumbnail disappeared after removal. |
| [Tag](https://github.com/rheiger/markWriter/issues/370#issuecomment-7893099587) | [Quality and native builds](https://github.com/rheiger/markWriter/actions/runs/50667894306) · [Installers](https://github.com/rheiger/markWriter/actions/runs/50667894363) · [Shell previews](https://github.com/rheiger/markWriter/actions/runs/50667894388) | Ubuntu could not identify a visible editor window before the first click. The macOS live update request was rate-limited. Both jobs passed on the second attempt. |

| Tagged installer | Successful job and attempt | Package and installed evidence IDs |
| --- | --- | --- |
| Windows x64 | [156345044974](https://github.com/rheiger/markWriter/actions/runs/50667894363/job/156345044974) · 1 | 17383945243 and 17383526842 |
| Ubuntu 26.04 x64 | [156351162417](https://github.com/rheiger/markWriter/actions/runs/50667894363/job/156351162417) · 2 | 17384272135 and 17384720723 |
| macOS arm64 | [156351162611](https://github.com/rheiger/markWriter/actions/runs/50667894363/job/156351162611) · 2 | 17384911000 and 17383994689 |

| Platform | Installer SHA-256 | Executable SHA-256 |
| --- | --- | --- |
| macos-arm64 | `67d3dff875927e71db683deb4923f37c463921a1f3eee7de894c5f188d1e579a` | `9ffa23710e316ffa04f7733faf81aec1d9aac94369536e166f5c1a22af1da493` |
| ubuntu-26.04-x64 | `758ca74845e84543aab4ee20babe6f60c7567f9066188fdad12ef7a6bf509df8` | `46c628d4e826280ce07e13394e9fec7eaf0297f1132e1724a8d2394c94764c83` |
| windows-x64 | `c48f98b7e106171e0db8e862b5aba7797b626a60f929a9a1c93fb5375a0875a8` | `2d16e6c96b484565a20cd0af9e59bc231e0135319c4c1256b504c3e33acd8e0f` |

The 38 files referenced by the installed checks matched their digests. Each platform passed online and offline update checks and profile rollback to v2.40.2. Windows also passed a separate rollback test with a historical installer. The macOS app carries an ad hoc signature and lacks notarization. The Windows installer is unsigned. See the [installation guide](../install-2.41.md).

## Desktop evidence

The Windows and Ubuntu native tests moved edited LF and CRLF copies between real windows, checked ownership and independent Undo and Redo, then saved, reopened and compared the bytes. The font exercise measured the same paragraph across four views through Cancel, changes to each font, restart and reset. The tests supplied file paths directly. They did not exercise the operating system’s file chooser.

The [upgrade](https://github.com/rheiger/markWriter/issues/371#issuecomment-7893572700) and [clean install](https://github.com/rheiger/markWriter/issues/371#issuecomment-7893876762) used the exact tagged DMG in an offline macOS 27.2.1 guest. Each covered Space and the Preview pane in Light and Dark, with one positive and one ambiguous file per surface and theme. Across 16 scored captures we observed four token colors on the rich fixture and readable literal text on the two-line control. A new selection replaced a stale pane capture. Two tiny pane notices needed visual inspection after OCR missed them.

The clean install used a different path and fresh profile under the same synthetic account. All 19 clean-session renderer log entries named the old upgrade path. The old app was absent. The running process mapped the verified clean executable, as confirmed by its file identity, digest and registration on that boot. The reason for the stale log string remains unknown. The renderer omits filenames, so selections and capture times supplied that part of the evidence.

During the upgrade, normal Open delivered a synthetic spec to TextEdit. Both app removals briefly left relocated registration records. Each scoped unregister command reported `-10814` after a provider lookup already returned no matches. Cold checks established removal. Both spec controls had no default app before installation or after removal. Explicit TextEdit delivery worked after removal and left that state unchanged.

After normal shutdown, the restored guest disk and auxiliary storage matched the preboot copies. The source guest hashes were unchanged. The disposable clone was left stopped. There was no boot after the final restore.

## Publication and conclusion

[Public verification](https://github.com/rheiger/markWriter/issues/370#issuecomment-7893908864) matched all 20 public files to the reviewed draft and tag builds. The [checksum file](https://github.com/rheiger/markWriter/releases/download/v2.41.1/SHA256SUMS) has SHA-256 `b22ab0a7d2137dc43dcac44aa3cc3ce481d70ad3dbd2df50923bdcc613fe3beb`. Live anonymous discovery using the macOS source tests offered the correct DMG to v2.40.2 and reported v2.41.1 current.

The release completed the three bounded stories. The broader Finder, shell and sample work remains open. From [tracker creation](https://github.com/rheiger/markWriter/issues/370) to publication took 3 hours 52 minutes 45 seconds, including 24 minutes 47 seconds between PR readiness and merge. Desktop permission was requested in one batch. Existing guest permissions sufficed without a new OS grant.

| Hosted checks | Elapsed | Jobs repeated | Combined runtime of repeat jobs |
| --- | --- | --- | --- |
| Candidate and PR | 46m 55s | 3 | 47m 46s |
| Main | 23m 52s | 1 | 5m 23s |
| Tag | 38m 23s | 2 | 35m 26s |

These spans overlap other work and exclude the [earlier draft-transfer rehearsal](https://github.com/rheiger/markWriter/issues/372#issuecomment-7890677048). Job creation to start took 1–21 seconds. Repeated jobs consumed 88 minutes 35 seconds of runner time. For the next iteration, capture visible window titles and process IDs at the first failed X11 lookup using synthetic fixtures. Preserve any retry time supplied by the update service. Keep both the exact window match and the live update check.
