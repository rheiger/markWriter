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
