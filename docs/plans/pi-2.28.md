# MarkWriter PI 2.28 plan

Determine whether MarkWriter can safely distinguish competing, interrupted and unverifiable editing sessions on supported local filesystems. Deliver a reproducible decision for #199, a discoverable examples index, and offline license evidence for the main installers. Track work in [PI #243](https://github.com/rheiger/markWriter/issues/243) and [milestone 2.28](https://github.com/rheiger/markWriter/milestone/22). [Copy-paste orchestrator prompt](pi-2.28-orchestrator-prompt.md)

## Baseline and committed work

Published [v2.27.3](https://github.com/rheiger/markWriter/releases/tag/v2.27.3) resolves to `346b60609dbd9e369f6ba48c47ce8bad5808665d`. The tagged matrices and separate SupportOS gate passed. The retained public download set has 15 assets and 14 checksum entries. Planning starts from main `a04fcba73d68344aa3b8b7bb1ce1ff66cfe42566`, which adds the revised roadmap. Recheck live refs, assets and issue scope at kickoff. [PI 2.27 receipts](https://github.com/rheiger/markWriter/issues/231#issuecomment-7270899920) · [Roadmap](../roadmap.md)

| Issue | Committed outcome | Primary ownership and evidence |
|---|---|---|
| [#242](https://github.com/rheiger/markWriter/issues/242) | A two-engineering-day session marker and crash recovery study for #199 and #167 under #240 | Research owner runs a disposable two-process prototype and records platform receipts, a decision and the smallest follow-up. Keep prototype code outside production IPC, the app bundle and normal startup. |
| [#244](https://github.com/rheiger/markWriter/issues/244) | First examples-index slice of #197 | Documentation owner indexes existing synthetic examples, expected behavior, Help/manual coverage and test entry points. Confirm representative links and isolated smoke cases. Own the index and any small shared fixture added with #242. |
| [#239](https://github.com/rheiger/markWriter/issues/239) | Offline project and third-party license evidence for each main installer | Packaging owner checks the actual DMG/app, installed Windows package and main Ubuntu DEB. Add repeatable assertions and repair omissions within this scope. Own packaging and license artifact checks. |

Reserve **2.28.0** for planning. The orchestrator owns allocation, shared version metadata and release files. Assign the next unused patch at delegation, record issue, scope, owner, branch and version in the ledger and story, keep allocations on retry, and document unused patches. Give implementation owners separate `codex/` branches and worktrees. The cumulative release uses the highest included patch.

## Session study contract

Trace `open_owned_document`, path claims, native launch forwarding, Save/Save As, workspace checkpoint/restart and Discard before choosing a marker design. The running process already owns canonical file paths across its windows. Linux and Windows route normal launches to an existing profile instance. For true process contention, demonstrate two distinct process IDs and use separate disposable profiles for the same synthetic document. Exercise same-profile launch routing separately. Retain the existing [ownership and persistence contract](../document-ownership.md).

Record the proposed marker location, atomic claim primitive, uniqueness and permissions, file/path identity and alias behavior, process and boot identity, how a marker points to a recoverable draft, and policy when either location is unwritable. Treat a marker as evidence with a lifecycle. Distinguish **live**, **confirmed stale** and **unknown**. Process ID alone and elapsed time are insufficient proof of staleness. If available, compare copy-on-write clones with ordinary-copy fallback for exact bytes, independent modification, storage cost and failure handling. Cloning is optional and cannot determine ownership.

Track the captured saved baseline, the recoverable unsaved draft and the preimage retained after an eligible explicit Save as separate records with separate lifetimes. Reuse existing workspace recovery and disk conflict checks. Final unflushed keystrokes remain best effort. Shared/network filesystems and cloud placeholders stay outside the initial local-filesystem implementation scope. Record the observed or expected fallback for unverifiable ownership there and identify the evidence behind each statement.

## Study acceptance

Use byte-distinct LF and CRLF fixtures with Unicode, hard-break spaces and missing final newlines. For each case record original, saved-baseline and draft bytes or digests, owner evidence, expected user choice, failure visibility and surviving files. Record OS, filesystem, actual process identities and whether the surface was a prototype, native desktop or installed package.

| Case | Required observation |
|---|---|
| Simultaneous Open and alias resolution | Two processes start against the same canonical file under a barrier. At most one exclusive claim succeeds where the primitive is qualified. Aliases and case variants follow observed filesystem identity. An ambiguous or unavailable claim yields unknown ownership. Same-process duplicate Open still focuses its tab. |
| Live and unknown decisions | Prototype or specify testable paths for read-only, edit anyway with visible conflict warning, and Cancel. Read-only does not acquire a writable claim or change original bytes. A bypass still uses the saved-baseline guard. No choice alters another session's marker. |
| Abrupt exit and stale recovery | Terminate an actual test process after a known checkpoint, relaunch twice, and distinguish a confirmed stale session from reused PID, unknown owner, missing marker, or missing, unreadable or damaged draft. Recover only available checkpoint bytes. A live, unknown or newly replaced marker survives attempted stale cleanup. |
| Outside changes and missing baseline | Change, delete or replace the original before restart or while a choice is pending. Preserve external bytes and drafts. Compare against the captured baseline when available and surface uncertainty otherwise. Prove a defensible copy or read-only path while evidence is incomplete. |
| Save As, Close/Quit, moves and Discard | New or claimed destinations, Save As failure, pending Save and newer edits preserve ownership and current recovery rules. Closing one owner preserves the other. Closing or moving a tab cannot release another claim. Discard followed by another restart retires the draft while retained Save backups remain readable. |
| Storage and platform limits | Exercise denied writes, occupied names, symlinks or reparse points, damaged records and an interrupted claim or removal on scoped fixtures. Preserve unrelated files and prove idempotent recovery. Identify limitations on APFS, NTFS and the Ubuntu test filesystem using available evidence. Record missing platform runs explicitly. |

End the time box with **proceed**, **defer** or **stop** in #243, #242 and #240. Include the prototype revision or reproducible commands, failures, tradeoffs and smallest next step. A proceed result proposes a narrow product child with independently reviewable scope, qualified filesystems, UI, migration, rollback and installed acceptance. Obtain maintainer scope approval and update the milestone before assigning a patch for that child. Keep #199 and #167 open unless their full outcomes are independently achieved.

## Companion acceptance

| Area | Required evidence |
|---|---|
| Examples index | Cover editor/persistence, rendering/export and native shell coverage through links to existing files. For representative backup, saved comparison, source fidelity and recovery entries, give exact expected behavior, the Help/manual location, a test or isolated walkthrough, and the platform or coverage gap. Keep fixtures synthetic and redistributable. |
| License evidence | From exact package artifacts, verify an offline recipient can access the complete MarkWriter MIT copyright and permission text and applicable third-party notices. On macOS inspect the DMG and sealed app paths. On Windows inspect the installer result from an ordinary install. On Ubuntu inspect DEB contents and installed paths. Record file paths, versions, manifest/installer hashes and verification method. Verify affected shell companions and any new redistributed dependency or asset against the roadmap obligations. Block publication on unresolved missing materials. |

## Backlog boundaries and release gates

#167 contributes to the shared study. Original-file autosave is a separate delivery decision. Keep the wider #197 migration and #44 fixture work in their parent backlog. #125 signed distribution and updater work, #41 PDF feasibility, and #44 detection remain other P1 candidates. Keep P2 platform, window, format and authoring investigations, late 2.x onboarding/translation, and demand-led 3.x discovery in the roadmap. [Live backlog](https://github.com/rheiger/markWriter/issues)

Independently review each exact final PR head and re-review material changes. Confirm checks and required approvals before merging. Keep reproducible receipts in #243. Run frontend tests/lint/build, locked Rust tests, workflow lint and relevant native regressions on affected code. Verify the exact cumulative revision with **V2 quality and native builds**, **Tauri production packages**, and **Native shell previews**, including architecture, checksums, package provenance, installed license evidence and installation/rollback guidance for macOS arm64, Windows x64 and Ubuntu 26.04 x64. Separate unit, hosted native, ordinary installed and offline guest evidence.

Use the retained pinned helper and the [SupportOS runbook](../supportos-qualification.md) separately for the exact reviewed candidate and exact tagged Apple silicon DMGs. Require distinct powered-off LF and CRLF boots, exact Finder provider/renderer and native editor/export/one-Save bytes, live timeout recovery, next-boot retirement and graceful shutdown. Keep the #242 two-process evidence separate. If a product slice is approved, qualify its actual installed UX on the scoped platforms in addition to these gates. Record failure diagnostics and the result of any exact-source retry.

Get fresh maintainer authorization before creating and pushing the exact reviewed tag. After tagged checks and installed qualification pass, obtain fresh publication authorization. Verify all re-downloaded public bytes, sizes, checksums, manifests, notes and guide. Record actual shipped outcomes and limits, close delivered issues and the milestone, and clean verified merged PI worktrees and branches while retaining receipts and unrelated work.
