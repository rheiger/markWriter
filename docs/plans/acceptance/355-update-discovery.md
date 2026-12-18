# #355 · Count update checks across restored windows

[Issue and acceptance criteria](https://github.com/rheiger/markWriter/issues/355) · [PI 2.37 proposal](../pi-2.37-kickoff.md) · [Working agreement](../README.md)

At [the reviewed baseline](https://github.com/rheiger/markWriter/commit/64795ad80cca27f2ec67552e80607361e932a198), each window owns an [update hook](https://github.com/rheiger/markWriter/blob/v2.36.16/frontend/src/lib/useUpdateChecks.ts). The issue reports 12 calls from 12 hooks with a stub. The installed request count and the cause of a separate hosted rate limit remain unknown. Use the same synthetic fixture and desktop driver for the instrumented baseline and the candidate.

## Prepare

1. Inspect local work and fetch current main. Record the base SHA and start a dedicated branch in a clean worktree. If an external patch is supplied, record its provenance, digest and intended base. Check applicability and reconcile upstream changes before applying any part. Otherwise work from the live issue when implementation is authorized.
2. Preserve a failing control on the old behavior. Run the complete frontend tests, lint and build, then the native suite on the reconciled source. Use [development setup](../../development-setup.md) and [the platform jobs](../../../.github/workflows/v2-ci.yml). Stage the Windows preview handler before Windows native tests. Report skipped or unavailable checks separately.

```sh
npm run frontend:test
npm run frontend:lint
npm run frontend:build
(cd src-tauri && cargo test --locked)
```

## Measure installed behavior

Use a disposable profile with 12 real editor windows and separate synthetic documents. Exercise the actual scheduler, window coordination and [native pagination](https://github.com/rheiger/markWriter/blob/v2.36.16/src-tauri/src/update_policy.rs). Use a controllable clock and a counted transport confined to the test build. Reject unexpected external discovery traffic. Simulate failures locally. Never exhaust a live quota. Keep production discovery fixed to the intended service.

Count one **scan** when a traversal starts. Count every transport attempt as a **page fetch**, including failures and consistency checks. Log a scan ID, trigger, initiating and joining windows, page sequence and result. A single dialog cannot establish counts.

Run the same cases on baseline and candidate. Use the [46-release fixture](https://github.com/rheiger/markWriter/blob/v2.36.16/src-tauri/src/update_policy/pagination_tests.rs) with ten entries per page, a declared last page and an unchanged first page. A successful scan requests pages `1, 2, 3, 4, 5, 1`. Start without pending reminders or unrelated timers. Record deltas for each action.

| Action | Expected candidate scans / fetches | Observed baseline | Observed candidate |
| --- | --- | --- | --- |
| Restore 12 together while the first response is pending | 1 / 6 | 12 / 72 on Debian | 1 / 6 on Debian |
| Restore 12 staggered beyond the first completion after restarting the synthetic workspace | 1 / 6 | 12 / 72 on Debian | 1 / 6 on Debian |
| Close the first window and open a later one before the next deadline | 0 / 0 | Pending | Pending |
| Advance the same session to the next 24-hour check | 1 / 6 | 12 / 72 on Debian | 1 / 6 on Debian |
| Start two simultaneous manual checks in different windows while idle | 1 / 6 | Pending | Pending |
| Check manually after the shared result completes | 1 / 6 | Pending | Pending |
| Disable automatic checks before launch and advance one day | 0 / 0 | Pending | Pending |
| Check manually with automatic checks off | 1 / 6 | Pending | Pending |
| Return a synthetic rate limit on page 1 of a new manual scan | 1 / 1 | Pending | Pending |
| Press Retry once with a healthy fixture | 1 / 6 | Pending | Pending |

Include one- and two-window controls. While discovery is pending, close the initiator in one run and turn automatic checks off in another. Surviving callers must settle, late unwanted notices must stay suppressed and later manual checks must work.

### Instrumented package

Build the test frontend and an isolated debug DEB from the revision under test.

```sh
VITE_MARKWRITER_UPDATE_ACCEPTANCE=1 npm run build:acceptance --prefix frontend
(cd src-tauri && node ../frontend/node_modules/@tauri-apps/cli/tauri.js build \
  --debug --bundles deb --ci --config tauri.acceptance.conf.json \
  --features update-discovery-acceptance)
```

On a disposable Ubuntu 26.04 x64 runner, install that DEB and compare the installed executable with the build before running the [desktop driver](../../../tools/update-discovery-installed-acceptance.mjs). The [hosted workflow](../../../.github/workflows/v2-ci.yml) uses an ordinary account, Xvfb and a separate D-Bus session in a loopback-only network namespace. The driver seeds an isolated profile with distinct synthetic Markdown files, restores them in separate native editor windows and counts native traversal starts and page attempts. The staggered scenario lets the native windows restore, then delays when their automatic requests enter discovery.

For the baseline, use the instrumentation-only parent of the implementation commit and set `MARKWRITER_EXPECTED=baseline` for the same driver. A private DEB extraction and launch on Debian 13 provides supplementary desktop evidence. The pull request records the installed Ubuntu result and package provenance.

## Review evidence

- Check reminders before and after their deadline, skipped and later eligible versions, and a single actionable automatic notice. Verify focus, selection, unsaved content, active tab and undo history after success and failure.
- Distinguish offline, rate-limited, unavailable and incomplete results. Cover repeated or changing pages, size, item, page and time limits, and the highest stable release on a later page. Reject unsafe redirects, unrelated origins and mismatched installer assets.
- Record the source, package digest, platform, test configuration, fixture, traces, actual counts and suite summaries. Verify production installer-link validation independently. Keep the scheduled test separate from any manual driver that disables automatic checks. Attach sanitized evidence to the authorized PR. Leave release and public-download verification to the release decision.

## Before a version change

Several checks at the 2.36.16 baseline list supported minors explicitly. Inspect [policy](../../../tools/release-policy.mjs), [metadata](../../../tools/release-metadata.mjs), [receipt validation](../../../tools/release-integrity.mjs), [installed tests](../../../tools/installed-package-acceptance.mjs), [macOS export](../../../tools/test-macos-app-export.sh) and [Mac acceptance](../../../tools/macos-app-acceptance.swift). Compare 2.36.16, 2.37.1 and a later patch. Carry required sample, rendered-block, mixed-fence and rollback checks forward. Verify the previous package and executable hashes against published manifests. Remove a required receipt in a fixture and confirm the validator rejects it.
