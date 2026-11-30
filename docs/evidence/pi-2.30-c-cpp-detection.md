# PI 2.30 C/C++ fence detection experiment

Retain the v2.29.3 classifier. The experiment recovered three tagged misses
and corrected two C++ blocks that were guessed as C. It still guessed SQL for
an ambiguous C-family function in the independently authored evaluation set.
The agreed gate required zero wrong guesses over both corpora. The pinned
implementation is preserved in Git history for review, and its changes are
reverted on the story branch. [Story #261](https://github.com/rheiger/markWriter/issues/261)
· [Independent evaluation](https://github.com/rheiger/markWriter/issues/259#issuecomment-7289771556)

## Source and inputs

- Published v2.29.3 source `ed715305618dea13dea49be5b8ac5c1d89577227`, tree
  `48b190b65477e719a902acba3e5c086a26deaf54`.
- Tuned pin `2bb8c56275b0a024cd4ea2ad3af2c0a3713cd3b1`. The experiment used
  available C and C++ grammar scores and distinctive source evidence in
  unlabeled Markdown fences. It required a recognized standard-library
  include and a distinguishing C or C++ construct outside comments and
  literals. The fence-specific cache key isolated the experimental results
  from legacy indented code and the generic highlighting API.
- Tuning examples started at `562525c425e421a5f56399b26dc0937a4e206907`. The
  tagged template positive was verified and fixed in the tuning input at
  `9d6bd44f68be9e1392366dd28e3d253323e71dd3`. The separate evaluation
  contents were authored and their digests recorded before the tuned
  classifier was pinned. [Examples story #260](https://github.com/rheiger/markWriter/issues/260)
  · [Evaluation digests](https://github.com/rheiger/markWriter/issues/259#issuecomment-7289664054)
  · [Tuned pin](https://github.com/rheiger/markWriter/issues/259#issuecomment-7289731175)

| Input | Bytes | SHA-256 |
| --- | ---: | --- |
| Tuning LF | 2,087 | `9fa7b21ed270a55a5defa19ec40fa75d1fdb15c3267138dbdc5ad81f60e6aa68` |
| Tuning CRLF | 2,226 | `2feef8ff340b7f6349ba0dbbf35eae99d1e789f1587dd8f115025af85cd9ff60` |
| Tuning expectations | | `7ea60f372506f5b902c91bcf4d79f67a37b67af3fd120792708d7d029fc3c2f3` |
| Evaluation LF | 971 | `40c9742334eae4e758f0be6b01986e859e44084e825ff22cb5d762964a05e7d5` |
| Evaluation CRLF | 1,034 | `58208b99ae13bce267c2f0d31fa5f124003bb01b016c24fb08e65d426e85783d` |
| Evaluation expectations | | `ab81837c3e0b190aa45efb300f4017e0558e6a85f7cc07bf840771018eb10b68` |

## Measured classifications

Each entry reports the grammar and number of highlighted spans. Plain has
zero spans. Both line endings gave the same results at each revision.

| Case | Expected | v2.29.3 | Tuned pin |
| --- | --- | --- | --- |
| `c-stdio` | C | Plain, missed | C / 27 |
| `cpp-standard-library` | C++ | Plain, missed | C++ / 22 |
| `cpp-template` | C++ | C++ / 10 | C++ / 10 |
| `shared-function` | Plain | Plain | Plain |
| `short-expression` | Plain | Plain | Plain |
| `list-c-stdio` | C | Plain, missed | C / 22 |
| `quote-cpp-standard-library` | C++ | C / 20, wrong | C++ / 18 |
| `explicit-c` | C | C / 8 | C / 8 |
| `explicit-cpp` | C++ | C++ / 10 | C++ / 10 |
| `alias-c-plus-plus` | C++ | C++ / 10 | C++ / 10 |
| `explicit-text` | Plain | Plain | Plain |
| `unknown-label` | Plain | Plain | Plain |
| `evaluation-c` (root) | C | C / 19 | C / 19 |
| `evaluation-cpp` (list) | C++ | C / 17, wrong | C++ / 15 |
| `evaluation-shared-stdio` (quote) | Plain | Plain | Plain |
| `evaluation-shared-array` | Plain | SQL / 22, wrong | SQL / 22, wrong |
| `evaluation-comment-and-string` | Plain | Plain | Plain |

The separate [mixed-fence regression](../../tools/fixtures/mixed-fences/README.md)
retained five correct classifications, six plain results and one specialized
renderer. The fifth eligible Dockerfile fence still had 12 spans.

## Same-host timing

Apple M5 arm64, macOS 27.3 build 26C5047e, Node 24.22.3, npm 11.19.1,
Markdown-it 15.0.3, Vite 8.3.6, Lowlight 3.3.0 and Highlight.js 11.11.1.
The runner took one cold-cache sample, 25 warm samples and 25 changed-input
samples. Changed input appended a distinct comment to the first required
positive while reusing the other inputs. Timings cover the shared highlighter
after Markdown parsing and module load. They measure synchronous work on this
host, with no native typing or mode-switch latency measurement.

| Corpus and source | Cold (ms) | Warm median / p95 (ms) | Changed median / p95 (ms) |
| --- | ---: | ---: | ---: |
| Tuning, v2.29.3 | 62.167 | 0.011 / 0.024 | 0.825 / 1.589 |
| Tuning, tuned pin | 62.921 | 0.013 / 0.042 | 0.778 / 1.534 |
| Evaluation, v2.29.3 | 12.896 | 0.007 / 0.019 | 0.512 / 0.638 |
| Evaluation, tuned pin | 13.066 | 0.008 / 0.018 | 0.509 / 1.008 |

## Verification and reproduction

The fixture runner checks both highlighting controls, LF/CRLF equivalence
and explicit controls. Focused classifier tests at the pin passed, including
legacy cache separation, eight cached attempts, the UTF-8 fence and pass
boundaries, the shared block cap and the unchanged indented-code budget.
The orchestrator independently reproduced all five sealed cases, verified
their input and expectation digests and checked exact span ranges.

The subsequent test-only experiment revision
`94698f4ff8e1c2976dff40bbabfab5cf456f3437` passed 228 Vitest tests across
`codeHighlight.test.ts`, `EditorView.test.tsx`, `previewSync.test.ts` and
`useAppStore.test.ts`. This exercised C and C++ spans in Source, WYSIWYG and
Preview with ordinary root, list and quote fences under both controls. LF
and CRLF retained exact canonical text, document ownership, revision, dirty
status, Source selection and folds, and Source Undo/Redo depth. Preview
retained exact CRLF offsets inside a highlighted token and returned a block
fallback from the containing fence. The captured CRLF HTML export kept code
text, both captured preferences and active links through an owner switch.
These are frontend tests using a DOM test environment and mocked native IPC.
The experimental tests are also reverted on the story branch.

From the checkout containing the [examples runner and fixture](https://github.com/rheiger/markWriter/issues/260),
create two detached checkouts and install the pinned dependencies. Use a new
temporary directory for the measurements.

```sh
evidence_dir=$(mktemp -d)
git cat-file -e 'ed715305618dea13dea49be5b8ac5c1d89577227^{commit}' 2>/dev/null ||
  git fetch origin refs/tags/v2.29.3
git cat-file -e '2bb8c56275b0a024cd4ea2ad3af2c0a3713cd3b1^{commit}' 2>/dev/null ||
  git fetch origin refs/pull/263/head
git worktree add --detach "$evidence_dir/tagged" ed715305618dea13dea49be5b8ac5c1d89577227
git worktree add --detach "$evidence_dir/tuned" 2bb8c56275b0a024cd4ea2ad3af2c0a3713cd3b1
(cd "$evidence_dir/tagged/frontend" && npm ci)
(cd "$evidence_dir/tuned/frontend" && npm ci)
node tools/c-family-fence-classification.mjs --expect baseline --corpus all \
  --target "$evidence_dir/tagged" --bench > "$evidence_dir/baseline.json"
node tools/c-family-fence-classification.mjs --expect candidate --corpus all \
  --target "$evidence_dir/tuned" --baseline-receipt "$evidence_dir/baseline.json" \
  --bench > "$evidence_dir/tuned.json"
```

The strict tuned run writes its receipt and exits unsuccessfully because of
`evaluation-shared-array`. The cross-language mixed fixture can be checked
separately with `node tools/mixed-fence-classification.mjs --expect candidate
--target "$evidence_dir/tuned"`.

The tab-after-quote parser difference remains a separate markup decision.
Installed desktop checks and native typing and mode-switch measurements for
the experimental classifier remain unevaluated. A future detector proposal
would need a separately scoped decision on cross-language rejection and fresh
independent examples.
