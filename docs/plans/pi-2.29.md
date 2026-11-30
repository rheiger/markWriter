# MarkWriter PI 2.29 plan

Make unlabeled Markdown fences useful in mixed technical documents. Give users a separate setting, keep guesses conservative, and prove that the editor preserves source and document state. Use [PI #250](https://github.com/rheiger/markWriter/issues/250) for the ledger and [milestone 2.29](https://github.com/rheiger/markWriter/milestone/23) for committed scope. [Copy-paste orchestration prompt](pi-2.29-orchestrator-prompt.md)

## Baseline and scope

Published [v2.28.3](https://github.com/rheiger/markWriter/releases/tag/v2.28.3) peels to `d7e9ba56d9c688a71306e4e282e20e9779439756`. All 15 public assets and 14 checksum entries matched. Planning started on main `5f52da0e8a5e334b115c46feb61c624b27e6e059`, whose tree matched the tagged source. Recheck the live tag, main, workflows and open work at kickoff. [PI 2.28 closeout](https://github.com/rheiger/markWriter/issues/243#issuecomment-7281136492)

| Assignment | Owner and change | Evidence |
|---|---|---|
| [#251](https://github.com/rheiger/markWriter/issues/251), committed | Fixture owner adds the mixed-fence corpus, expectations, deterministic runner and [examples index](../examples.md) entry. This is a bounded slice of #197. | Classifications on v2.28.3, reproducible fixture and walkthrough, input digests and coverage gaps. Agree on expectations with #252 before using the corpus as an acceptance gate. |
| [#252](https://github.com/rheiger/markWriter/issues/252), committed | Editor owner handles detection, scheduling, highlighting presentation, Settings/preferences, Help and integration tests. This is a bounded slice of #44. | Tests for both settings, old profiles, explicit labels, later fences, bounded work and retained source state. Compare classification and timing to #251 on the published baseline. Verify ordinary installed behavior. |
| [#253](https://github.com/rheiger/markWriter/issues/253), stretch | Research owner spends up to two engineering days on an actual offline multipage PDF on Apple silicon, under #41 and #240. | Retain a reproducible probe, independently verified PDF or precise failure, and a proceed/defer/stop decision. The stretch stays outside the committed milestone and does not block release. |

**2.29.0** is reserved for planning. The orchestrator allocates the next unused patch at delegation and records the issue, owner, scope, version, branch and worktree in #250 and the story. Retries keep their assignment. Keep gaps visible and use the highest included patch for the cumulative release. Separate story worktrees and `codex/` branches let the fixture and detector work proceed in parallel once their interface is agreed. The orchestrator owns shared version and release files.

## Detection acceptance

The existing shared highlighter allows four automatic attempts per render or rebuild. Source, WYSIWYG, Preview and HTML export use shared frontend highlighting with surface-specific integration. Finder uses its own explicit-language highlighter and deadlines. Inspect these paths and the current cache, block and byte limits before designing the change. [Shared highlighter](../../frontend/src/lib/codeHighlight.ts) · [Editor decorations](../../frontend/src/lib/editorCodeHighlight.ts) · [Preview correspondence](../preview-correspondence.md)

| Case | Required observation |
|---|---|
| Settings | Syntax highlighting remains the master switch. A separate unlabeled-fence setting defaults to enabled when absent from an old profile. Apply, Cancel and Reset behave as documented. Verify restart, two-window propagation, profile import/export and repair paths. Help explains that a guess can be wrong and uncertain fences stay plain. |
| Mixed fences | Report labeled cases, correct guesses, acceptable plain fallback and wrong guesses. Include multiple convincing languages, short and ambiguous code, prose and similar-language cases. A strong fixture block after the first four eligible unlabeled blocks receives consideration. Explicit labels and aliases, explicit plain text, unknown labels and specialized technical fences retain their authority. |
| Bounded work | Define and assert the limits used for attempts, input, results, cache and any pending work. Measure cold and warm mixed, mostly ambiguous and over-budget files against v2.28.3 on a named host. Verify responsive typing and view switches. Check that queued results, if used, cannot apply after document, revision or preference changes. |
| Presentation and export | Source, WYSIWYG, Preview and offline HTML use the selected preference consistently. Guesses stay in presentation. Verify exact Markdown across LF and CRLF, Unicode, hard-break spaces and no final newline. Preserve document identity, revision, dirty state, selections, folds, history, Preview correspondence, captured export ownership and active links. |
| Installed behavior and rollback | Verify the ordinary packaged preference and mixed fixture on Apple silicon macOS, Windows x64 and Ubuntu 26.04 x64. Rehearse a v2.28.3 downgrade using a disposable profile changed by the candidate. Verify existing preferences and recovered document bytes, then compare the detection preference after returning to the candidate. Document any older-version normalization of the new value. |

Keep broader #44 coverage, new grammars, sed, standalone lockfile classification, Finder detection and file associations in their own backlog. Keep the broader examples inventory in #197. #125 updates and #199/#167 production session ownership and autosave stay open. The [PI 2.28 study](../evidence/pi-2.28-session-ownership.md) records the latter decision.

## Offline PDF stretch

Start with the [successful Linux receipt](https://github.com/rheiger/markWriter/issues/41#issuecomment-7084773527) and the [earlier macOS failure](https://github.com/rheiger/markWriter/issues/41#issuecomment-6710853638). Reuse the historical fixture if recoverable or document a synthetic equivalent. Try one timed and size-bounded native macOS backend path. Require valid multipage output, searchable Unicode, all code sentinels, a table, image and two static diagrams. Render every page for inspection. Retain toolchain, commands, hashes and destination/failure observations. Put the probe under opt-in research and post the result to #253, #250, #41 and #240. Keep #41 open and get approval for any product follow-up.

## Review and release

Use both MarkWriter skills and [project guidance](../../AGENTS.md). Use isolated profiles, synthetic documents and pinned dependencies. Independently review exact final PR heads and repeat review after material changes. Confirm checks and required approval before merging. Keep local tests, native CI, ordinary installed and actual desktop evidence distinct.

Run frontend tests, lint and build, locked Rust, workflow lint and relevant native regressions. Require **V2 quality and native builds**, **Tauri production packages** and **Native shell previews** on the exact cumulative revision. Verify package architecture, hashes, manifests, offline licenses including affected shell companions, and installation and rollback instructions. Verify both candidate and tagged Apple silicon DMGs separately using the [pinned offline SupportOS runbook](../supportos-qualification.md). Save boot identities, exact DMG/renderer/helper hashes, Finder and native export/Save results, live timeout recovery, next-boot retirement and graceful shutdown. Retain failed receipts before exact-source retries.

Get fresh authorization for the exact final tag and separate fresh publication authorization after tagged qualification passes. Re-download the public assets and verify bytes, checksums, manifests, notes and guide. Close delivered issues and the milestone, preserve remaining limits and receipts, remove verified clean merged worktrees and task-owned artifacts, and leave main synchronized.
