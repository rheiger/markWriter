# Synthetic examples

Start here to try MarkWriter features with repository examples and see the
expected results. Open disposable copies of any files you plan to edit. Use a
fresh profile for persistence checks. The [isolated desktop setup](development-setup.md#5-launch-with-isolated-preferences-and-recovery)
explains how to start MarkWriter with `MARKWRITER_PROFILE_DIR`. In the app,
open **Help → User Guide** to find the Help topics below.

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

| Example | What to look for | Help and checks |
| --- | --- | --- |
| [Technical writing](../tools/fixtures/technical-writing-2.5.md) | Explicit math renders offline. Dollars outside math fences and spaces within inline code stay literal. The Mermaid and DOT blocks render from source. | **Mathematics** and **Code and diagrams**. The [technical-writing exercise](../tools/technical-writing-acceptance.mjs) checks the editor and exported HTML. |
| [Code highlighting](../tools/fixtures/code-highlighting-alpha3.md) | Supported explicit fences show syntax color, and unknown languages or over-budget blocks remain readable. | **Code and diagrams** and the [language guide](supported-markdown.md). The [fixture inventory test](../tools/code-fixtures.test.mjs) verifies the expected examples are present. [Native acceptance](../tools/native-acceptance.mjs) exercises rendering in the editor. |
| [Mixed code fences](../tools/fixtures/mixed-fences/mixed.md) | Detect strong unlabeled Python, XML and a fifth-position Dockerfile. Leave ambiguous code and prose plain. Honor explicit labels and renderer choices. | The [fixture guide](../tools/fixtures/mixed-fences/README.md) includes an isolated walkthrough, the baseline and a repeatable classifier check on LF and CRLF. |
| [DBML](../tools/fixtures/dbml-2.7.md) and [PlantUML components](../tools/fixtures/plantuml-component.md) | DBML displays the schema and composite relationship. PlantUML displays the declared components and labeled dependency. The [edited component sample](../tools/fixtures/plantuml-component-edited.md) shows how a source change appears in the diagram. | **Code and diagrams**, the [DBML guide](dbml-2.7.md) and the [PlantUML guide](supported-markdown.md#offline-plantuml-sequence-class-and-component-diagrams). See [native DBML checks](../tools/native-acceptance.mjs) and the [PlantUML component exercise](../tools/plantuml-component-acceptance.mjs). |
| [PostgreSQL](../tools/fixtures/sql-import/postgresql-retail.sql) and [SQLite](../tools/fixtures/sql-import/sqlite-notes.sql) imports | Preview the matching dialect, then append one DBML fence. One Undo removes the import and the SQL file stays unchanged. | The [SQL import manual](sql-import-preview.md) describes the native menu and subset. The [sample tests](../frontend/src/lib/sqlImportSamples.test.ts) exercise the shared schemas. |

## Native shell previews

| Surface | Existing example and expected result | Manual and checks |
| --- | --- | --- |
| macOS Finder Quick Look | Try the DBML or PlantUML component example above with Finder's Space preview. The diagram renders offline when Finder selects MarkWriter's provider and the input fits its rendering limits. | **Code and diagrams**, the [DBML qualification](finder-dbml-qualification.md), [PlantUML component qualification](finder-plantuml-components-qualification.md) and [SupportOS runbook](supportos-qualification.md). |
| Windows Explorer | The [Explorer handler README](../native/windows-preview/README.md) describes Markdown preview in the preview pane. Use a copy of the fidelity input and look for readable Markdown content through the installed handler. | The [shell matrix](shell-preview-matrix.md) describes formats and selection. Use the [shell preview workflow](../.github/workflows/shell-previews.yml) for installed coverage. |
| Ubuntu Sushi and Dolphin | The optional Sushi handler previews Markdown in Nautilus. Dolphin's optional plugin produces a Markdown thumbnail. Use a copy of the fidelity input. | The [shell matrix](shell-preview-matrix.md) records the supported baseline. The [Sushi](../tools/test-sushi-preview-package.sh) and [Dolphin](../tools/test-dolphin-preview-package.sh) package checks exercise the packaged providers. |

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
