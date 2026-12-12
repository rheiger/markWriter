# Synthetic examples

Start here to try MarkWriter features with repository examples and see the
expected results. Open disposable copies of any files you plan to edit. Use a
fresh profile for persistence checks. The [isolated desktop setup](development-setup.md#5-launch-with-isolated-preferences-and-recovery)
explains how to start MarkWriter with `MARKWRITER_PROFILE_DIR`. In the app,
open **Help → User Guide** to find the Help topics below.

## Downloadable samples

In MarkWriter, choose **Help → Download Sample Files…** and select where to save
`MarkWriter-<version>-samples.zip` for the running release. Extract the ZIP into
a dedicated writable folder and follow its README. The download needs Internet
access. The extracted examples and the User Guide work offline. The guide
in the ZIP distinguishes the Markdown examples for the editor from the
standalone preview samples that use exact filenames.

| Archive entry | Repository source |
| --- | --- |
| `README.md` | [Sample walkthrough](../tools/samples/README.md) with the generated fixture inventory |
| `LICENSE` | [MarkWriter MIT license and attribution](../LICENSE) |
| `source-fidelity.md` | [Source fidelity fixture](../tools/fixtures/source-fidelity/installed.input.md) |
| `technical-writing.md` | [Technical writing fixture](../tools/fixtures/technical-writing-2.5.md) |
| `mixed-fences.md` | [Mixed fences fixture](../tools/fixtures/mixed-fences/mixed.md) |
| `editor-gutters.md` | [Editor gutter and mixed Markdown fixture](../tools/fixtures/editor-gutters/source.md) |
| Standalone source, structured data and routing controls | [Shared sources and exact filenames](../tools/samples/fixtures.json) · [Platform coverage](sample-fixture-coverage.md) |

Each sample is original synthetic MarkWriter project material distributed under
the included MIT license. The HTML export exercise includes an active link to
example.com. Visiting that destination requires a connection.

Build and verify the ZIP from the release tree with Node 24 and `unzip`.

```sh
node tools/build-samples.mjs /path/to/new/staging-directory
node --test tools/build-samples.test.mjs
```

The test uses an independent extractor. It checks exact paths and bytes, the
digest across two builds, and the [fixture index](sample-fixture-coverage.md)
against the catalog. To verify the installed download, use **Help → Download
Sample Files…** in the exact installed package. Compare the saved ZIP's
SHA-256 with the matching release's `SHA256SUMS` and check its inventory
before opening the extracted samples. The v2.35.10 macOS, Windows and Ubuntu
package acceptance recorded the published ZIP's digest for the native Help
action. Those controlled installed checks used local HTTPS delivery. The
candidate's installed download and public delivery need their own receipts.
[Release checksums](https://github.com/rheiger/markWriter/releases/download/v2.35.10/SHA256SUMS) ·
[Package acceptance manifest](https://github.com/rheiger/markWriter/releases/download/v2.35.10/release-manifest.json)

## Saving and recovering documents

| Example | Expected result | Help and checks |
| --- | --- | --- |
| [Explicit Save backups](../tools/backup-acceptance.mjs) | With two generations enabled, changing a synthetic file through A → B → C → D gives histories [A], [B, A] and [C, B]. Repeat Save of D leaves [C, B]. Copy and verify B at a fresh path. The original still contains D. | **Files and recovery** covers **Backup generations** and the [restore guide](install-2.27.3.md#restore-an-earlier-saved-version) explains how to verify a generation. The [installed backup acceptance](evidence/pi-2.27-backup-acceptance.md) describes the macOS, Windows and Ubuntu exercises. The [history reader test](../tools/backup-acceptance.test.mjs) checks manifest and bytes without running the editor. |
| [Saved Markdown comparison](../tools/fixtures/source-fidelity/README.md#compare-raw-markdown) | The seeded separated draft changes lines 1 and 15. The line-endings draft changes only the first LF to CRLF and removes the final LF. The missing-file draft reports **The saved Markdown is unavailable for this draft.** | **Files and recovery** explains **View → Compare with Saved Markdown…**. The [fixture test](../frontend/src/lib/comparisonFixtures.test.ts) checks recovery and comparison inputs. The fixture guide has an [isolated desktop walkthrough](../tools/fixtures/source-fidelity/README.md#inspect-in-an-isolated-desktop-session). |
| [Source fidelity](../tools/fixtures/source-fidelity/installed.input.md) | Mode changes preserve the input bytes. In WYSIWYG, inserting `Edited ` at the start of the first paragraph and saving yields the [expected file](../tools/fixtures/source-fidelity/installed.expected.md), including the untouched wrapping and hard breaks. | **Getting started**, **Markdown conventions** and the [editing guide](supported-markdown.md) describe canonical Markdown. The [editor test](../frontend/src/components/EditorView.sourceFidelity.test.tsx) covers LF and CRLF, with and without a final newline. The [SupportOS runbook](supportos-qualification.md#evidence-and-cleanup) documents the native Save check. |
| [Workspace recovery and Discard](../tools/backup-acceptance.mjs) | A completed checkpoint restores a dirty tab on restart while disk still contains D and the comparison uses D as the saved baseline. Close with **Discard**. Another restart leaves the draft absent and [C, B] still readable. If the original changed or vanished, recovery opens a separate draft. | **Files and recovery** covers interrupted sessions and external changes. The [ownership contract](document-ownership.md) explains checkpoint timing and Discard. The [session tests](../frontend/src/lib/session.test.ts) cover recovery conflicts, and the [installed backup acceptance](evidence/pi-2.27-backup-acceptance.md) documents the same-owner and second-restart cases on Windows and Ubuntu. |

### Isolated desktop walkthrough

1. Run the [saved comparison walkthrough](../tools/fixtures/source-fidelity/README.md#inspect-in-an-isolated-desktop-session).
   In the missing-file recovery tab, close the comparison, close the tab and
   choose **Discard**. Quit normally, then start the same isolated profile
   again. Confirm that the missing-file draft is absent.
2. Start another fresh profile. Copy the fidelity input to a disposable
   directory, open the copy and set **Backup generations** to **2** in
   Settings. Choose **Apply**. Cycle through **View → Source**, **WYSIWYG** and **Preview**
   without editing. Compare the copy with the fixture and check that the tab
   stayed clean. In WYSIWYG, insert `Edited ` at the start of the first
   paragraph and choose **File → Save** once.
3. Compare the saved bytes with the expected fixture. On macOS and Ubuntu,
   use `cmp`. On Windows, compare SHA-256 with `Get-FileHash -Algorithm SHA256`.
   Follow the [restore guide](install-2.27.3.md#restore-an-earlier-saved-version)
   to verify and open the single retained generation. It should have the
   input fixture's bytes, while the saved copy keeps the edited bytes.

Run the representative checks from the repository root with locked frontend
dependencies installed.

```sh
node --test tools/backup-acceptance.test.mjs tools/code-fixtures.test.mjs
npm run frontend:test -- comparisonFixtures.test.ts EditorView.sourceFidelity.test.tsx session.test.ts HelpDialog.test.tsx
```

The walkthrough exercises a seeded recovery and an ordinary restart after
Discard. For abrupt process termination and a checkpoint written by the live
editor, use the installed acceptance exercise. Final unflushed keystrokes
remain best effort. Consult the installed receipt for the exact platform and
release. The offline macOS fidelity runs cover LF and CRLF separately, while
the full four-variant matrix runs in the editor harness.

## Rendering and HTML export

Use **File → Export as HTML** to keep a separate copy with the rendered
diagrams and styles. **Getting started** covers export and linked resources.

| Example | What to look for | Supported surfaces | Help and checks |
| --- | --- | --- | --- |
| [Technical writing](../tools/fixtures/technical-writing-2.5.md) | Explicit math renders offline. Dollars outside math fences and spaces within inline code stay literal. The Mermaid and DOT blocks render from source. | WYSIWYG, Preview and HTML export. Source holds the notation. | **Mathematics** and **Code and diagrams**. The [technical-writing exercise](../tools/technical-writing-acceptance.mjs) checks the editor and exported HTML. |
| [Explicit C and C++ fences](../tools/fixtures/c-family-fences/tuning.md#explicit-c) | The [label controls](../tools/fixtures/c-family-fences/tuning.expectations.json) request C and C++ color, including the `c++` alias. The `text` and unknown labels stay plain. The [wider explicit sample](../tools/fixtures/code-highlighting-alpha3.md) also covers over-budget blocks. | Source, WYSIWYG, Preview and HTML export. | **Code and diagrams** and the [highlighting guide](supported-markdown.md#highlighting-unlabeled-code-fences). Run the [contrast check](../tools/fixtures/c-family-fences/README.md#run-the-measurements) or the [highlighting unit tests](../frontend/src/lib/codeHighlight.test.ts). |
| [Unlabeled C and C++ fences](../tools/fixtures/c-family-fences/tuning.md) | The tuning document's shared function and short expression stay plain. Compare the root, list and quote cases with the [released observations](../tools/fixtures/c-family-fences/README.md#tagged-v2293-baseline), which also show the wrong SQL guess in the independent array example. Turning off detection leaves explicit colors in place. | Source, WYSIWYG, Preview and HTML export. | **Code and diagrams**, **Markdown conventions** and the [highlighting guide](supported-markdown.md#highlighting-unlabeled-code-fences). The [isolated walkthrough](../tools/fixtures/c-family-fences/README.md#isolated-desktop-walkthrough) checks container placement, correspondence and exact bytes. |
| [Mixed code fences](../tools/fixtures/mixed-fences/mixed.md) | Detect strong unlabeled Python, XML and a fifth-position Dockerfile. Leave ambiguous code and prose plain. Honor explicit labels and renderer choices. | Source, WYSIWYG, Preview and HTML export. | **Code and diagrams**. The [fixture guide](../tools/fixtures/mixed-fences/README.md) includes the v2.28.3 history and a repeatable LF/CRLF classifier check. |
| [Offline HTML and active link](../tools/fixtures/mixed-fences/mixed.md) | Save an HTML copy containing code spans, static Mermaid and an active example hyperlink. In Split, the Preview label maps to the Markdown source. | HTML export and Split Preview. | **Getting started**, **Markdown conventions** and [Preview correspondence](preview-correspondence.md). The [installed export check](../tools/mixed-fence-installed-acceptance.mjs) verifies the anchor destination and code span behavior. |
| [DBML](../tools/fixtures/dbml-2.7.md) and [PlantUML components](../tools/fixtures/plantuml-component.md) | DBML displays the schema and composite relationship. PlantUML displays the declared components and labeled dependency. The [edited component sample](../tools/fixtures/plantuml-component-edited.md) shows how a source change appears in the diagram. | WYSIWYG, Preview, HTML export and qualified Finder Quick Look. | **Code and diagrams**, the [DBML guide](dbml-2.7.md) and the [PlantUML guide](supported-markdown.md#offline-plantuml-sequence-class-and-component-diagrams). See [native DBML checks](../tools/native-acceptance.mjs) and the [PlantUML component exercise](../tools/plantuml-component-acceptance.mjs). |
| [PostgreSQL](../tools/fixtures/sql-import/postgresql-retail.sql) and [SQLite](../tools/fixtures/sql-import/sqlite-notes.sql) imports | Preview the matching dialect, then append one DBML fence. One Undo removes the import and the SQL file stays unchanged. | Desktop SQL import. | The [SQL import manual](sql-import-preview.md) describes the native menu and subset. The [sample tests](../frontend/src/lib/sqlImportSamples.test.ts) exercise the shared schemas. |

Use the [source-fidelity example](#saving-and-recovering-documents) for
untouched wraps, hard breaks and line endings in the live editors. The
[C and C++ walkthrough](../tools/fixtures/c-family-fences/README.md#isolated-desktop-walkthrough)
links the remaining tab-after-quote parser gap. See the
[shell matrix](shell-preview-matrix.md) for native coverage.

## Native shell previews

| Surface | Existing example and expected result | Manual and checks |
| --- | --- | --- |
| macOS Finder Space and Preview pane | Try an exact filename from the [priority matrix](shell-preview-matrix.md#priority-cases), or the DBML or PlantUML component example above. Open Space first, then close it and compare **View → Show Preview**. Offline diagrams depend on the selected provider and its rendering limits. | **Code and diagrams**, the [DBML qualification](finder-dbml-qualification.md), [PlantUML component qualification](finder-plantuml-components-qualification.md) and [SupportOS runbook](supportos-qualification.md). |
| Windows Explorer | The [Explorer handler README](../native/windows-preview/README.md) describes Markdown preview in the preview pane. Use a copy of the fidelity input and look for readable Markdown content through the installed handler. | The [shell matrix](shell-preview-matrix.md) describes formats and selection. Use the [shell preview workflow](../.github/workflows/shell-previews.yml) for installed coverage. |
| Ubuntu Sushi and Ubuntu or Debian Dolphin | The optional Sushi handler previews Markdown in Nautilus Space on Ubuntu. Dolphin's optional plugin produces a Markdown thumbnail on Ubuntu or Debian. Use a copy of the fidelity input and check each available surface. | The [shell matrix](shell-preview-matrix.md) records the supported baseline. The [Sushi](../tools/test-sushi-preview-package.sh) and [Dolphin](../tools/test-dolphin-preview-package.sh) package checks exercise the packaged providers. |

Native provider selection depends on the shell, package and other registered
providers. The linked shell receipts apply to their recorded platforms and
versions. Check the renderer and fallback observations there before treating
an editor example as a shell example.

## Coverage to extend

The [examples inventory issue](https://github.com/rheiger/markWriter/issues/197)
tracks broader coverage and organization. Further language coverage belongs
to [#44](https://github.com/rheiger/markWriter/issues/44).
When an indexed feature changes, update its expected result, Help or manual
reference, and check alongside it. Prefer reusing an existing synthetic fixture.
