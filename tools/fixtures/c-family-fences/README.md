# C and C++ fence examples

Use the [tuning document](tuning.md) to compare C, C++, shared syntax and
explicit controls. Its [expectations](tuning.expectations.json) identify each
fence by the preceding heading, then give its container and expected grammar.
The two standard library programs and the ordinary list and quote fences are
high-confidence reference cases. The C++ template is a shipped positive. The
shared function and short expression should stay plain. The `c`, `cpp` and
`c++` labels request exact grammars. The `text` and unknown labels stay plain.

The [independent evaluation](evaluation.md) adds two positives and three
ambiguities in a separate document. Its
[expectations](evaluation.expectations.json) and LF/CRLF digests were pinned
before tuning. The fixture was revealed after the trial classifier was
committed, then measured on that exact revision.

The LF sources use Unicode, an intentional Markdown hard break and no final
newline. The runner generates CRLF copies from those same inputs and checks
the [published digests](SHA256SUMS). The
[mixed-fence corpus](../mixed-fences/README.md) is a separate control for
cross-language guesses, the fifth-position Dockerfile, budget limits and a
specialized Mermaid fence. Its v2.28.3 evidence remains in that guide.

## Run the measurements

Use Node 24 and install dependencies with the frontend lockfile in each
measured checkout. Commit any frontend edits before measuring so each
receipt identifies its exact source. From the examples checkout, prepare
the exact release baseline and run the shared highlighter against it.

```sh
if ! git cat-file -e 'refs/tags/v2.29.3^{commit}' 2>/dev/null; then
  git fetch origin tag v2.29.3
fi
baseline=$(mktemp -d)
receipts=$(mktemp -d)
git worktree add --detach "$baseline" refs/tags/v2.29.3
(cd "$baseline/frontend" && npm ci)
node tools/c-family-fence-classification.mjs --target "$baseline" \
  --expect baseline --bench > "$receipts/baseline.json"
node tools/mixed-fence-classification.mjs --target "$baseline" \
  --expect candidate --bench > "$receipts/mixed-v2.29.3.json"
```

Check a worktree that carries forward the shipped classifier against the
measured baseline. Set `candidate` to the path of that worktree.

```sh
(cd "$candidate/frontend" && npm ci)
node tools/c-family-fence-classification.mjs --target "$candidate" \
  --expect shipped --baseline-receipt "$receipts/baseline.json" \
  --bench > "$receipts/shipped.json"
node tools/mixed-fence-classification.mjs --target "$candidate" \
  --expect candidate --bench > "$receipts/mixed-shipped.json"
```

