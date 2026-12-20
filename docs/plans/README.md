# Planning and running a MarkWriter iteration

**[PI 2.41 conclusion](../evidence/pi-2.41-release-qualification.md#publication-and-conclusion)** · [Tracker](https://github.com/rheiger/markWriter/issues/370) · [Roadmap](../roadmap.md) · [Live issues](https://github.com/rheiger/markWriter/issues) · [New host setup](../development-setup.md)

## What changed after PI 2.36

During [PI 2.36](https://github.com/rheiger/markWriter/issues/333), repeated consent requests interrupted testing and the lead spent too much time operating desktops. Two findings show why the test method matters. [#355](acceptance/355-update-discovery.md) needs separate counts for scans and page requests. [#356](acceptance/356-windows-fallback.md) needs separate observations of saved preferences and actual file delivery.

Use the live issue for acceptance, the plan for scope and the current request for authority. Keep process improvements here and update the proposal link at kickoff. Documentation alone needs no product version or release.

## Start from a clean handoff

1. **Product manager** — choose one outcome, what can slip, where to stop (proposal, PR, merge or release) and a window for human decisions. Trade scope when adding work. Record minor findings with impact, reproduction and workaround on the existing issue. Split off work that needs its own owner or fix.
2. **Lead** — inventory local work and preserve it. Fetch the default branch, check the release, issues and PRs, and use a clean branch or isolated worktree. Agree on the base SHA, owners and evidence. Allocate one patch per dispatched product story and separate correction. Review amendments keep their patch.
3. **Operator** — confirm target, user, package hashes, network state and restoration path. Rehearse fixtures and evidence export on the previous verified build using synthetic documents and isolated profiles.

## Delegate a complete outcome

| Owner | Typical assignment | Return |
| --- | --- | --- |
| Lightweight worker, e.g. Luna at low effort | Inventory, compare digests, check links, extract the first failure | Differences and source references |
| General worker, e.g. Terra at medium effort | Own one bounded fix or operate one isolated test environment from setup through restoration | Reproduction, exact result, evidence and cleanup status |
| Lead and independent reviewer, high effort | Lead owns scope, versioning and integration. A different reviewer challenges the riskiest claim on the exact proposed head | Decision, unresolved risk and the evidence behind it |

Choose available equivalents on the current host. Where delegation is permitted, use one operator per guest and one watcher per run. The lead resolves exceptions and hands routine work back. For a solo session, follow the same checklist and identify any missing independent review.

> Own [outcome] at [base and branch]. Change only [files] or operate [isolated target] within [limits]. Preserve others’ work. Reproduce [baseline], verify [observable result] with [fixture], keep the first failure and restore [state]. Pause the affected step on uncertain identity, consent or personal data. Return the exact head or package digest, result, evidence location, restoration and next decision.

## Save operator time

- **Batch consent.** Prepare inputs, verify hashes and group ordinary-user checks under one installation per starting state. Give the operator one checklist with the target, expected prompts and stop conditions. Have the person at the console initiate short-lived prompts. Pause remote input and capture during authentication. Never automate protected consent, lower security settings or write protected defaults.
- **Reuse the lab.** Keep verified [Windows](../windows-default-editor-qualification.md) checkpoints for clean, competing-editor and upgrade states. Close Preview before maintenance except in the deliberate lock test. Rehearse the [offline Mac helper](../supportos-qualification.md) after a cold boot. Use a separate clean account and guest for network tests. Use a disposable Linux desktop with an ordinary login. Restoring a checkpoint establishes cleanup only.
- **Diagnose before retrying.** Separate queue delay, billing messages, build errors, driver failures and application API throttling. Retain the first error, attempt and digest. Retry only the affected job when possible. Use counted fixtures for stress tests. Measure queue delay and repeated build time before proposing runner changes. Keep public CI hosted and desktop labs separate.

## Lessons from PI 2.41

- **Record the starting desktop state.** Before installing anything, check which app handles each fixture and an ordinary text control. After removal, repeat the lookup and try an explicit open. A missing default can be the original state. Record saved preferences and actual delivery separately.
- **Identify the preview that was scored.** Use a fresh fixture name for each selection. Check the filename and wait for the preview to change before capturing it. For both upgrade and clean install, capture the live provider’s mapped executable and file identity during the same boot. In [the Finder exercise](https://github.com/rheiger/markWriter/issues/371#issuecomment-7892016581), a log still named the earlier install path. Keep the discrepancy even when the live mapping resolves it.
- **Trace the exact build.** Record the checkout SHA from the job log, including the test merge on a PR. Match each uploaded artifact ID and ZIP digest to the successful job attempt, then verify the installer and executable inside it. A new tag build needs its own receipts and desktop evidence even when the source tree matches.

## Decide and hand over

Block for lost work or explicit preferences, broken common workflows, integrity failures or missing mandatory evidence. Preserve failed observations. A timeout leaves the user outcome unknown. Use hosted package checks for routine coverage. Expand real desktop checks when behavior changes or a regression appears. Keep unit, hosted, installed, real desktop and public-download results distinct. Follow the applicable release checks for the exact source and packages. Review candidate, tag and publication separately when authorized.

Record one row per claim. Keep private captures, credentials, personal paths and raw profiles outside Git. Put a sanitized result and a stable link on the issue or PR so the next host can resume. Close only the scope that passed.

| Issue and patch | Owner and reviewed SHA | Build digest or job attempt | Environment and action | Expected and observed | Result, evidence and next step |
| --- | --- | --- | --- | --- | --- |
| … | … | … | … | … | Passed, failed, blocked or deferred |

At closeout, compare elapsed time, time waiting, human requests, actual OS approvals and repeated jobs. Separate cached input, uncached input and output when usage is available. Record one improvement where the next operator will find it.
