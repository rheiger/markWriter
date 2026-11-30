# PI 2.28 local editing-session study

**Decision: Defer a product change.** The APFS experiment gave two cooperating processes one marker and preserved an independent recoverable draft under the tested failures. The next study should qualify a stable per-user registry and the exact production reservation and recovery boundaries on APFS, a named local filesystem on Ubuntu 26.04 and NTFS. [Research #242](https://github.com/rheiger/markWriter/issues/242) · [PI #243](https://github.com/rheiger/markWriter/issues/243) · [Research backlog #240](https://github.com/rheiger/markWriter/issues/240)

## Current MarkWriter behavior

- Native Open resolves the path under the process's window-service mutex. An already opened path returns its existing window and tab. Workspace restoration reclaims each path and can retain a dirty document as a detached copy if the in-process claim is unavailable. The tab move records source and destination workspaces together before transferring the tab and live histories. [Native window service](../../src-tauri/src/window_service.rs) · [Window state](../../src-tauri/src/window_service/state.rs) · [Workspace persistence](../../frontend/src/lib/persistence.ts)
- Linux computes a profile-specific GApplication identity and forwards a normal second launch over the desktop session bus. Windows uses a profile-specific named pipe and verifies the peer. macOS handles Launch Services documents through `RunEvent::Opened`. Cross-profile sessions require distinct process and executable evidence. [Linux routing](../../src-tauri/src/linux_open.rs) · [Windows routing](../../src-tauri/src/windows_open.rs) · [Tauri entry point](../../src-tauri/src/main.rs)
- Save captures the owner ID, revision, content and destination. Native owned Save checks the saved baseline after staging and confirms the current disk observation before replacement. Explicit backup secures the preimage before committing the write. Save As observes the destination and moves the in-process claim only after successful native I/O. A newer draft remains dirty when an older capture completes. [Frontend Save queue and Close](../../frontend/src/store/useAppStore.ts) · [Disk observations](../../src-tauri/src/document_disk.rs) · [Explicit Save](../../src-tauri/src/document_disk/backup.rs)
- The debounced workspace checkpoint, saved baseline and explicit-Save preimage have different lifetimes. Restart checks disk bytes and detaches drafted edits on conflict. Explicit Discard persists the reduced workspace before releasing the in-process claim. Unflushed keystrokes can be lost on abrupt exit. [Restart behavior](../../frontend/src/lib/session.ts) · [Ownership contract](../document-ownership.md)

## Proposed marker and available choices

The [design recorded before prototyping](https://github.com/rheiger/markWriter/issues/242#issuecomment-7275252665) uses a registry shared by two private profiles. The experiment puts it under a new scratch directory on local APFS. A stable guard inode serializes cooperating processes via `flock`. A worker flushes a complete temporary record and uses a same-directory hard link to publish it exclusively. Files use mode 0600 inside private 0700 directories. Readers reject unsafe marker/guard types, incompatible or malformed records, ambiguous matches and unavailable evidence. A production registry location, guard lifetime and durability remain open.

The record identifies a canonical slot and observations of device, inode and birth time. It includes a random token, host and boot identities, and PID with the kernel's start timestamp. A verifiable same-boot process/start pair is live. A verified prior boot on this host, absent PID, or different start timestamp is stale. Identity failures, unsafe storage, ambiguous matches or a foreign host are unknown. Cleanup rechecks the exact recorded data and liveness under the guard. A user-approved cleanup retires the marker without deleting backup history. The prototype assumes cooperating instances of one account and bounded synthetic records.

| Choice | Testable result |
| --- | --- |
| Read-only | Open available disk bytes without taking a writable claim or replacing an original. |
| Edit anyway | Require a visible conflict warning and acknowledgment. A bypass does not gain the other session's claim. Explicit Save compares its own saved baseline and preserves the draft if it disagrees with disk. |
| Recover | Verify the referenced checkpoint and open a detached copy. Show missing, damaged or incompatible evidence and allow a separate copy when correspondence with disk is uncertain. |
| Confirm stale cleanup | Present the observed owner, require confirmation, recheck the exact marker under the guard and remove only a still-confirmed stale record. |
| Cancel | Leave the original, draft, preimage and ownership untouched. |

The experiment models these choices as explicit commands. Read-only returns a digest, and “editing with warning” is a state for a future UI. Window moves change the model's window association while preserving its identity and ownership token. The released app continues to use its existing process-local contracts.

## Reproduce

Run these from the repository root on arm64 macOS using an ordinary user with local APFS temporary storage and Python 3.10 or later. The native driver also needs the macOS Swift toolchain and a logged-in desktop with MarkWriter closed. Both scripts create a new private scratch directory and print its location. Preserve the failed and passing directories for diagnosis. The commands use generated fixtures and never open user documents.

```sh
python3 tools/research/session-ownership/run_experiment.py
python3 tools/research/session-ownership/native_macos.py /absolute/path/to/MarkWriter-2.27.3-macos-arm64.dmg
```

The prototype creates real child processes and requires both to acknowledge readiness before releasing a common barrier. The native driver verifies the public package and bundle, checks the executable path for each process, and opens the same fixture in two disposable profiles. It runs ordinary same-instance Launch Services forwarding separately. Before sending each warm Open, it checks that the verified experiment app is the only running MarkWriter instance. External native commands have explicit deadlines. The tool directory is outside ordinary startup, IPC and packages.

## Prototype receipts

On macOS 27.3 (26C5047e) arm64, boot `B32CB65A-973E-40AC-B277-F4F99EF164D7`, APFS case variants resolved to the same observed identity. The final prototype replay used LF workers `60033` and `60034` with restart workers `60039`, `60042` and `60045`, and CRLF workers `60051` and `60052` with restart workers `60057`, `60060` and `60063`. The first two restarts reused the crashed owner’s disposable profile sequentially. The final restart reused the profile whose document was discarded. Both fixtures contained non-ASCII text, two hard-break spaces and no final newline. The table records distinct bytes at the second restart after an outside replacement. Each cell is SHA-256.

| Record | LF | CRLF |
| --- | --- | --- |
| Outside replacement at the original path | `e99917ef62f8ec7814051cef5f9835fd2e234258e71beb872e454cb8de5ae564` | `6511089dfd4c843562bccd4ce7d8bb6056363ccefe0ac662ca1083b7f7145b5d` |
| Captured saved baseline | `34c5e62663c350fe891d860df1db0efd0a3ae28eea5fe0ae819889bc29a7520b` | `016a8117df4d8dc864e569a2530b93950950bed94046c621c73444789c29dc8d` |
| Surviving dirty revision | `f0f35b132432b7a5c0adef869cd97513b3ba2227fb0aa442f7806ebe593ecaab` | `4c35adc697ab6f19f3ecbbeade63dc775207f056a5f618932708c86eadb370e0` |
| Retained explicit-Save preimage | `59528c767716a63bf90b26eed3198b53558edda81358c69bb82dfa067f26be98` | `b682c9c0aeb3aa49edf2746c2781248e6ba2881f2c1464ff340bed8dfb5d87a0` |

| Case | Observed in both prototype runs |
| --- | --- |
| Contention and aliases | Exactly one claim. Second worker observed the live marker by exact path, symlink, hard link and case variant. A duplicate Open in the claiming worker returned the same document. A hard link retained old bytes on atomic replacement and still referred to the original observed identity. |
| Live and unknown ownership | Read-only and Cancel left the marker unchanged. Edit anyway retained its own draft and refused replacement after a disk edit. Live, unknown-host and changed markers survived cleanup attempts. |
| Crash and two restarts | `SIGKILL` after the verified checkpoint. An attempted newer checkpoint hit real permission denial and did not replace the last available checkpoint. Two sequential relaunches observed staleness. The first recovered the exact newer draft and exited. The second observed external edits, deletion and replacement while leaving the external bytes and the draft intact. |
| Missing evidence and owner identity | Missing, corrupted and unreadable drafts returned recovery unavailable. Missing or damaged baselines left the valid draft detached with uncertainty. A substituted live PID with the dead worker's start time appeared stale. An injected prior boot on the same host was stale. A different host UUID was unknown. These last tests inject records, without forcing PID reuse or rebooting the Mac. |
| Save As, move, Close and Discard | Another worker's live destination refused Save As. An injected post-reservation failure preserved the source claim, draft and destination bytes. A new destination wrote exact bytes and inherited ownership. Closing a bypass left the other worker's marker intact. Moving preserved the token and document. Discard retired its checkpoint and claim. The worker exited before the same profile restarted and confirmed retirement. The earlier explicit-Save preimage remained readable. |
| Storage and cleanup | Real marker permission denial yielded unknown. Occupied/corrupt and symlink names stayed untouched. An interrupted publish left an unpublished stage and released the guard through process exit. A fresh claim then succeeded. Confirmed stale cleanup was idempotent and left a newer marker and the unrelated sentinel intact. |

An optional same-volume APFS `clonefile` and ordinary copy each produced the exact initial bytes and allowed independent modification. Repeating the clone into an existing name failed without clobbering it. All three files reported 8504 `st_blocks` for this payload, which does not establish physical space savings. File ownership checks are independent of clone availability.

## Native baseline

The [original successful native replay](https://github.com/rheiger/markWriter/tree/c3bd9cb59316793c1e9381e30d981a67a1f0ef95/tools/research/session-ownership) used the downloaded public v2.27.3 arm64 DMG verified at `165c359dfa401626e846588b2ceedd27c9922b16f9bc4913e6a2ae33cc3821bd`. The strictly verified sealed app copy ran from isolated scratch. Its main executable SHA-256 was `7292564ff7301e3264b19ec048e2e4baa91981a8d52108828d4bfe1c6518d324`. This was actual desktop execution of the packaged app without a system-wide installation.

Ordinary warm Launch Services forwarding kept PID `58691` and delivered a second file to the existing profile. Reopening the first file activated its original tab UUID `5ab95040-f3e0-4180-8fd4-78ba96d1ef4b`. Two named tabs remained. The initial attempt to combine cold launches and document delivery with simultaneous `open -n` calls started two instances but left their scratch workspaces without the requested document. The reproducible native driver waits for each verified process and uses a barrier before sending native Open Documents Apple events directly to their PIDs. This isolates process contention from the failed cold fan-out.

| Native variant | Distinct process IDs and profiles | Observed baseline and original SHA-256 |
| --- | --- | --- |
| LF | `58733` in process-a and `58734` in process-b. The Open calls were released 1.81 ms apart. | `d11cc7872da4b10d773805a2189281c29b96f2e5fc851ef01e63adfeb5d21c67` |
| CRLF | `58757` in crlf-process-a and `58758` in crlf-process-b. The Open calls were released 1.29 ms apart. | `c8910681e9349d3ace5f82c15872a1a5d4596fd290794f15d6463dfd5c18b314` |

Each process checkpointed its own clean tab with exact fixture bytes and a distinct tab UUID. Both native processes could open the same path in separate profiles, which is consistent with the current app's process-local ownership. The new marker and failure choices run only in the separate prototype. [PI 2.27 installed baseline](https://github.com/rheiger/markWriter/issues/231#issuecomment-7270899920)

The revised harness refused before starting a disposable process while a regular MarkWriter instance was running. That app and its profile were left untouched. The positive native receipt above belongs to the original harness revision. The revised command deadlines were exercised separately.

## Product decision and remaining evidence

| Environment | Evidence boundary |
| --- | --- |
| Local APFS | True contention, exact-byte checks and stated prototype failure cases passed on case-insensitive local APFS. Actual desktop v2.27.3 confirmed process isolation, ordinary warm routing and same-tab activation. Production marker integration, disk power-loss behavior, case-sensitive APFS, interrupted post-Save maintenance and injected host boundaries still need qualification. |
| Local Ubuntu 26.04 filesystem | Profile-scoped GApplication forwarding was traced in current source. This study did not run new Linux process, registry or desktop tests. Qualify a named filesystem and mount, boot/session identity, alias matching, permission boundaries, durable marker publication and ordinary versus cross-profile launches. |
| NTFS | Profile-scoped named-pipe forwarding and peer verification were traced in current source. This study did not run new Windows process, registry or desktop tests. Qualify file-ID and reparse behavior, the atomic claim and cleanup primitive, real sharing and ACL failures, process creation and boot evidence, and ordinary versus cross-profile launches. |
| Network volumes and cloud placeholders | Unqualified. Ownership is unknown where local filesystem and process evidence cannot establish it. The study excludes original-file autosave and collaboration. |

Before a product proposal, compare the scratch registry with a stable per-user storage design, including interrupted guard/marker creation, safe retention and reclamation, and alternate path spellings after original replacement or deletion. Exercise the actual native Open and Save As reservation with lifecycle hooks, captured Save and newer dirty revision, migration of existing profiles, an installed rollback, and production UI on the scoped platform. The present Save model validates the exact bytes and rechecks identity just before replacement. A final-check race remains with uncooperative writers. The model's Save As writes exclusively to a new name, so it does not qualify the production confirmed-replacement UI or post-write resume logic. Keep [#199](https://github.com/rheiger/markWriter/issues/199) and [#167](https://github.com/rheiger/markWriter/issues/167) open.