To reproduce the detector trial separately, fetch
[PR #263](https://github.com/rheiger/markWriter/pull/263) if the pinned
commit is missing locally. The trial command records the failed check and
exits with code 1.

```sh
trial_commit=2bb8c56275b0a024cd4ea2ad3af2c0a3713cd3b1
if ! git cat-file -e "$trial_commit^{commit}" 2>/dev/null; then
  git fetch origin refs/pull/263/head
fi
trial=$(mktemp -d)
git worktree add --detach "$trial" "$trial_commit"
(cd "$trial/frontend" && npm ci)
node tools/c-family-fence-classification.mjs --target "$trial" \
  --expect candidate --baseline-receipt "$receipts/baseline.json" \
  --bench > "$receipts/candidate.json"
```

Each C/C++ receipt records the source commit, toolchain,
case placement, observed grammar, span count and disposition. The baseline
allows the exact release's misses and wrong guesses to be measured. The
candidate check reports wrong guesses and losses of existing positives or
explicit controls, and requires a newly correct high-confidence case. A
candidate with a failed check still writes the JSON receipt. Shipped
comparison requires the same grammar and span count as the tagged baseline
for every case. Both runners enforce LF/CRLF
equivalence and the global highlighting switch. They also exercise the
separate detection setting on v2.29.3 and newer.

Timings cover the first shared-highlighter pass after parser and module setup,
then 25 warm and 25 changed-input passes. Each changed-input pass varies one
positive case while the other fences keep their bytes. The timing scope is
classifier work on the measured host. Native typing and switching views need
their own evidence.

## Tagged v2.29.3 baseline

Measured `ed715305618dea13dea49be5b8ac5c1d89577227` with a clean frontend
checkout and `npm ci`. The host was Apple M5 arm64, macOS 27.3 (26C5047e),
Node 24.22.3, npm 11.19.1. The locked versions were Markdown-it 15.0.3, Vite
8.3.6, lowlight 3.3.0 and highlight.js 11.11.1. The
[baseline receipt](baseline-v2.29.3.json) contains the exact input digests and
observations for both line endings.

The tuning document produced one correct auto-detection, three missed
positives, two acceptable plain fallbacks, three correct explicit controls,
two explicit plain controls and one wrong guess. The quoted C++ program was
reported as C with 20 spans. The C++ template kept 10 spans. The separate
mixed document produced five correct classifications, six plain results and
one specialized renderer. The fifth-position Dockerfile kept 12 spans.

In the independent evaluation, the tagged classifier recognized the C
program and left two ambiguous cases plain. It guessed C for the C++ list
fence and SQL for the shared C-family array function.

## Detector trial outcome

The [trial receipt](candidate-2bb8c56.json) records three newly correct
classifications. The trial also fixed both C-for-C++ guesses and kept the
existing positives, explicit controls and other plain fallbacks. The
independent array function still received 22 SQL spans. The trial missed
the zero-wrong-guess requirement, so PI 2.30 carries forward the v2.29.3
classifier. See the [classifier story](https://github.com/rheiger/markWriter/issues/261).

The two receipts contain separate first-pass timing and warm and changed-input
summaries for each input. On the recorded host, the tuning first pass took
62.167 ms at the tag and 62.921 ms in the trial. Warm medians were 0.011 ms
and 0.013 ms, and changed-input medians were 0.825 ms and 0.778 ms. These
single-run figures describe the shared highlighter and vary with host load.

## Isolated desktop walkthrough

1. Use the [isolated setup](../../../docs/development-setup.md#5-launch-with-isolated-preferences-and-recovery)
   and a fresh `MARKWRITER_PROFILE_DIR` for the version being checked. Make
   a separate destination for the synthetic copies and exports.

   ```sh
   samples=$(mktemp -d)
   node tools/c-family-fence-classification.mjs --corpus tuning --write-copies "$samples"
   ```

2. In **Help → User Guide**, read **Code and diagrams** and **Markdown
   conventions**. Open both tuning copies. Set **View → Syntax highlighting**
   and **Settings → Detect language in unlabeled code fences** on, and apply
   the setting. Cycle through **Source**, **WYSIWYG** and **Preview**. Compare
   the root, list and quote cases with the receipt for this version, checking
   both syntax spans and their placement within the fence. Confirm Unicode,
   the hard break and the active tab's clean state. In **Split**, select
   ordinary text in Preview to check exact correspondence. Select a list
   marker to check the dashed block fallback.
3. Apply the detection setting off. Unlabeled fences stay plain and explicit
   C/C++ and the alias remain colored. Turn global syntax highlighting off
   and confirm the explicit colors disappear as well. With both settings
   restored, use **File → Export as HTML** to write a new file inside the
   sample directory. Open the local HTML offline. Check the expected code
   spans, list and quote layout, and the **Example link** anchor's active
   `href="https://example.com/"`. Repeat with detection off. Export uses
   the captured Markdown and settings. The destination webpage requires
   a connection.
4. Compare the original sample hashes with [SHA256SUMS](SHA256SUMS). Save
   each unedited document to a separate Markdown path with **File → Save
   As…** and compare those bytes as well. Use `cmp` on macOS or Linux, or
   compare `Get-FileHash -Algorithm SHA256` results on Windows.

The measured classifier pass uses Markdown-it and the shared rendered
highlighter. Use the walkthrough and the
[installed mixed-fence exercise](../../mixed-fence-installed-acceptance.mjs)
for per-surface and native export coverage. The C/C++ corpus uses ordinary
lists and quotes. The tab immediately after a quote marker remains a
[Lezer and Markdown-it parser difference](https://github.com/rheiger/markWriter/issues/44).
Native shell preview behavior has its own
[coverage matrix](../../../docs/shell-preview-matrix.md).
