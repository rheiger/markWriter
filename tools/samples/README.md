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
- **mixed-fences.md** illustrates code fences, Unicode and export. Turn on
  **View → Syntax highlighting** and **Settings → Detect language in
  unlabeled code fences**.
  In **Preview**, compare the unlabeled Python, XML and later Dockerfile
  with the plain short assignment and prose. Disable detection and compare
  those same fences with the explicitly labeled JavaScript and Python.
  Use **File → Export as HTML** to see the offline Mermaid diagram and
  formatting in a browser. The **active export link** leads to
  https://example.com/. Visiting that site requires a connection.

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

On Apple silicon macOS, select a file in Finder and press Space to open
Quick Look. Then close the window and choose **View → Show Preview** to
compare the Finder Preview pane separately. The inventory describes
MarkWriter's renderer when Finder selects its provider. Syntax colors
depend on local enrichment. For generic data, the provider accepts the
exact names `Dockerfile`, `.gitignore` and `.dockerignore`. A competing
generic preview provider may handle those files. The `.ts` sample is text
TypeScript. Files recognized as transport streams go to Finder's native
movie preview. The JSONB rejection control shows a notice, while the
binary plist control decodes to readable XML. The RPM `.spec` control
displays literal text.

On Windows x64, the installer supplies a basic Markdown preview for
`*.md` and `*.markdown` in the Explorer Preview pane.

On Linux, install the companion for your distribution and try
`source-fidelity.md`. Select it in GNOME Files and press **Space**, or
enable previews in Dolphin to see its thumbnail. Both companions use the
system’s `text/markdown` classification.

| System | GNOME Files | Dolphin |
| --- | --- | --- |
| Debian 13 amd64 | Sushi 46.0-2 viewer ZIP | Dolphin thumbnail DEB |
| Ubuntu 26.04 x64 | Sushi 50.0-0ubuntu0.1 viewer ZIP | Dolphin thumbnail DEB |

The editor DEB targets Ubuntu 26.04. Both distributions can use the
preview companions independently of the editor. Use the
standalone source and data examples in Finder with MarkWriter's provider.
