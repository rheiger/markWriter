# Markdown source-fidelity fixtures

`installed.input.md` contains synthetic UTF-8 Markdown with LF line endings and
a final LF. The first paragraph is the edit target. The blocks that follow
contain a soft-wrapped paragraph, an indented list continuation, a wrapped block
quote, and hard breaks written with two trailing spaces and a backslash.
`installed.expected.md` contains the exact output after inserting `Edited ` at
the start of the first paragraph in WYSIWYG. Git preserves both files as raw
bytes.

The frontend editor harness runs a no-op round trip through the editor modes
and applies the same WYSIWYG edit. It checks canonical bytes against the input
or expected output in four cases. Both LF and CRLF are tested with and without a
final newline. The harness generates these variants from the tracked LF files
so checkout settings do not determine the tested bytes. From the repository
root, with the locked frontend dependencies installed, run:

```sh
npm run frontend:test -- EditorView.sourceFidelity.test.tsx
```

The installed macOS qualification uses the original LF pair. It opens a
disposable copy of the input, applies the WYSIWYG edit, and compares the file
saved by MarkWriter with the expected fixture.

## Compare raw Markdown

The comparison fixtures reuse the two tracked Markdown files above. The
[profile preparer](prepare-comparison.mjs) writes copies to a fresh temporary
directory and seeds three unsaved tabs in that profile's workspace. JSON
escapes preserve the exact Markdown line endings across platforms.

| Tab | Saved baseline and unsaved changes | Expected comparison |
| --- | --- | --- |
| `separated.md` | The original input is on disk. The buffer uses `installed.expected.md` with a second edit from `Last line.` to `Last edited line.` | Lines 1 and 15 change. Changes with context shows two groups. Full document includes the identical middle lines, including the soft wrap, list and quote continuations and both hard breaks. |
| `line-endings.md` | The original input is on disk. Only the first LF changes to CRLF and the final LF is removed. | Lines 1 and 15 differ only in their endings. Every visible letter and every intermediate line ending is unchanged. |
| `missing.md (recovery)` | A legacy dirty workspace contains `Recovered draft.` followed by LF. Its file is missing and the workspace has no saved baseline. | The comparison reports the unavailable baseline. The recovered text remains editable after closing the comparison. |

From the repository root, run the fixture recovery and editor checks together:

```sh
npm run frontend:test -- comparisonFixtures.test.ts EditorView.sourceFidelity.test.tsx
```

### Inspect in an isolated desktop session

Follow the [native development setup](../../../docs/development-setup.md#5-launch-with-isolated-preferences-and-recovery).
Start the frontend dev server in the first terminal as described there. In a
second terminal at the repository root, launch the comparison-enabled build
using the seeded profile:

```sh
export MARKWRITER_PROFILE_DIR="$(node tools/fixtures/source-fidelity/prepare-comparison.mjs)"
(cd src-tauri && node ../frontend/node_modules/@tauri-apps/cli/tauri.js dev)
```

1. Dismiss the expected recovery warning about `missing.md`. In each tab, open
   **View → Compare with Saved Markdown…** and check the result against the table.
   Try **Side by side** and **Unified**, then **Full document** and **Changes with
   context**. In the separated case, the changes should remain visible in all
   four combinations.
2. Close the comparison, change a word in the first tab and reopen it. Verify
   the new edit appears. Close the comparison again and undo that edit.
3. For an empty baseline, open a new untitled tab and type a line. Its comparison
   should show the added text. For a clean baseline, open a disposable copy of
   `installed.input.md` and compare before editing. It should report no changes.

Each preparer invocation produces a fresh profile and independent document
copies. Quit the test app and stop its dev server when finished.
