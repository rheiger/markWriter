# Windows #356 · When a one-time open activates a machine default

**[Review the proposed patch](356-windows-fallback.patch)** against [`64795ad8`, v2.36.16](https://github.com/rheiger/markWriter/commit/64795ad80cca27f2ec67552e80607361e932a198). Only the proposal is tracked. The PowerShell scripts have not been changed by this handoff. This qualification work remains [deferred from PI 2.37](../pi-2.37-kickoff.md). The proposed diff covers only the observer, its read-only helper and synthetic tests. Installer behavior stays unchanged.

From the repository root on the pinned source, check applicability without changing files. If the source has moved, review the new behavior before considering the diff.

```sh
git apply --check --whitespace=error docs/plans/acceptance/356-windows-fallback.patch
```

## Why the Fresh run failed

[Issue #356](https://github.com/rheiger/markWriter/issues/356) describes an unselected Windows 11 account. Both suffixes prompted. After **Open with → MarkWriter → Just once** on `.md`, the fixture, code and installed owner matched. The [existing comparison](https://github.com/rheiger/markWriter/blob/64795ad80cca27f2ec67552e80607361e932a198/tools/test-windows-offline-rollback.ps1#L261-L269) stopped on an effective-handler change before it appended the operation. **Keep the failed receipt and original files intact.** Earlier rows reported `Unknown`. The failed row lacks its own immediate before/after pair.

Both machine defaults were `MarkWriter.Markdown`. Neither suffix had a declared user default or per-user class default. Only `.md` resolved effectively at the first readback. A [separate follow-up](https://github.com/rheiger/markWriter/issues/356#issuecomment-7671362200) delivered a second `.md` from cold and a one-time `.markdown` to that running instance. Both then resolved to MarkWriter. These observations support a fallback explanation. They establish neither the internal trigger nor persistence across sign-in.

## Review rule

Start with `Compare-EditorGesture` in the proposed `tools/windows-editor-registration.ps1`. The normal rule is equality. Allow **one direction** of change, and only when every row below holds.

| Evidence | Required for `machine-fallback-activated` |
| --- | --- |
| Gesture | Unselected, `fresh-once` or `upgrade-once`, MarkWriter **Just once** on the target suffix. Its initial double-click showed a cancelled chooser with `Unknown`. |
| Shell | `AssocQueryStringW` changes from the literal `Unknown` to `MarkWriter.Markdown`. Independently, `AL_EFFECTIVE` changes from no association to that same ProgID. A generic error or file-not-found code cannot authorize this change. |
| Machine | Before and after, `AL_MACHINE` and the HKLM extension default agree on `MarkWriter.Markdown`. The candidate executable, registered commands, capabilities and both Open With entries pass the installed checks. No per-user command shadows MarkWriter. |
| User | Both samples have no latest or legacy protected choice, no HKCU class default and no declared `AL_USER` association. An explicit selection of the very same ProgID fails this case. |
| Other suffix and timing | Both suffixes are read around each gesture. The other suffix stays unchanged. A change between files, between the initial check and Just once, or while closing the first process fails. |
| Delivery | The existing exact-code, file SHA-256, write-time, app, installed path and same-process checks still apply. After both one-time opens, close normally and double-click new fixtures. An activated fallback must now deliver directly to MarkWriter. |

The read-only [Windows query](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-iapplicationassociationregistration-querycurrentdefault) distinguishes [machine, effective and user levels](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/ne-shobjidl_core-associationlevel). Only `0x80070483` means no association in this probe. An unreadable key, malformed value, unknown query failure or contradictory result stops the run. A Settings label alone cannot prove a saved choice.

## Regression checks

| Case for each of `.md` and `.markdown` | Expected result |
| --- | --- |
| Stable chooser, stable machine fallback, unchanged competing editor, valid Settings opt-in | Unchanged. A cancelled chooser earns no delivery credit. |
| Proven activation on Fresh or reversed Upgrade | Record both readings and the one-time action. Require the independent direct recheck. |
| Explicit choice appears, disappears, changes source, ProgID or protected hash, or conflicts across records | Fail even if the displayed editor stayed the same. Preserve the original competing editor for each suffix. |
| Missing registration, wrong command, unreadable key, missing probe, user override, different machine default or resolver disagreement | Fail. Never infer absence from an error. |
| Unrelated editor changes, reverse transition, other suffix changes, unexplained timing, wrong phase, double-click activation or missing prior chooser | Fail. No general exception for unselected accounts. |
| Wrong code, changed bytes or write time, incorrect owner, stale Open With entry, or chooser instead of required direct delivery | Fail the relevant observation and retain its evidence. |

**Earlier review checks in isolation.** The patch passed `git apply --check --whitespace=error` against the pinned source. On macOS with portable PowerShell 7.6.6, all three proposed scripts parsed, the interop declaration compiled and the proposed `tools/test-editor-registration.ps1` synthetic suite passed. A separate temporary simulation of the observer passed 16 cases covering both routes, both scenarios, wrong codes, unexpected transitions, cancelled retries and both opt-in orders. It substituted the OS readings, input and processes. No Windows COM, registry, Explorer, installer, VM or hosted test ran for this proposal.

## Remaining Windows 11 acceptance

Use the [offline runbook](../../windows-default-editor-qualification.md) with the reviewed scripts. Retain the offline x64 Hyper-V checkpoint, ordinary interactive account, isolated profile, synthetic fixtures, package manifests, hashes, phase order and individual UAC approvals. Keep Settings choices manual. Never write or reset protected choice keys. The repository helper still pins **2.8.2**. The 2.36.16 lab used **2.35.10**. Review and record the exact baseline, staged script digests and package pair before comparing runs.

1. **Start four independent runs.** Restore a clean checkpoint for each combination of Fresh or Upgrade and Unselected or Competing. For Competing, select Editor separately for both suffixes before starting. Record machine, user, effective and class defaults before and after each package operation. An unrelated incumbent must survive. Before using a guest, run `pwsh -NoProfile -NonInteractive -File tools/test-editor-registration.ps1` and `node --test tools/editor-associations.test.mjs` on Windows. Check compatibility with the PowerShell version used for the offline exercise.
2. **Fresh and Upgrade.** Run Fresh alone. For the other route use Prepare → Baseline → Upgrade, retaining the dirty draft. Check the real Explorer list and initial double-click for each suffix. Record cancellation, a prompted one-time dispatch to Editor and direct delivery separately. Use Just once for MarkWriter in `.md` then `.markdown` order on Fresh and reverse that order on Upgrade. Check cold and warm files, then new direct files after closing. Record Settings and both resolver readings after each action.
3. **Switch and reverse.** On the competing upgrade, select MarkWriter with **Set default** for each suffix. Run OptIn in both orders, closing between pairs. Restore each original editor through Settings and verify both direct opens. A one-time choice cannot substitute for explicit opt-in.
4. **Remove, roll back and reinstall.** Run Remove with the preview DLL locked, then retry unlocked. Check installed and removed registrations, both Open With lists, both actual double-clicks, independent preview handlers, the unowned fixture, saved file and recovery workspace. Run Rollback, verify the baseline, draft and Preview separately, then verify candidate reinstall and recovery. Preserve any failed cleanup and distinguish a manual recovery from a completed automated sequence.
5. **Remove while selected on a separate checkpoint.** Leave MarkWriter selected for both suffixes and retain app data. Record both lists and double-click outcomes in both orders. The [earlier candidate](https://github.com/rheiger/markWriter/issues/282#issuecomment-7675176398) left both unassigned. If repeated, capture the error, restore Editor separately for each suffix in Settings and verify all four direct opens. Track this usability observation separately from fallback activation.

The [latest #282 qualification report](https://github.com/rheiger/markWriter/issues/282#issuecomment-7679945154) already records a tagged normal uninstall with Editor restored and eight unchanged files. The tagged competing-editor repeat still lacks lock/retry, rollback/reinstall and removal while selected. Keep those gaps open alongside the failed Fresh result. Separate hosted checks, the earlier candidate, the tagged package and future desktop receipts.

**Receipt compatibility and privacy.** The proposal introduces schema 3. Use a new stage and review any external receipt validators and phase pins before accepting it. Preserve schema 2 evidence unchanged. The existing operation fields retain their meanings. New observations retain both suffixes, distinguish `original` and `other`, and stay incomplete on failure. Only the in-memory comparison sees protected hashes. Keep raw receipts and captures private. Share sanitized outcomes with package identity, OS build, route, gesture and file-integrity results.
