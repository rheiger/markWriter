# Synthetic examples

Start here to try MarkWriter features with repository examples and see the
expected results. Open disposable copies of any files you plan to edit. Use a
fresh profile for persistence checks. The [isolated desktop setup](development-setup.md#5-launch-with-isolated-preferences-and-recovery)
explains how to start MarkWriter with `MARKWRITER_PROFILE_DIR`. In the app,
open **Help → User Guide** to find the Help topics below.

[Try everyday editing](#everyday-editing) · [Find a task or gap](#task-inventory)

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

## Everyday editing

Keep this page offline alongside the extracted samples. Start each exercise
with clean copies on a local disk. The filenames below are at the ZIP root.
The [download table](#downloadable-samples) links their exact repository
sources. Check the active tab name, opening line and pane before each edit.
For a [list of tasks and gaps](#task-inventory), see the inventory below.

### Keep a selection across wraps

**Help topic — Appearance and settings** · `editor-gutters.md`

1. Choose **View → Source**. In Settings enable **Wrap source lines** and
   **Show soft-wrap continuation markers**, then **Apply**. Start with
   **View → Line Numbers** checked. Narrow the window until line 3 wraps
   several times. Look for a small arrow on each continuation instead of
   another number.
2. Click in the editor and Select All. Toggle **Line Numbers** off and on.
   The highlight should start at the `#` of `# Editor gutter sample` and
   follow the text as it moves. Check the background across the wrapped
   rows and look for the arrows through the highlight. Copy and compare
   with the original text, including the folded fences.
3. Start partway through a continuation and extend the selection backwards
   with Shift+Up into an earlier row. Copy before and after both toggles
   and compare the two ends of the text. Repeat both selections in
   **View → Split**, in the left Markdown pane. Preview is read-only.

A gap beside selected letters, a hidden arrow or a changed selection fails
even if the tab stays clean. Clear the selection and restore the window
width, view and settings. [Gutter tests](../frontend/src/components/EditorView.lineNumbers.test.tsx)
mock layout bounds. Inspect the actual pixels separately, as in the
[historical macOS check](https://github.com/rheiger/markWriter/pull/361).

### Find a word inside a diagram

**Help topic — Find and navigate** · `editor-gutters.md`

1. In Settings enable **Collapse diagram and embedded-image source by
   default** and **Apply** before opening the copy. In **Source**, check
   the heading `# Editor gutter sample` and collapse the Mermaid blocks
   if needed. Choose **Edit → Replace…**. Enable **Match case** and clear
   **Whole word** and **Regex**. Find `Draft`. Expect two matches, one
   in each Mermaid fence, even when folded.
2. Enable **Regex** and enter `Dr[a]ft`. Wait for the same two matches.
   Turn Regex off and restore `Draft`. Enter `Plan` in **Replace with**
   before choosing a match. Use **Next** until **1 of 2** highlights
   `Draft` in `Draft --> Review`. Click **Replace** once. Look for
   `Plan --> Review`, one remaining `Draft` and a dirty tab. Close Find
   and use **Edit → Undo** in the editor.
3. In **WYSIWYG**, use **Edit → Find…** with the same literal options.
   `Outer` matches once in the list. `Draft` gives **No matches** because
   diagram interiors are excluded. With `Draft` still entered, choose
   **Search source** to see both hits again.

A second changed fence or a missing match after Undo is a failure.
Close Find, restore the folding preference and discard any remaining
changes. See the [search tests](../frontend/src/lib/editorSearch.test.ts),
[regex tests](../frontend/src/lib/regexSearch.test.ts) and
[editor integration tests](../frontend/src/components/EditorView.test.tsx).

### Keep two drafts separate

**Help topic — Files and recovery** · `editor-gutters.md` and `source-fidelity.md`

1. Use **Source** with backup generations at zero in a fresh profile.
   Keep the gutter copy as LF with its final newline. For the second copy
   use CRLF without a final newline. Use the Node 24 steps below
   to prepare and check the copies, or use a local editor and file comparison tool.
2. Open both copies as tabs in one window. Insert `X` before `Editor` in
   the first heading and `Y` before `Intro paragraph.` in the second tab.
   Both tabs should have dots. In each, visit **Preview** and return to
   **Source**. Look for `XEditor` in one and `YIntro` in the other.
3. In the gutter tab choose **Edit → Undo**, then **Redo**. Only its `X`
   and dot should disappear and return. Save that tab. The other dot
   should remain. In the fidelity tab repeat Undo and Redo for `Y` and
   Save. Both dots should now be gone.

For an exact check, start `node` in the extracted folder. Paste this
**before** opening the files. Use the two `.md` copies in `practice` and
leave the Node prompt open. The expected bytes stay in memory.

```js
const fs = require('node:fs')
fs.mkdirSync('practice')
const gutter = 'practice/editor-gutters.md'
const fidelity = 'practice/source-fidelity.md'
const a = fs.readFileSync('editor-gutters.md', 'utf8')
const b = fs.readFileSync('source-fidelity.md', 'utf8').replace(/\n$/, '').replaceAll('\n', '\r\n')
fs.writeFileSync(gutter, a, { flag: 'wx' })
fs.writeFileSync(fidelity, b, { flag: 'wx' })
```

After saving, paste these two lines. Expect `true` twice. A missing edit,
an edit in the wrong file or even one changed newline fails.

```js
console.log(fs.readFileSync(gutter).equals(Buffer.from(a.replace('# Editor', '# XEditor'))))
console.log(fs.readFileSync(fidelity).equals(Buffer.from('Y' + b)))
```

Exit Node with `.exit`. Close the copies and remove only the practice
folder you created.
See [tab menu tests](../frontend/src/components/DocumentTabs.test.tsx),
[Save ownership tests](../frontend/src/store/useAppStore.test.ts) and
the [ownership contract](document-ownership.md). Compare the files even
if both tabs look clean.

### Move a draft without losing Undo

**Help topic — Files and recovery** · `editor-gutters.md` and `source-fidelity.md`

Use the [gutter sample](../tools/fixtures/editor-gutters/source.md) and
the [fidelity sample](../tools/fixtures/source-fidelity/installed.input.md)
from the downloaded ZIP. Start with a fresh isolated profile and one
window. Prepare the two pairs of disposable files with the Node commands
below. In the first round, move the gutter copy (LF with a final newline).
In the second round, repeat with fresh copies and move the fidelity copy
(CRLF without a final newline).

1. Open both copies for the round in the first window. Choose **View →
   Source** for both. In the gutter copy type `X` immediately before
   `Editor` in `# Editor gutter sample`. In the fidelity copy type `Y`
   before `Intro paragraph.`. Both tabs should have unsaved dots.
2. Choose **Window → New Window**. Return to the first window and select
   `XEditor` or `YIntro` in the copy to move. Right-click its tab, choose
   **Move Tab to Window…**, and pick the new window. The destination
   should activate the moved tab with its selection and unsaved dot.
   The first window should still have the other dirty draft. Try **File →
   Open** for the moved path from the first window. The destination
   should receive focus without opening a second tab for that path.
3. In the destination, open **View → Compare with Saved Markdown…**.
   Check the original first line under **Saved Markdown** and the same
   line with the single new letter under **Current Markdown**. Close the
   comparison. Choose **Edit → Undo** and expect the original line and a
   clean tab. Check that the other edit and its dot stay in the first
   window. Return to the destination and choose **Edit → Redo**. Expect
   the moved edit and dot back.
4. In the first window, verify the other edit and dot are still there.
   Undo it there. Only that edit and its dot should disappear. Check the
   moved edit and dot in the destination, then redo the other edit in the
   first window. Back in the destination, choose **Window → Close Window**
   and click **Cancel** in the unsaved-changes prompt for the moved copy.
   The window and its dirty draft should remain. Check both copies on disk
   before saving.
5. Choose **File → Save** in the destination. The dot should clear. Close
   the moved tab and reopen the same copy in **Source**. Expect the edit
   and a clean tab. Close it again. In the first window, close the other
   tab and **Discard** its edit. Check the saved bytes, the discarded
   copy's original bytes and both extracted originals. Close the now
   empty destination window before the next round.

Start `node` (Node 24+) in a fresh ZIP extraction before step 1. Paste
this block and leave the prompt open. The originals stay at the ZIP root.

```js
const fs = require('node:fs')
const names = ['editor-gutters.md', 'source-fidelity.md']
const rounds = ['move-lf', 'move-crlf']
const originals = names.map(name => fs.readFileSync(name))
const [gutter, fidelity] = originals.map(bytes => bytes.toString('utf8'))
const baseline = [gutter, fidelity.replace(/\n$/, '').replaceAll('\n', '\r\n')]
const edited = [gutter.replace('# Editor', '# XEditor'), 'Y' + baseline[1]]
for (const dir of rounds) {
  fs.mkdirSync(dir)
  names.forEach((name, index) => fs.writeFileSync(`${dir}/${name}`, baseline[index], { flag: 'wx' }))
}
function checkMove(round, saved) {
  names.forEach((name, index) => {
    const expected = saved && index === round ? edited[index] : baseline[index]
    console.log(name, fs.readFileSync(name).equals(originals[index]),
      fs.readFileSync(`${rounds[round]}/${name}`).equals(Buffer.from(expected)))
  })
}
```

Open the copies from `move-lf` in round one and from `move-crlf` in round
two. At the end of step 4 run `checkMove(0, false)` or `checkMove(1, false)`
for the respective round. At the end of step 5 run `checkMove(0, true)` or
`checkMove(1, true)`. Expect `true true` on both filename rows each time.
A changed original, wrong destination or altered line ending fails the check.

After both rounds, exit Node with `.exit`, quit the isolated app and remove
only the `move-lf` and `move-crlf` folders and the profile you created for
this exercise. See the [workspace tests](../frontend/src/lib/windowWorkspace.test.ts)
and the [native window checks](../tools/window-acceptance.mjs).

### Undo one table cell edit

**Help topic — Markdown conventions** · `source-fidelity.md`

1. Make a fresh copy of the [fidelity sample](../tools/fixtures/source-fidelity/installed.input.md).
   For an exact check, prepare both copies below first and repeat the steps on each.
2. Open the copy in **View → Source**. Place the caret just after the
   period in `Last line.` on line 15, before any newline. Choose **Insert Table**
   on the toolbar and click the second square in the second row (2 columns
   × 2 rows including the header). Expect a blank line and then these lines.

   ```markdown
   |  |  |
   | --- | --- |
   |  |  |
   ```

3. On the bottom row, place the caret between the first two spaces and
   type `X`. Expect `| X |  |`. Choose **Edit → Undo** once. Only the
   `X` should disappear. The table, empty right cell and unsaved dot stay.
4. Choose **Edit → Redo**, save, close and reopen the copy in **Source**.
   Look for `| X |  |` again and a clean tab. A lost table, changed neighbor,
   rewrapped paragraph or altered hard break fails the check.

For a byte comparison, start `node` (Node 24+) in a fresh extraction.
Paste this before step 2 and leave the prompt open. Use only the files
in `tables`. One starts with LF endings and a final newline, the other
with CRLF endings and no final newline.

```js
const fs = require('node:fs')
const original = fs.readFileSync('source-fidelity.md')
const body = original.toString().slice(0, -1)
const crlf = body.replaceAll('\n', '\r\n')
fs.mkdirSync('tables')
fs.writeFileSync('tables/lf.md', original, { flag: 'wx' })
fs.writeFileSync('tables/crlf.md', crlf, { flag: 'wx' })
```

After step 4 on both files, paste the following. Expect three `true`
results. The picker adds two line breaks on each side of the table.
The original LF still follows those breaks in the first copy.

```js
const table = '\n\n|  |  |\n| --- | --- |\n| X |  |\n\n'
console.log(fs.readFileSync('tables/lf.md').equals(Buffer.from(body + table + '\n')))
console.log(fs.readFileSync('tables/crlf.md').equals(Buffer.from(crlf + table.replaceAll('\n', '\r\n'))))
console.log(fs.readFileSync('source-fidelity.md').equals(original))
```

Exit with `.exit`, close both copies and remove only the `tables` folder
you created. Start again from the untouched sample.
See the [table commands](../frontend/src/lib/tableCommands.test.ts) and
[picker tests](../frontend/src/components/TablePicker.test.tsx). The [native walkthrough](../tools/native-acceptance.mjs) checks both line endings in isolated WebViews.

### Change theme and fonts independently

**Help topic — Appearance and settings** · `source-fidelity.md`

1. In a [fresh isolated profile](development-setup.md#5-launch-with-isolated-preferences-and-recovery),
   open a disposable copy of the [fidelity sample](../tools/fixtures/source-fidelity/installed.input.md)
   in **View → Source**. Open **Help → User Guide → Appearance and settings**
   for the settings overview. Open **Settings** from **File** on Windows or
   Linux, or the application menu on macOS. Record the starting theme, both
   font families and both text sizes. Make sure **Restore tabs on startup** is on.
2. Add one `X` after `Last line.` and select `Intro` on the first line. The
   tab should have an unsaved dot. Use `Intro paragraph.` for all comparisons.
   In **Settings**, draft a different theme, family and size for each editor,
   then choose **Cancel**. The appearance and saved preferences should still
   match the starting values.
3. Set **Theme** to **Light** and choose **Apply**. Record the appearance of
   `Intro paragraph.` in **Source**, both panes of **Split**, **WYSIWYG**
   and **Preview**. Return to Source and check that `Intro` is still selected
   and the unsaved dot remains.
4. Change only **Source font** and choose **Apply**. Choose an installed
   family with visibly different letters or spacing at the same size. Try
   Georgia on Windows, DejaVu Serif on Linux or Georgia on macOS if available.
   Compare all four views again. Only **Source** and the source pane of
   **Split** should change. Next change only **Source text size** to **22px**,
   choose **Apply** and repeat the comparison.
5. Change only **Rendered font** and choose **Apply**. Try an installed family
   such as Courier New on Windows or macOS, or DejaVu Sans Mono on Linux.
   Check that the glyphs or spacing change at the same size in the rendered
   pane of **Split**, **WYSIWYG** and **Preview**. Both source panes should
   keep their current appearance. Next change only **Rendered text size** to
   **24px**, choose **Apply** and repeat the comparison. Choose another locally
   installed family if the paragraph looks the same after a family change.
6. Apply **Dark** and repeat the comparison. The colors should change and the
   fonts and sizes should stay as set. Back in **Source**, check the exact
   `Intro` selection, unsaved dot and final-line edit. Choose **Edit → Undo**
   once. Only the `X` should disappear and the tab should become clean.
7. Quit and relaunch with the same isolated profile. Verify the settings,
   Dark appearance and independent fonts in all four views again. The copy
   should reopen clean and show the original text. The Undo check belongs
   before the restart.
8. In **Settings**, use **Reset to Defaults** and **Apply** to restore the
   starting values of the fresh profile. If those values were customized for
   the exercise, re-enter the recorded values and choose **Apply** instead.
   Check the theme, families and sizes in Settings and across all four views.
   Confirm the extracted original and the copy both still match the extracted
   archive bytes, then quit and remove only the exercise copy and profile.

See the [Settings dialog tests](../frontend/src/components/SettingsDialog.test.tsx)
and the [native walkthrough](../tools/native-acceptance.mjs). On Windows and
Linux, the [appearance checks](../tools/appearance-acceptance.mjs) measure
the paragraph glyph widths in the native WebView and verify persisted settings
after a normal quit and relaunch in the isolated profile.

## Saving and recovering documents

| Example | Expected result | Help and checks |
| --- | --- | --- |
| [Explicit Save backups](../tools/backup-acceptance.mjs) | With two generations enabled, changing a synthetic file through A → B → C → D gives histories [A], [B, A] and [C, B]. Repeat Save of D leaves [C, B]. Copy and verify B at a fresh path. The original still contains D. | **Files and recovery** covers **Backup generations** and the [restore guide](install-2.27.3.md#restore-an-earlier-saved-version) explains how to verify a generation. The [installed backup acceptance](evidence/pi-2.27-backup-acceptance.md) describes the macOS, Windows and Ubuntu exercises. The [history reader test](../tools/backup-acceptance.test.mjs) checks manifest and bytes without running the editor. |
| [Saved Markdown comparison](../tools/fixtures/source-fidelity/README.md#compare-raw-markdown) | The seeded separated draft changes lines 1 and 15. The line-endings draft changes only the first LF to CRLF and removes the final LF. The missing-file draft reports **The saved Markdown is unavailable for this draft.** | **Files and recovery** explains **View → Compare with Saved Markdown…**. The [fixture test](../frontend/src/lib/comparisonFixtures.test.ts) checks recovery and comparison inputs. The fixture guide has an [isolated desktop walkthrough](../tools/fixtures/source-fidelity/README.md#inspect-in-an-isolated-desktop-session). |
| [Source fidelity](../tools/fixtures/source-fidelity/installed.input.md) | Mode changes preserve the input bytes. In WYSIWYG, inserting `Edited ` at the start of the first paragraph and saving yields the [expected file](../tools/fixtures/source-fidelity/installed.expected.md), including the untouched wrapping and hard breaks. | **Getting started**, **Markdown conventions** and the [editing guide](supported-markdown.md) describe canonical Markdown. The [editor test](../frontend/src/components/EditorView.sourceFidelity.test.tsx) covers LF and CRLF, with and without a final newline. The [SupportOS runbook](supportos-qualification.md#evidence-and-cleanup) documents the native Save check. |
| [Workspace recovery and Discard](../tools/backup-acceptance.mjs) | A completed checkpoint restores a dirty tab on restart while disk still contains D and the comparison uses D as the saved baseline. Close with **Discard**. Another restart leaves the draft absent and [C, B] still readable. If the original changed or vanished, recovery opens a separate draft. | **Files and recovery** covers interrupted sessions and external changes. The ownership contract above explains checkpoint timing and Discard. The [session tests](../frontend/src/lib/session.test.ts) cover recovery conflicts, and the [installed backup acceptance](evidence/pi-2.27-backup-acceptance.md) documents the same-owner and second-restart cases on Windows and Ubuntu. |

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

## Task inventory

Count each outcome once across the [README features](../README.md#features)
and [User Guide](../frontend/src/components/HelpContent.ts). Related views,
shortcuts, dialects and platforms share a row. **Existing** means the index
or a linked walkthrough gives an input, action and recognizable result.
**Partial** demonstrates only part of the task. **Missing** lacks an indexed
exercise even if a test exists. **Non-file** needs an app, service or OS
procedure to establish the outcome. These grades describe documentation.
For installed results check the version and provider in the linked evidence.

| Task | Help topic | Coverage | Example, check or smallest next step |
| --- | --- | --- | --- |
| Keep selected text aligned while wrapping | Appearance and settings | Existing | [Selection](#keep-a-selection-across-wraps) |
| Search folded and rendered text and replace in Source | Find and navigate | Existing | [Search](#find-a-word-inside-a-diagram) |
| Edit, undo and save two independent tabs | Files and recovery | Existing | [Drafts](#keep-two-drafts-separate) |
| Edit rendered text and preserve untouched Markdown | Getting started | Existing | [Source fidelity](#saving-and-recovering-documents) |
| Compare saved and draft text | Files and recovery | Existing | Saved Markdown comparison with separated edits, endings and a missing file |
| Restore a backup generation | Files and recovery | Existing | Explicit Save backups and isolated desktop walkthrough |
| Recover a session and discard a draft | Files and recovery | Existing | Workspace recovery and Discard |
| Reload or save a copy after an outside change | Files and recovery | Partial | Recovery covers conflicts. Adapt the [external change check](../tools/external-file-acceptance.mjs) into a warning and Save a Copy exercise. |
| Move a tab to another window | Files and recovery | Missing | [Move a draft without losing Undo](#move-a-draft-without-losing-undo) is pending an isolated desktop walkthrough. |
| Format text and toggle tasks | Markdown conventions | Partial | Fidelity covers lists and breaks. Add a checkbox round trip using the guide’s small document. |
| Edit a table | Markdown conventions | Existing | [Undo one table cell edit](#undo-one-table-cell-edit) |
| Map Split selections and scrolling | Markdown conventions | Partial | The export example covers a link label. Add a dashed block fallback and scroll check beside it. [Sync tests](../frontend/src/lib/previewSync.test.ts) |
| Read rendered line numbers | Appearance and settings | Partial | The ZIP walkthrough covers WYSIWYG. Add standalone Preview beside it. [Preview tests](../frontend/src/components/EditorView.previewLineNumbers.test.tsx) |
| Change theme and independent fonts | Appearance and settings | Missing | [Change theme and fonts independently](#change-theme-and-fonts-independently) is pending an isolated desktop walkthrough. |
| Highlight explicit and unlabeled fences | Code and diagrams | Existing | [Rendering and export](#rendering-and-html-export), including mixed and over-budget cases |
| Render Mermaid and DOT offline | Code and diagrams | Existing | Technical writing |
| Render PlantUML components | Code and diagrams | Existing | Original and edited component examples |
| Render PlantUML sequence and class diagrams | Code and diagrams | Partial | The editing guide gives snippets. Pair each with an expected label and fallback in the index. |
| Render DBML relationships | Code and diagrams | Existing | DBML schema |
| Preview SQL DDL and append DBML | Code and diagrams | Existing | SQL import manual and two dialects above. Help covers the output format. |
| Render explicit math | Mathematics | Existing | Technical writing and literal dollar controls |
| Export HTML with active links | Getting started | Existing | Mixed fences and export check |
| Compare Finder Space and Preview pane | Code and diagrams | Existing | [Native shell previews](#native-shell-previews) and provider matrix |
| Inspect Explorer, Sushi and Dolphin output | Linux file manager previews | Existing | Native shell previews, including the separate Explorer manual for Windows |
| Search offline Help for a shortcut | Keyboard shortcuts | Non-file | Search for Undo in User Guide. [Help tests](../frontend/src/components/HelpDialog.test.tsx) |
| Download the matching sample pack | Getting started | Non-file | [Download and checksum](#downloadable-samples) |
| Choose a default app | Choose a default editor | Non-file | Check actual file delivery separately from registration. [Windows qualification](windows-default-editor-qualification.md) |
| Check for an update | Appearance and settings | Non-file | Compare manual and automatic notices. [Update checks](../tools/update-check-acceptance.mjs) |
| Transfer settings and keep local folders | Appearance and settings | Non-file | Review imported values before Apply. [Profile tests](../frontend/src/lib/settingsProfile.test.ts) |
| Set up optional Linux providers | Linux file manager previews | Non-file | [Companion setup](linux-preview-setup.md) |

The [v2.39.1 guide](https://github.com/rheiger/markWriter/blob/v2.39.1/docs/examples.md#task-inventory)
had 16 existing, 5 partial, 3 missing and 6 non-file tasks.
The table exercise brings the totals to **17 existing, 5 partial, 2 missing
and 6 non-file** out of 30. The [catalog](../tools/samples/fixtures.json)
supplies 30 samples and 19 controls, unchanged since v2.39.1. Of these 49 entries,
13 read repository sources and 36 use inline bytes. The generated README
and the project LICENSE bring the ZIP to 51. The 13 probe-only rows and specialist
fixtures such as the SQL import schemas stay outside the ZIP.

When a feature changes, update the row, Help reference, expected result
and linked check together. Reuse synthetic inputs. Keep downloadable
filenames in the archive table aligned with the catalog and run
`node --test tools/examples.test.mjs tools/build-samples.test.mjs`.
Track wider gaps in [#197](https://github.com/rheiger/markWriter/issues/197)
and further language coverage in [#44](https://github.com/rheiger/markWriter/issues/44).
