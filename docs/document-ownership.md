# Document ownership and local persistence


Canonical Markdown lives once in an ordered document collection, identified by stable ID. The active document is a derived selection. Revision/saved-content metadata belongs to each document. Editor sessions retain engine states, selection, mode and scroll per open document; closing disposes them. Inactive sessions must not render previews or handle active-document callbacks.

Save/Save As/export capture the document ID, source revision and destination before dialogs/I/O. Completion updates only that owner and acknowledges only captured content. Conflicting open destinations are rejected; per-document writes are serialized. Close and Quit use Save/Discard/Cancel and preserve buffers on cancellation, failure or newer edits.

Within the running desktop app, Tauri tracks the window and tab that own each
canonical path. Opening an owned path focuses its existing tab. Moving a tab
commits the source and destination recovery snapshots together, then transfers
the live editor state in memory. A move is unavailable while the source window
has a pending document operation or either editor is composing text.

Open local files are checked for outside changes one tab at a time, including inactive tabs, with 500 ms between checks. The checker compares exact UTF-8 bytes up to 1 MiB, detects unavailable paths separately and reports when the size limit prevents automatic checking. A warning preserves the existing buffer. Reload from Disk reads the latest available bytes, requires confirmation to discard edits, and starts new undo histories in that tab. Save a Copy creates a new file without replacing its destination or changing tab ownership.

Every save to an owned path compares the current disk bytes to the last saved baseline after staging the new file. The comparison also rechecks the file identity and metadata before atomic replacement. Saves through MarkWriter's own document queue are serialized. Local filesystem APIs do not provide a portable atomic compare-and-replace for an uncooperative external writer. An external write or rename between the last check and replacement can still race. Remote filesystems and cloud placeholders are outside this qualification.

Explicit Save captures the applied backup generation count with the document.
When a modified Save replaces existing bytes with backups enabled, native
storage secures the preimage before the original is replaced. Save As validates
the confirmed existing destination or creates a new file exclusively. The
backup belongs to the destination path. Save a Copy, export and workspace
snapshots use their own write paths.

Original replacement commits the document Save. A later backup maintenance
error reports that the capture was saved and leaves the recovery record for
reconciliation. A failure before replacement leaves the draft and the saved
baseline in place. The [backup restoration guide](install-2.27.3.md#restore-an-earlier-saved-version)
describes how to identify and copy a retained generation.

Settings and workspace snapshots use separate versioned JSON schemas in native config/data directories, atomic replacement, validation/migration and visible recoverable errors. Corrupt originals are retained. Recovery snapshots are debounced local copies, never writes to original documents; disk-source comparison at restart detects conflicts. Explicit discard removes recovery ownership before closing. Both editor histories survive tab switches and successful moves between windows. A move transfers the histories in memory. A process restart restores document recovery data with fresh histories. Final unflushed keystrokes cannot be guaranteed after abrupt termination.

Keep settings authoritative in the store. Dialog drafts apply only through Apply; Reset changes the draft and Cancel commits nothing. No unimplemented preferences are exposed.

## Line-number preference

Settings **Show line numbers by default** writes the boolean
`config.defaultLineNumbers` in the version 1 `preferences.json`. The default
is on for new profiles and for existing records without the field. On macOS,
the editor uses `~/Library/Application Support/com.markwriter.app/preferences.json`
or `preferences.json` inside an explicitly isolated `MARKWRITER_PROFILE_DIR`.
Apply publishes the saved value to editor windows using the preference commit
event. **View → Line Numbers** applies a temporary override across tabs in the
current window. The override lasts until the window closes, including across
changes to the saved default.

The v2.32.3 editor opens with line numbers on and ignores this field in its
interface. Its normal version 1 preference merge preserves the field when an
unrelated setting is saved. Keep a copy of the managed profile when rehearsing
rollback. Settings exports created with the line-number preference include
the portable default. v2.32.3 rejects those exports as containing an unknown
setting.

On macOS the Quick Look extension reads the saved default for each Markdown
request while the editor is closed. Its sandbox grants read-only access to the
single versioned JSON file under Application Support. The Finder extension
uses the ordinary user profile. An isolated editor profile and a window's
temporary override apply to that editor session only. A missing, invalid,
unsupported or oversized preference record gives Finder the default of on.
Restoring an earlier version 1 file takes effect on the next provider request.

Finder returns a selectable PDF composed from inert HTML for Space and the
Preview pane. Both use source-numbered Markdown blocks, local row
numbers for highlighted snippets, and gaps for rendered diagrams and math.
Long lines wrap under their content. Unknown fences keep source numbers,
and failed visualizations retain readable source with dashed gutter labels.
Finder renders explicit math fences as native MathML within the editor’s math
budgets. Finder measures each equation against the available width on its
540-point PDF page, including the gutter and nested block insets. A wider
equation appears as wrapped source. The PDF adds diagram source in an appendix.
Its pages are at most 700 points tall. Output is limited to 128 pages,
16 MiB and a six-second conversion deadline. If conversion exceeds a bound,
the provider returns the readable offline HTML preview.
