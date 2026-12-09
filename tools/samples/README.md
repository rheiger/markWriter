# MarkWriter sample documents

Extract this ZIP to a writable folder and open this guide or one of the
samples with **File → Open**. Duplicate a sample before editing it so you
can come back to its original form. The documents and diagrams work offline.

- **source-fidelity.md** has wrapped lines, a list, a quote and two kinds of
  hard break. Open a copy and switch between **View → Source**, **WYSIWYG**
  and **Preview**. The source stays the same and the tab stays clean.
- **technical-writing.md** combines explicit math, inline code, a JavaScript
  fence, Mermaid and Graphviz DOT. In **Preview**, look for both diagrams,
  math and highlighted JavaScript. Switch to **Source** to see their notation
  and the spaces and tabs in the inline code.
- **mixed-fences.md** illustrates code fences, Unicode and export. Use
  **File → Export as HTML** and open the saved HTML in your browser. The
  Mermaid diagram and styles are embedded and readable offline. The
  **active export link** remains clickable and leads to https://example.com/.
  Visiting that external site requires a connection. The Dockerfile fence
  is a display example.

All samples in this archive are synthetic MarkWriter project material.
The included LICENSE carries the MIT terms and copyright attribution.

## Editor gutter walkthrough

Open **editor-gutters.md** in a narrow window. Source and the raw pane in
Split count physical Markdown lines, including blank lines, and leave visual
wrap continuations empty. WYSIWYG numbers the two highlighted TSX payload rows
from 1 and resumes document numbering at the heading on line 19 after the
rendered Mermaid diagram. The rendered Split pane has no gutter. Toggle
**Line Numbers** in View and confirm the text and file bytes stay the same.
The second half combines math and intentionally unknown or malformed fences.

## Standalone preview walkthrough

Use an extracted copy in a dedicated folder. The code, configuration and
build files are synthetic examples for viewing. Keep their exact filenames,
including the extensionless names and leading dots.

On Apple silicon macOS, select a file in Finder and press Space. The table
describes MarkWriter’s expected renderer behavior when Finder selects its
provider. Syntax color depends on local WebKit enrichment. A competing provider
may win. For files with no recognized type, MarkWriter checks exactly
`Dockerfile`, `.gitignore` and `.dockerignore` before reading them. Finder uses
one provider for the generic data type, so another selected provider can
handle those three names. The shared `.ts` suffix displays bounded UTF-8
TypeScript as highlighted source and opens real MPEG transport streams in
Finder’s native movie player. The binary fixtures exercise readable fallback
messages or the system’s native preview.

On Windows x64, the installer supplies a basic Markdown preview for
`*.md` and `*.markdown` in Explorer. On Ubuntu 26.04 x64 the optional Sushi
provider renders basic Markdown in Nautilus, and the optional Dolphin plugin
supplies Markdown thumbnails. Neither platform supplies MarkWriter previews
for the standalone code or structured inputs. Check the installed provider
and the system’s `text/markdown` classification when comparing desktop results.
