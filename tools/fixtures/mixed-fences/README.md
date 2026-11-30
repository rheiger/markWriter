# Mixed code fences

The [synthetic fixture](mixed.md) exercises language detection in a document
with multiple plausible languages, ambiguous inputs and explicit overrides.
The first four eligible unlabeled fences are Python, XML, a short assignment
and prose. A strong Dockerfile is fifth. The indented Python case comes after
the old shared four-attempt allowance is exhausted.

[Expectations](expectations.json) list cases in document order. Each `id`
matches the `##` heading immediately before its code block. `kind` is `fence`,
`indented` or `specialized`. `label` is the first explicit info word or `null`.
`expected` is the canonical highlight grammar or `null` for plain code or a
specialized renderer. `plainAllowed` admits an unhighlighted result when a
known grammar is safe to leave plain, as in the generated budget workload.
The runner records grammar and span count separately. It rejects a wrong
grammar, a missing required guess and accidental highlighting of a plain case.

| Cases | Expected with both highlighting settings enabled |
| --- | --- |
| `positive-python`, `positive-xml`, `late-dockerfile` | Highlight as Python, XML and Dockerfile. |
| `short-assignment`, `prose`, `related-c-family` | Stay plain. |
| `explicit-javascript`, `alias-python` | Honor `javascript` and `py` even when unlabeled detection is disabled. |
| `explicit-plain`, `unknown-label` | Stay plain even though the bodies are recognizable Python. |
| `specialized-mermaid` | Use the Mermaid rendering path. |
| `indented-python` | Stay plain in the mixed fixture. Four eligible indented examples in their own document still highlight as Python, followed by plain code. |

## Run the classification check

Use Node 24 and install locked frontend dependencies in the target checkout.
From the checkout that contains this fixture, run the classifier against that
checkout or pass a different checkout with `--target`.

```sh
node tools/mixed-fence-classification.mjs --expect candidate --bench

baseline=$(mktemp -d)
git worktree add --detach "$baseline" v2.28.3
(cd "$baseline/frontend" && npm ci)
node tools/mixed-fence-classification.mjs --target "$baseline" --expect baseline --bench
```

The runner parses the fixture with the target Markdown-it and calls that
checkout's shared highlighter with a fresh rendered document budget. It
compares LF and CRLF classification, verifies the legacy indented budget and
checks that disabling syntax highlighting removes spans. Candidate mode also
checks that disabling unlabeled detection preserves explicit and indented code
behavior. Pass `--bench` to add a cold sample and 25 warm samples per scenario.
This times the highlighter and its grammar/cache work after Markdown parsing
and module loading. The desktop walkthrough covers native typing and export.

## Published v2.28.3 baseline

Measured the clean tagged source `d7e9ba56d9c688a71306e4e282e20e9779439756`
with `npm ci` in its frontend checkout on Apple M5 arm64, macOS 27.3
(26C5047e), Node 24.22.3. Both input variants produced the same results. Their
[input digests](SHA256SUMS) are independent of classification.

| Input | Bytes | SHA-256 |
| --- | ---: | --- |
| LF | 1,360 | `9a8287a12a7ec6fbf10e7c56834cf964a636f70a188799430af5979119cb597c` |
| CRLF | 1,456 | `870e8472a746fd8f5272c31334f417f17e90f0b69a3a26be7aacaa4ce7b5a70c` |

Python had 7 spans, XML 24, explicit JavaScript 6 and the `py` override 6.
Every expected plain case had zero spans. The late Dockerfile had zero spans
in the document and 12 spans in isolation. It was the one missing required
guess. The runner excludes the Mermaid case from syntax classification. The
isolated indented cases highlighted the first four occurrences with 7 spans
each and left the fifth plain.

| Scenario | Observed highlights | Cold (ms) | Warm median (ms) | Warm p95 (ms) |
| --- | --- | ---: | ---: | ---: |
| Mixed, 12 code blocks | 4, with one missing required guess | 61.468 | 0.007 | 0.015 |
| Ambiguous, 48 short assignments | 0 | 10.855 | 0.012 | 0.023 |
| Over-budget, 80 fences | 4 of 12 eligible Python blocks, oversized block plain | 44.176 | 0.016 | 0.022 |

These timings are a single run and vary by host and load. Run the same command
on the same host to compare a candidate. The corpus establishes a small
regression sample for the bundled grammars. Installed app behavior, typing,
presentation mapping, exact export and recovered document bytes each need a
desktop check. Broader language coverage belongs to [#44](https://github.com/rheiger/markWriter/issues/44)
and the wider examples inventory to [#197](https://github.com/rheiger/markWriter/issues/197).

## Try it in an isolated desktop session

1. Use the [isolated launch instructions](../../../docs/development-setup.md#5-launch-with-isolated-preferences-and-recovery)
   with a disposable `MARKWRITER_PROFILE_DIR`. Create a separate temporary
   directory for the Markdown and export, then generate the copies below.
2. Open the LF and CRLF variants in the app. With both settings enabled,
   compare the listed cases in Source, WYSIWYG and Preview. In an offline HTML
   export, check the same code text and syntax spans, the static Mermaid
   result, and the active `https://example.com/` export link.
3. In Settings, turn off **Detect language in unlabeled code fences** and
   choose **Apply**. Verify that the first two positives and Dockerfile
   become plain while the explicit cases keep their colors. Toggle
   **View → Syntax highlighting** off to check that explicit color is gone
   as well. Restore both settings and switch views again. Type a character
   before the first heading, Undo and confirm the document is clean again.
4. Save each unchanged copy, then compare its SHA-256 with the table. The
   hashes cover Unicode, two hard-break spaces, LF or CRLF, and the missing
   final newline. Use the terminal or PowerShell to read the bytes.

```sh
fixture_dir=$(mktemp -d)
node tools/mixed-fence-classification.mjs --write-copies "$fixture_dir"
```

On macOS use `shasum -a 256`, on Ubuntu use `sha256sum`, and on Windows use
`Get-FileHash -Algorithm SHA256` on each saved copy.
