type HelpBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'example'; label: string; code: string }
  | { kind: 'shortcuts'; rows: { action: string; mac: string; other: string }[] }

export interface HelpTopic { id: string; title: string; blocks: HelpBlock[] }

// Bundled plain text: it is searchable without fetching content or rendering HTML.
export const helpTopics: HelpTopic[] = [
  {
    id: 'start', title: 'Getting started', blocks: [
      { kind: 'paragraph', text: 'Create a document with File → New, or use File → Open to open a Markdown file. Each document has its own tab; the dot beside its title marks unsaved changes.' },
      { kind: 'paragraph', text: 'Choose View → Source to edit Markdown in the full pane, Split to show Markdown alongside its live Preview, Preview to read the rendered document in a full pane, or WYSIWYG to edit rendered text. Each tab keeps its view while it stays in the window.' },
      { kind: 'paragraph', text: 'Switching views preserves Markdown. WYSIWYG preserves untouched source and can change the syntax of edited blocks. If an edit requires a broader Markdown rewrite, review it before saving. Use the Markdown view to control exact notation.' },
      { kind: 'paragraph', text: 'Use File → Save or Save As to write a Markdown file. File → Export as HTML creates a separate HTML document with rendered diagrams and styling. Linked images and links can still depend on their external locations.' },
      { kind: 'paragraph', text: 'Choose Help → Download Sample Files… for the sample documents and standalone examples for this version. MarkWriter proposes the MarkWriter Samples subfolder in your Downloads folder. Choose a different folder if needed. The download requires an internet connection. Extract the ZIP to a writable folder, open README.md for the walkthroughs, and use File → Open to try a copy offline. Open the Markdown samples in MarkWriter. In Finder, keep the standalone examples under their original names and use the README to check Space and the Preview pane separately.' },
    ],
  },
  {
    id: 'default-editor', title: 'Choose a default editor', blocks: [
      { kind: 'paragraph', text: 'To try MarkWriter once, right-click a .md or .markdown file and choose Open With → MarkWriter. Keep your current default unless you want MarkWriter to open files when you double-click them.' },
      { kind: 'paragraph', text: 'On macOS, select a Markdown file in Finder and choose File → Get Info. Under Open with, select MarkWriter, click Change All… and confirm. Finder also supports .mdown and .mkd. The Quick Look button names the editor. The preview provider is a separate choice.' },
      { kind: 'paragraph', text: 'On Windows, in Settings → Apps → Default apps, search for .md, select MarkWriter and confirm. Repeat for .markdown. Explorer registration covers these two extensions only.' },
      { kind: 'paragraph', text: 'On Ubuntu, right-click a Markdown file in Files, choose Open With…, select MarkWriter and turn on Always use for this file type. Files groups .md, .markdown and .mkd as text/markdown.' },
      { kind: 'paragraph', text: 'Double-click a different file of each type to check your choice. To switch back, repeat the same steps with your previous editor. If MarkWriter is missing, launch the installed app once and reopen the chooser.' },
    ],
  },
  {
    id: 'markdown', title: 'Markdown conventions', blocks: [
      { kind: 'paragraph', text: 'Use a blank line to separate paragraphs. Headings begin with #, lists with - or a number, and blockquotes with >. Use **bold**, *italic*, backticks for inline code, and [label](address) for a link.' },
      { kind: 'example', label: 'A small document', code: '# Project notes\n\n- [ ] Review the draft\n- [x] Save a copy\n\n> A useful quotation\n\n[Project site](https://example.com)' },
      { kind: 'paragraph', text: 'The toolbar also offers formatting, tables and lists in both editors. In Split, the source and Preview can synchronize scrolling and selections when enabled in Settings. Exact text matches and dashed block-level fallbacks have different precision.' },
      { kind: 'paragraph', text: 'To practice in Source, open a copy of source-fidelity.md. After the period in Last line., choose Insert Table and select two columns and two rows. Type X between the spaces of the first cell in the bottom row. Undo should remove just the X. Redo, save and reopen the copy to check the table.' },
      { kind: 'paragraph', text: 'In Split with synchronization enabled, selecting a Preview link label maps the selection to Markdown. You can select and copy text in the read-only Preview. Links open from exported HTML.' },
    ],
  },
  {
    id: 'code', title: 'Code and diagrams', blocks: [
      { kind: 'paragraph', text: 'Start a code block with three backticks and an optional language name, then close it with three backticks. A recognized name, such as python, javascript, rust or css, requests syntax highlighting.' },
      { kind: 'example', label: 'Code fence', code: '```python\nprint("Hello, MarkWriter")\n```' },
      { kind: 'paragraph', text: 'Label a fence sed for whole-line comments and simple substitutions such as s/example/replacement/g. Use one command per line. An address or range can precede s. Escape a delimiter with a backslash. Bracket expressions in patterns and addresses stay plain.' },
      { kind: 'paragraph', text: 'Use rpmspec for RPM examples. MarkWriter highlights Name, Version and Release headers, comments, %description and %build headings and simple references such as %{name}. Build commands stay plain. The spec label stays plain too. Neither grammar is guessed. MarkWriter runs no commands and expands no macros.' },
      { kind: 'paragraph', text: 'In macOS Finder, press Space on a .spec file or show the Preview pane. MarkWriter looks for Name, Version and Release followed by %description or %build in the first 4 KiB. The short example.spec sample stays plain because it lacks a release and a section.' },
      { kind: 'paragraph', text: 'View → Syntax highlighting controls all code highlighting. Settings → Detect language in unlabeled code fences is on by default. Turn it off to leave unlabeled fences plain while keeping highlighting for known labels. Detection can guess incorrectly. For a specific language, use its explicit label. Use text to keep a fence plain.' },
      { kind: 'paragraph', text: 'Source, WYSIWYG, Preview and HTML export try up to eight unlabeled fences per pass, with up to 2 KiB of UTF-8 per fence and 8 KiB total. Uncertain or over-budget guesses stay plain. Explicit Python and JSON blocks support up to 16 Ki UTF-16 code units each and share a 32 Ki code-unit document budget. Ordinary explicit languages support up to 4 Ki code units per fence and 16 Ki per pass. Individual lines are limited to 2 Ki code units. The original Markdown is preserved.' },
      { kind: 'paragraph', text: 'Use a mermaid fence for Mermaid diagrams, or a dot or graphviz fence for Graphviz DOT. Insert → Mermaid ERD and Insert → DOT provide starting examples. Diagram rendering is bundled for offline use.' },
      { kind: 'example', label: 'Mermaid fence', code: '```mermaid\nflowchart LR\n    Draft --> Review\n```' },
      { kind: 'example', label: 'DOT fence', code: '```dot\ndigraph { Draft -> Review }\n```' },
      { kind: 'paragraph', text: 'A dbml fence draws an offline database schema. Edit the schema in Markdown. The supported subset includes tables, column keys, nullability and short-form relationships. Unsupported syntax shows an error with a line number. Finder Quick Look can display this subset offline when MarkWriter is the selected provider; invalid, unsupported or over-limit diagrams remain source within Finder’s document limit. Finder shares its smaller diagram budget with Mermaid and DOT. For a Markdown file over 1 MiB, Finder shows only the first 64 KiB of source; later diagrams are not shown.' },
      { kind: 'example', label: 'DBML fence', code: '```dbml\nTable customers {\n  id int [pk]\n}\nTable orders {\n  customer_id int [not null, ref: > customers.id]\n}\n```' },
      { kind: 'paragraph', text: 'Use a plantuml fence for one offline sequence, class or component diagram. Enclose its lines in @startuml and @enduml. For a sequence, declare the actors or participants and add at least one labeled -> or --> message between two different participants. For a class diagram, put any public (+) or private (-) typed fields in braces and use labeled -- associations between different classes. Each end can have a quoted multiplicity such as "1" or "*". For a component diagram, declare each node with component Name and connect two declared nodes with a labeled --> dependency. Self-links and class multiplicity ranges such as "0..*" leave the whole fence as readable source.' },
      { kind: 'example', label: 'PlantUML sequence', code: '```plantuml\n@startuml\nactor Alice\nparticipant Bob\nAlice -> Bob: Request\nBob --> Alice: Response\n@enduml\n```' },
      { kind: 'example', label: 'PlantUML component', code: '```plantuml\n@startuml\ncomponent Client\ncomponent Gateway\nClient --> Gateway: Calls\n@enduml\n```' },
      { kind: 'paragraph', text: 'Edit the fence in Markdown. Unsupported syntax, includes, themes and over-budget diagrams display their source. Each fence can use up to 8 KiB of UTF-8 source. The editor and export allow up to four PlantUML blocks totaling 16 KiB per document. Finder shares its diagram budget across supported diagram languages.' },
      { kind: 'paragraph', text: 'Edit diagram source in the Markdown view. If a diagram cannot be rendered, check its source and syntax. Diagram support does not imply support for other notation formats.' },
    ],
  },
  {
    id: 'math', title: 'Mathematics', blocks: [
      { kind: 'paragraph', text: 'Use Insert → Math block for a starter, or an explicit math fence for a mathematical block. Put the expression on lines between the opening and closing fences, and edit its source in the Markdown view or with Edit math source in WYSIWYG. Typing changes the document immediately; use Save to write it to disk. Done closes the source field.' },
      { kind: 'example', label: 'Math fence', code: '```math\n\\frac{a}{b} = c\n```' },
      { kind: 'paragraph', text: 'Math blocks use supported TeX-style expressions and render offline. This is a bounded subset, not arbitrary TeX. Inline dollar delimiters, equation numbering and cross-references are not supported.' },
      { kind: 'paragraph', text: 'If an expression is invalid or unsupported, its source remains available for correction and HTML export includes a readable source fallback. Rendering is limited to 16 KiB per block and 64 blocks / 256 KiB source per document. To copy exact TeX, use Edit math source or the Markdown view.' },
    ],
  },
  {
    id: 'find', title: 'Find and navigate', blocks: [
      { kind: 'paragraph', text: 'Choose Edit → Find or Replace. Search is literal by default, with optional case-sensitive and whole-word matching. Regex enables JavaScript Unicode patterns, patterned capture-group colors and numbered or named replacement references such as $1 and $<name>. Regex runs in an isolated worker with a 500 ms deadline; input, result and replacement limits are shown on errors. Enter moves to the next match; Shift+Enter moves to the previous match. Navigation wraps at the end.' },
      { kind: 'paragraph', text: 'Markdown search covers the source, including folded content, and supports multiline queries. WYSIWYG search covers editable rendered text within each text block; diagram and image internals are excluded. Use Search source in the find panel to search the Markdown instead.' },
      { kind: 'paragraph', text: 'In Source and Split, diagram and embedded-image source can be folded. Settings controls whether these blocks start collapsed and whether Preview synchronization is enabled.' },
    ],
  },
  {
    id: 'files', title: 'Files and recovery', blocks: [
      { kind: 'paragraph', text: 'Save writes your document to its chosen file. A new document needs a path; use Save As to choose one. Close Tab and Quit ask what to do with unsaved changes.' },
      { kind: 'paragraph', text: 'Right-click a tab, or focus it and press Shift+F10 or the Context Menu key. Choose Close Tab or Close Other Tabs. Cancel stops the sequence and leaves the remaining tabs open.' },
      { kind: 'paragraph', text: 'On macOS, the Window menu uses the system Minimize, Zoom and full screen commands. On Windows and Linux, use Window → Minimize, Maximize / Restore or Enter Full Screen. Press F11 to enter or exit full screen on Windows and Linux.' },
      { kind: 'paragraph', text: 'Use Window → New Window to open a separate workspace. Show Windows lists them and switches focus. Right-click a tab and choose Move Tab to Window… to take its unsaved text, selection and Undo history to another window. Undo in the destination affects only the active tab. Closing a window or choosing Quit asks about unsaved changes.' },
      { kind: 'paragraph', text: 'View → Compare with Saved Markdown… captures the current tab and its most recently saved or reloaded text. Close and reopen to refresh. A new untitled document starts with an empty baseline. Recovery drafts without a known baseline report that the saved text is unavailable. Outside edits appear separately through the disk warning.' },
      { kind: 'paragraph', text: 'Use Side by side or Unified to compare individual source lines, including line endings. Changes with context shows two neighboring lines on each side. Choose Full document to see all unchanged lines. Settings controls the defaults for new comparisons. Each version can contain up to 1,200 lines and 262,144 UTF-16 code units.' },
      { kind: 'paragraph', text: 'A warning on a tab means the file changed or could not be checked. Reload from Disk replaces the tab with the current file and asks before discarding unsaved edits. Save a Copy writes your edits to a new file and keeps the tab open. Each save to the original checks the file against its last saved version.' },
      { kind: 'paragraph', text: 'Settings → Backup generations keeps up to ten previous on-disk versions when an explicit Save replaces different bytes. Off (0) is the default and keeps any generations already stored. A new file starts without a prior version. Save As can keep the previous contents of an existing destination when you confirm replacement.' },
      { kind: 'paragraph', text: 'Find generations under document-backups in the MarkWriter local data folder. On macOS use ~/Library/Application Support/com.markwriter.app. On Windows use %LOCALAPPDATA%\\com.markwriter.app. On Ubuntu use $XDG_DATA_HOME/com.markwriter.app, or ~/.local/share/com.markwriter.app by default. An isolated profile holds document-backups inside its own directory.' },
      { kind: 'paragraph', text: 'Find the history.json whose path matches your original. The entries run from newest to oldest. Copy the chosen generation outside the backup folder to a fresh path, compare its SHA-256 with the history entry and open the copy. Keep your current original and preserve unsaved edits with Save As to a fresh path. If the tab shows an external-change notice, its Save a Copy button preserves your edits and keeps the original tab open.' },
      { kind: 'paragraph', text: 'MarkWriter keeps local recovery copies of workspace drafts. Settings → Restore tabs on startup controls restoring clean tabs; unsaved drafts can be recovered after an interruption. Recovery copies are not a substitute for saving and backing up files.' },
      { kind: 'paragraph', text: 'If the original file has changed externally or is unavailable when a draft is restored, MarkWriter opens a separate recovery copy and reports the problem. Review the draft and use Save As to choose where to save it.' },
    ],
  },
  {
    id: 'settings', title: 'Appearance and settings', blocks: [
      { kind: 'paragraph', text: 'On macOS, menus appear in the screen menu bar; About, Settings and Check for Updates are in the application menu. On Windows and Linux, Check for Updates is in Help. Manual checks look for stable releases on GitHub.' },
      { kind: 'paragraph', text: 'MarkWriter checks for stable updates when it starts and every 24 hours while it runs. An update notice leaves focus in the editor. Turn off Check for updates automatically in Settings to stop background checks. You can still check from the menu.' },
      { kind: 'paragraph', text: 'Open the notice to see the update. Skip This Release hides automatic notices for that exact version. Remind Me Later checks again after 24 hours, or next time you open MarkWriter after the reminder is due. Closing the update dialog dismisses its notice for this session. A manual check still shows available releases.' },
      { kind: 'paragraph', text: 'Open installer download sends the link for your platform to your default browser. If release matching is unavailable, open the release page. Follow the release instructions to install the update.' },
      { kind: 'paragraph', text: 'Choose Auto, Light or Dark in the View menu or Settings. Auto follows the system appearance.' },
      { kind: 'paragraph', text: 'Settings → Show line numbers by default starts on. Apply changes the default for new windows and open windows that still follow it. View → Line Numbers overrides the default for the current window and all its tabs. The override survives Settings changes and ends when you close the window or quit MarkWriter.' },
      { kind: 'paragraph', text: 'Standalone Preview follows Markdown source line numbers. Highlighted snippets count from 1. Wrapped rows and rendered diagrams leave gaps in the gutter. In Split, only the source pane has line numbers.' },
      { kind: 'paragraph', text: 'Settings has independent source and rendered font families and text sizes. Source font changes Source and the raw pane of Split. Rendered font changes WYSIWYG, Preview and the rendered pane of Split. Choose Apply to keep the settings or Cancel to discard your changes. View → Zoom adjusts the active editor’s text size.' },
      { kind: 'paragraph', text: 'Settings also controls source tab width, wrapping, continuation markers, Preview synchronization and default folding. Changing a view or preference does not itself edit the document.' },
      { kind: 'paragraph', text: 'Set a default document folder for Open, Save As, Save a Copy and the first save of a new document. Set a separate folder for Export HTML. Each starts the native file picker in that folder when it is available. Clear either folder to use the system default.' },
      { kind: 'paragraph', text: 'Export Settings saves the current portable Settings draft to a new JSON file without replacing an existing file. Import Settings loads a profile up to 16 KiB for review. Omitted portable settings use defaults. Default folders stay on this device and an import keeps them as shown in the draft. Select Apply to commit the draft, or Cancel to keep your current settings. Your documents and recovery copies are stored separately.' },
    ],
  },
  {
    id: 'linux-preview', title: 'Linux file manager previews', blocks: [
      { kind: 'paragraph', text: 'On Linux, choose Help → Preview Setup… to see which distribution, app architecture, desktop session and file managers MarkWriter detects. It checks the local system and keeps the manual instructions available offline. Preview companions are optional and are installed separately from the editor.' },
      { kind: 'paragraph', text: 'When setup is available, the main window offers to review optional previews. Skip this version or choose Don’t ask again to dismiss future offers in this profile. Help → Preview Setup… remains available. Installing the bundled Files viewer works offline if the matching Sushi package is present. The Dolphin action downloads and verifies the matching DEB from GitHub. Review system-wide changes in the system package installer. If no installer opens, follow the manual steps below.' },
      { kind: 'paragraph', text: 'Debian 13 and Ubuntu 26.04 amd64 have separate packages for GNOME Files (Nautilus) and Dolphin. You can use Dolphin in a GNOME session. Download the matching companion and SHA256SUMS from the same official MarkWriter release. In the download folder run sha256sum --ignore-missing -c SHA256SUMS and look for OK next to the exact companion filename. Keep those files to install or remove the companion offline. Your package manager may need a repository connection for missing dependencies.' },
      { kind: 'paragraph', text: 'GNOME Files Space preview requires the exact amd64 gnome-sushi build shown in Preview Setup. Debian 13 uses 46.0-2 and Ubuntu 26.04 uses 50.0-0ubuntu0.1. For manual installation, extract the verified Sushi ZIP. In that folder run sh ./install.sh enable as your desktop user and sign out and back in. To remove the viewer, run sh ./install.sh disable from the original archive and sign out and back in. Keep existing, competing or modified viewers until you have identified which package owns them.' },
      { kind: 'paragraph', text: 'Dolphin thumbnails use the verified companion DEB. Open it with the system package installer and let it resolve dependencies. Reopen Dolphin, enable MarkWriter Markdown in its Previews settings and turn on previews for the folder. To disable it, uncheck MarkWriter Markdown. To uninstall, remove only markwriter-dolphin-preview using the system package manager.' },
      { kind: 'example', label: 'Save this example as markwriter-preview-test.md', code: '# MarkWriter Preview Test\n\nThis is **bold** text.\n\n- First item\n- Second item\n' },
      { kind: 'paragraph', text: 'In GNOME Files select the test file and press Space. Its heading should appear without the Markdown # marker. In Dolphin check the file for a Markdown thumbnail. If the result still looks wrong, check prerequisites and settings, restart the file manager, and try a new filename.' },
      { kind: 'paragraph', text: 'MarkWriter cannot see the result of a separate package prompt. Use Recheck setup, or select a package error in the open dialog to record it locally. If an optional setup attempt failed, Preview Setup keeps the failure step, reason and exit status locally. Follow the steps and choose Recheck setup. After the formatted preview passes your test, confirm that result in Preview Setup. You can copy the diagnostic, or select the read-only log and copy it manually with Ctrl+C if the clipboard button fails. Share it only if you choose.' },
    ],
  },
  {
    id: 'shortcuts', title: 'Keyboard shortcuts', blocks: [
      { kind: 'paragraph', text: 'The application shortcuts below use Command on macOS and Control on Windows and Linux. Some shortcuts are available while an editor has focus; operating-system shortcuts can vary.' },
      { kind: 'shortcuts', rows: [
        { action: 'New document', mac: '⌘ N', other: 'Ctrl+N' },
        { action: 'Open', mac: '⌘ O', other: 'Ctrl+O' },
        { action: 'Save', mac: '⌘ S', other: 'Ctrl+S' },
        { action: 'Close tab', mac: '⌘ W', other: 'Ctrl+W' },
        { action: 'Undo', mac: '⌘ Z', other: 'Ctrl+Z' },
        { action: 'Find', mac: '⌘ F', other: 'Ctrl+F' },
        { action: 'Replace', mac: '⌘ ⇧ H', other: 'Ctrl+H' },
        { action: 'Settings', mac: '⌘ ,', other: 'Ctrl+,' },
        { action: 'Zoom in / out / actual size', mac: '⌘ + / − / 0', other: 'Ctrl+ + / − / 0' },
        { action: 'Next / previous tab', mac: 'Ctrl+Tab / Ctrl+Shift+Tab', other: 'Ctrl+Tab / Ctrl+Shift+Tab' },
      ] },
      { kind: 'paragraph', text: 'In Find, Enter goes to the next result and Shift+Enter to the previous result. Escape closes Find or a dialog.' },
    ],
  },
]

function blockText(block: HelpBlock): string {
  switch (block.kind) {
    case 'paragraph': return block.text
    case 'example': return `${block.label} ${block.code}`
    case 'shortcuts': return block.rows.map(row => `${row.action} ${row.mac} ${row.other}`).join(' ')
  }
}

export function findHelpTopics(query: string): HelpTopic[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return helpTopics.filter(topic => {
    const content = `${topic.title} ${topic.blocks.map(blockText).join(' ')}`.toLowerCase()
    return terms.every(term => content.includes(term))
  })
}
