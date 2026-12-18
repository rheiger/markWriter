# PI 2.37 proposal · One automatic update check per workspace

**One story, one reviewed PR.** [#355](https://github.com/rheiger/markWriter/issues/355) aims for one automatic update scan per due interval across 12 restored windows. If current main already passes, record the evidence and stop. Decide on shipping separately.

1. **Measure.** Recheck current main against the [2.36.16 baseline](https://github.com/rheiger/markWriter/releases/tag/v2.36.16). Assign one operator the [synthetic test matrix](acceptance/355-update-discovery.md). Count scans and page fetches separately.
2. **Fix and verify.** Share pending checks. Preserve manual Retry, preferences, reminders, skips, editor state, bounded pagination and installer validation. Run the full frontend and native suites, then repeat the installed 12-window exercise.
3. **Review.** Independently verify that closing the initiating window leaves the others working and Retry starts a fresh scan after failure. Include measured before/after counts in the PR.

**Deferred.** Keep [#356 and #282](acceptance/356-windows-fallback.md) open for dedicated Windows 11 qualification. Revisit if associations change. Leave [selection alignment](https://github.com/rheiger/markWriter/issues/357) and [examples](https://github.com/rheiger/markWriter/issues/197) in the backlog.

**Before any 2.37.1 bump**, [verify the release checks](acceptance/355-update-discovery.md#before-a-version-change). Reserve 2.37.0 for planning.

## Kickoff prompt

> Read AGENTS.md, docs/plans/README.md and docs/plans/pi-2.37-kickoff.md. Confirm current scope and authority. Take #355 only. Delegate the baseline, synthetic measurements, installed checks and cleanup to one operator. Return the reviewed SHA, counts, gaps and PR link when authorized. Leave the Windows proposal unapplied.
