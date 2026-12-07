# Preview correspondence ownership


Canonical source and the editing engines remain authoritative. The parser sidecar belongs to a document ID, source revision and render generation. Rendering never serializes WYSIWYG to obtain locations. Only the interactive Preview gets mapping attributes; ordinary rendering and HTML export do not.

All offsets are JavaScript UTF-16 units into the original source, including CRLF. Parser line maps establish block intervals. Inline raw Markdown is located monotonically inside its parser-owned line/cell interval, never by globally searching rendered text. Child token types consume delimiters, link destinations and atoms explicitly. Decoded entities and escapes retain source intervals per rendered code unit; nested-list prefixes and table pipe escapes retain original offsets. Unsupported transformations degrade to block correspondence rather than guessing a character position.

A character offset inside an entity/escape maps to its first rendered unit; its right boundary maps after the token. Delimiters and syntax gaps use their containing block boundary, visibly marked as block correspondence. Generated bullets, checkboxes, images and SVG labels map to their containing block; the Preview uses a dashed local block outline for such fallbacks. Soft/hard line breaks map to token/block boundaries. Preview stays read-only. Native selection is never replaced to draw mirrored source selection.

Interactive Preview link labels are selectable text: their destination remains a tooltip, while click/drag navigates the source rather than launching or dragging a URL. This is limited to the mapped renderer; exported HTML retains active links. Native Chromium reserves drags inside active anchors for URL dragging even with `draggable=false`, so disabling that attribute alone is insufficient.

The active mounted Markdown session owns its synchronization controller. It disposes listeners, observers and animation jobs on deactivate/mode change/close. Each callback checks owner plus source revision/render generation. Geometry is measured in animation frames and cached until content/layout invalidates it; scroll frames use that cache. Programmatic scrolling suppresses feedback through subsequent frames, while explicit wheel/pointer intent takes leadership immediately. Passive scrolling changes neither editor selection nor fold state. Explicit Preview selection may reveal its source range without focusing CodeMirror. Disabling synchronization clears correspondence and allows independent scrolling.

Standalone Preview positions line numbers in a separate, nonselectable gutter.
It uses the current source map and measures the first visible text on each
mapped source line. A soft break that shares its predecessor's visual row
does not add another number. Rendered diagrams and math leave blank gutter
space. Highlighted code numbers its own rows, and readable fence fallbacks
follow source lines. When the renderer cannot provide exact text correspondence,
a dashed marker indicates the block fallback. The rendered pane in Split
has no gutter.

Search is separate tab-local view state. Replacement validates editor identity and the exact engine document used to compute hits. Rendered searches operate within textblocks and stop at atoms/hard breaks; replacements are ProseMirror transactions preserving marks at the starting position. Source searches use canonical CodeMirror text and reveal folds only on explicit navigation. Replace All is one history event; query/highlight changes never enter history.

API evidence: installed markdown-it 15 parser/token declarations and source; installed CodeMirror 6 state/view/language/search declarations; Tiptap 3 and ProseMirror transactions/decorations/history. Official references: https://markdown-it.github.io/markdown-it/ , https://codemirror.net/docs/ref/ , https://tiptap.dev/docs/editor/api/editor . CodeMirror web retrieval returned 403; installed public declarations are the implementation reference.
