# Changelog

## 2.41.1

- In macOS Finder, distinguish RPM headers, comments, section headings and simple macro references in [recognized spec files](docs/shell-preview-matrix.md#rpm-spec-files). Ambiguous files such as the two-line sample stay plain.
- Practice [moving an edited tab](docs/examples.md#move-a-draft-without-losing-undo) and [changing source and rendered fonts independently](docs/examples.md#change-theme-and-fonts-independently).

[Release notes](docs/releases/2.41.1.md) · [Installation and rollback](docs/install-2.41.md)

## 2.40.2

- Highlight explicit `sed` substitutions and `rpmspec` metadata, sections and macro references in Markdown. Automatic detection and standalone file handling are unchanged.
- Add a [table exercise](docs/examples.md#undo-one-table-cell-edit) with a one-cell Undo and Redo check for the existing fidelity sample.

[Release notes](docs/releases/2.40.2.md) · [Installation and rollback](docs/install-2.40.md)

## 2.39.1

- Add [offline editing exercises](docs/examples.md#everyday-editing) for wrapped selections, Find and Replace, and independent drafts in two tabs.
- Map 30 tasks to Help topics, tests and coverage gaps. The downloadable samples are unchanged.

[Release notes](docs/releases/2.39.1.md) · [Installation and rollback](docs/install-2.39.md)

## 2.36.16

- Restore update checks as the release history grows. Report incomplete checks and provide a retry.
- Add the Debian 13 GNOME Files viewer and optional Linux preview setup with offline instructions and diagnostics.
- Highlight Objective-C and Objective-C++ in Finder, retain source for oversized diagrams and correct the final line number of an unclosed fence in basic previews.
- Prevent letters from overlapping in very long lines of source code in Finder, including when syntax coloring is unavailable.
- Align equation columns and heading line numbers in Finder PDFs. Keep Select All in standalone Preview scoped to the document.
- Match a selected link label in Split view to its exact source text, excluding the Markdown brackets.
- Align line numbers with indented code in WYSIWYG and failed diagram source in Preview.
- Add a sample index and platform instructions for choosing a Markdown editor.

[Release notes](docs/releases/2.36.16.md) · [Installation and rollback](docs/install-2.36.md)

## 2.35.10

- Add a Dolphin Markdown thumbnail package built against Debian 13 amd64 libraries.
- Highlight standalone C, Rust, Swift, Bash, XML plist and bounded minified CSS in Finder. Preserve exact source text when copying from Quick Look and show decoded values for supported binary plists.
- Size Finder table columns to their contents, keep page breaks clear of text, and wrap supported long sums in mathematical notation.

[Release notes](docs/releases/2.35.10.md) · [Installation and rollback](docs/install-2.35.md)

## 2.34.0

- Finder Quick Look reads the saved Markdown line-number preference while MarkWriter is closed. Highlighted code numbers its own lines. Rendered diagrams and equations leave a gap in document numbering.
- MarkWriter registers as a Markdown editor for `.md`, `.markdown`, `.mdown` and `.mkd` on macOS.
- The Windows installer upgrades the existing machine-wide installation in place and restores a missing uninstaller during repair.

[Release notes](docs/releases/2.34.0.md) · [Installation and rollback](docs/install-2.34.0.md)

## 2.33.3

- Keep WYSIWYG editing active when the first character is typed into a newly formatted heading, list, or code block. [#295](https://github.com/rheiger/markWriter/issues/295)

- Save a line-number default for the profile with a temporary per-window View override. [#289](https://github.com/rheiger/markWriter/issues/289)
- Show source and snippet line numbers in standalone Preview. [#288](https://github.com/rheiger/markWriter/issues/288)

[Release notes](docs/releases/2.33.3.md) · [Installation, restoration and rollback](docs/install-2.33.3.md)

## 2.32.3

- Download the current release’s verified sample ZIP directly from native Help. [#267](https://github.com/rheiger/markWriter/issues/267)
- Share synthetic standalone examples across the sample archive and preview checks. [#286](https://github.com/rheiger/markWriter/issues/286)
- Show default-on line numbers in Source, raw Split, and WYSIWYG. [#287](https://github.com/rheiger/markWriter/issues/287)

[Release notes](docs/releases/2.32.3.md) · [Installation, restoration and rollback](docs/install-2.32.3.md)

## 2.31.9

- Carry forward the PI 2.31 sample archive, PDF study, and Developer ID runbook described below.
- Defer the Windows legacy installation check to first launch when setup cannot reach the ordinary user session. [#279](https://github.com/rheiger/markWriter/issues/279)
- Update the affected frontend runtime and development dependencies and the bundled notices.

[Release notes](docs/releases/2.31.9.md) · [Installation, restoration and rollback](docs/install-2.31.9.md)

## 2.31.6

- Download a reproducible ZIP of synthetic Markdown examples from the offline User Guide. The pack covers source fidelity, technical writing, and offline HTML export. [#267](https://github.com/rheiger/markWriter/issues/267)
- Record an Apple silicon offline PDF print experiment and a private Developer ID signing runbook. [#266](https://github.com/rheiger/markWriter/issues/266) · [#268](https://github.com/rheiger/markWriter/issues/268)
- Patch two transitive frontend development dependencies and retain the existing npm audit gate. [#271](https://github.com/rheiger/markWriter/issues/271)

[Release notes](docs/releases/2.31.6.md) · [Installation, restoration and rollback](docs/install-2.31.6.md)

## 2.30.2

- Add technical Markdown examples for C and C++ fences, with reproducible classification results, links to Help, and an isolated walkthrough. [#260](https://github.com/rheiger/markWriter/issues/260)
- Document a C/C++ detection experiment. The trial improved several cases but still misclassified a held-back ambiguous case, so the release retains the v2.29.3 classifier. [#261](https://github.com/rheiger/markWriter/issues/261)

[Release notes](docs/releases/2.30.2.md) · [Installation, restoration and rollback](docs/install-2.30.2.md)

## 2.29.3

- Give automatic language detection for unlabeled Markdown fences its own setting. Consider more fences in a mixed document while keeping work bounded and keeping uncertain code plain. [#252](https://github.com/rheiger/markWriter/issues/252)
- Add a mixed-fence classification fixture, runner and v2.28.3 measurements. [#251](https://github.com/rheiger/markWriter/issues/251)
- Record a bounded offline multipage PDF experiment on Apple silicon. Product PDF export remains deferred. [#253](https://github.com/rheiger/markWriter/issues/253)

[Release notes](docs/releases/2.29.3.md) · [Installation, restoration and rollback](docs/install-2.29.3.md)

## 2.28.3

- Include offline copies of the project MIT license and applicable third-party notices in the three main installers. [#239](https://github.com/rheiger/markWriter/issues/239)
- Index synthetic examples with expected results, Help references and isolated checks. [#244](https://github.com/rheiger/markWriter/issues/244)

[Release notes](docs/releases/2.28.3.md) · [Installation, restoration and rollback](docs/install-2.28.3.md)

## 2.27.3

- Keep up to ten byte-exact backup generations on modified explicit Saves. Backups are off by default. [#198](https://github.com/rheiger/markWriter/issues/198)

[Release notes](docs/releases/2.27.3.md) · [Installation, restoration and rollback](docs/install-2.27.3.md)

## 2.26.2

- Compare the current raw Markdown with the most recently saved or reloaded version. Choose side-by-side or unified layout and show the entire document or the changes with surrounding lines. [#224](https://github.com/rheiger/markWriter/issues/224)
- Add repeatable comparison examples based on the source-fidelity fixtures. [#227](https://github.com/rheiger/markWriter/issues/227)

[Release notes](docs/releases/2.26.2.md) · [Installation and rollback](docs/install-2.26.2.md)

## 2.25.4

- Preserve unaffected Markdown source during local WYSIWYG edits ([#201](https://github.com/rheiger/markWriter/issues/201)).
- Exercise exact source bytes across LF and CRLF fixtures, with and without a final newline ([#214](https://github.com/rheiger/markWriter/issues/214)).
- Add an unattended installed-package qualification for the editor and Finder in an offline macOS guest ([#215](https://github.com/rheiger/markWriter/issues/215)).
- Publish a native CI cache only after the desktop build completes and when the job has not been canceled ([#215](https://github.com/rheiger/markWriter/issues/215)).

[Release notes](docs/releases/2.25.4.md) · [Installation and rollback](docs/install-2.25.4.md)

## 2.24.3

- Qualify PlantUML component previews in Finder on the sealed Apple silicon DMG, including exact dependency checks in the direct Quick Look renderer ([2.24.1](https://github.com/rheiger/markWriter/issues/207)).
- Automate the installed macOS editor and native HTML export journey with exact Markdown and exported SVG assertions ([2.24.2](https://github.com/rheiger/markWriter/issues/209)).
- Add an offline macOS qualification lane for the editor, Finder resource limits, and provider timeout recovery ([2.24.3](https://github.com/rheiger/markWriter/issues/208)).

[Release notes](docs/releases/2.24.3.md) · [Installation and rollback](docs/install-2.24.3.md)

## 2.23.2

- Render flat PlantUML component diagrams with labeled directed dependencies in WYSIWYG, Preview and static HTML export (2.23.1).
- Render the same component subset in Finder Quick Look on Apple silicon (2.23.2). Unsupported diagrams retain readable source.

[Release notes](docs/releases/2.23.2.md) · [Installation and rollback](docs/install-2.23.2.md)

## 2.22.2

- Render supported PlantUML sequence and class diagrams offline in WYSIWYG, Preview and static HTML export (2.22.1).
- Preview the same subset in Finder Quick Look with the editor open or closed (2.22.2). Unsupported or over-budget diagrams remain readable as source.

[Release notes](docs/releases/2.22.2.md) · [Installation and rollback](docs/install-2.22.2.md)

## 2.21.1

- Render the supported DBML subset offline in Finder Quick Look, with source fallback and shared diagram limits.
- Preserve DOT edge paths with negative coordinates and diagram correspondence across WebView selection events.

[Release notes](docs/releases/2.21.1.md) · [Installation and rollback](docs/install-2.21.1.md)

## 2.20.2

- Choose Source, Split, read-only Preview or WYSIWYG from the View menu. Switch views on the active tab while keeping its Markdown, unsaved edits and editor histories. The offline User Guide explains each view. [#171](https://github.com/rheiger/markWriter/issues/171)
- On Windows and Linux, use the Window menu to minimize, maximize or restore, and enter or exit full screen. F11 toggles full screen. On macOS, use the system Window menu. [#171](https://github.com/rheiger/markWriter/issues/171)
- Pass the activation request through when Ubuntu Files opens Markdown into an existing MarkWriter instance under GNOME Wayland. [#177](https://github.com/rheiger/markWriter/issues/177)

[Release notes](docs/releases/2.20.2.md) · [Installation and rollback](docs/install-2.20.2.md)

## 2.19.3

- Open local Markdown files in the existing MarkWriter profile from Ubuntu GNOME Files. [#169](https://github.com/rheiger/markWriter/issues/169)
- Qualify large standalone PowerShell and structured Finder previews with repeatable fixtures. [#164](https://github.com/rheiger/markWriter/issues/164) · [#170](https://github.com/rheiger/markWriter/issues/170)

[Release notes](docs/releases/2.19.3.md) · [Installation and rollback](docs/install-2.19.3.md)

## 2.18.5

- Import UTF-8 SQL DDL files up to 128 KiB for supported schemas. [#153](https://github.com/rheiger/markWriter/issues/153)
- Add bounded standalone rendering for additional source and configuration formats. [#152](https://github.com/rheiger/markWriter/issues/152)
- Add narrow PowerShell and batch Quick Look declarations, preserve existing configuration-file associations, and check source-file editor defaults on macOS. [#154](https://github.com/rheiger/markWriter/issues/154)

[Release notes](docs/releases/2.18.5.md) · [Installation and rollback](docs/install-2.18.5.md)

## 2.17.5

- Open, switch between and close independent native editor windows. [#143](https://github.com/rheiger/markWriter/issues/143) · [#146](https://github.com/rheiger/markWriter/issues/146)
- Move tabs between windows with document ownership, unsaved edits, view and Undo/Redo preserved. [#145](https://github.com/rheiger/markWriter/issues/145)
- Choose the default editor view for new documents. [#144](https://github.com/rheiger/markWriter/issues/144)

[Release notes](docs/releases/2.17.5.md) · [Installation and rollback](docs/install-2.17.5.md)

## 2.16.3

- Add Close Tab and Close Other Tabs to the tab context menu. [#137](https://github.com/rheiger/markWriter/issues/137)
- Choose default folders for document dialogs and HTML export in Settings. [#136](https://github.com/rheiger/markWriter/issues/136)
- Qualify the final ad-hoc sealed macOS app and Quick Look DMG in hosted packaging. [#138](https://github.com/rheiger/markWriter/issues/138)

[Release notes](docs/releases/2.16.3.md) · [Installation and rollback](docs/install-2.16.3.md)

## 2.14.3

- Remember a skipped update or defer its notice for 24 hours. Manual update checks and installer downloads stay available. [#111](https://github.com/rheiger/markWriter/issues/111)
- Add signed-artifact verification tests and a macOS replacement and rollback qualification tool. [#59](https://github.com/rheiger/markWriter/issues/59) · [#78](https://github.com/rheiger/markWriter/issues/78)

[Release notes](docs/releases/2.14.3.md) · [Installation and rollback](docs/install-2.14.3.md)

## 2.13.3

- Check for stable releases in the background and open the matching installer download in your browser. [#110](https://github.com/rheiger/markWriter/issues/110)
- Extend installed Explorer and Finder preview qualification. [#116](https://github.com/rheiger/markWriter/issues/116) · [#115](https://github.com/rheiger/markWriter/issues/115)

[Release notes](docs/releases/2.13.3.md) · [Installation and rollback](docs/install-2.13.3.md)

## 2.12.2

- Highlight large explicit TOML fences in both live editors. [#104](https://github.com/rheiger/markWriter/issues/104)
- Give actionable recovery instructions when SQL import rejects input containing NUL characters. [#105](https://github.com/rheiger/markWriter/issues/105)

[Release notes](docs/releases/2.12.2.md) · [Installation and rollback](docs/install-2.12.2.md)

## [2.11.2](https://github.com/rheiger/markWriter/releases/tag/v2.11.2)

- Import and export portable JSON profiles in Settings. [#99](https://github.com/rheiger/markWriter/issues/99)
- Highlight explicit Java, Perl, AWK and CMake fences offline. [#98](https://github.com/rheiger/markWriter/issues/98)
- Preview TSX and MJS source in Finder and highlight larger TOML fences in Preview and HTML export. [#90](https://github.com/rheiger/markWriter/issues/90) · [#94](https://github.com/rheiger/markWriter/issues/94)

[Release notes](docs/releases/2.11.2.md) · [Installation and rollback](docs/install-2.11.2.md)

## [2.8.2](https://github.com/rheiger/markWriter/releases/tag/v2.8.2) — 2026-11-22

- Detect external changes in open local Markdown files. Reload explicitly or save a separate copy. Save checks the original file before replacing it. [#82](https://github.com/rheiger/markWriter/issues/82)
- Document the Windows x64 machine-wide upgrade and manual rollback to 2.7.5. [#84](https://github.com/rheiger/markWriter/issues/84)

## [2.7.5] - 2026-11-17

- Fix intermittent named-pipe error 233 when reopening Markdown files from Windows Explorer in a running MarkWriter window.

## [2.7.4] - 2026-11-10

- Install Windows x64 MarkWriter under Program Files. Open Markdown files from Explorer in a new or running editor.
- Install and remove the native Explorer Markdown preview with MarkWriter. Retire recognized old per-user MarkWriter registrations and default-location binaries.
- Start new files at the top. Restore the last view when a file is reopened or a workspace is restored.

## [2.7.3](https://github.com/rheiger/markWriter/releases/tag/v2.7.3) — 2026-11-09

- Keep representative long explicit SQL fences highlighted while preserving source and Undo.
- Add Finder preview registrations for C headers, C++ source, JavaScript and CSS, plus literal YAML highlighting.
- Give actionable feedback for rejected SQL DDL import inputs.
- Add dry-run-first, reversible removal and registration repair for a selected macOS app copy.

[Installation and rollback](docs/install-2.7.3.md) · [Architecture](docs/architecture.md) · [Shell preview matrix](docs/shell-preview-matrix.md)

## [2.7.2](https://github.com/rheiger/markWriter/releases/tag/v2.7.2) — 2026-11-09

- Highlight explicitly labeled TOML fences offline in Markdown, WYSIWYG, Preview and HTML export. On Apple silicon macOS, Finder Quick Look supports TOML fences and standalone `.toml` source. [#68](https://github.com/rheiger/markWriter/issues/68)

- Preview offline PostgreSQL and SQLite DDL import through Insert. Review warnings and editable DBML before appending a diagram. [#42](https://github.com/rheiger/markWriter/issues/42) · [Supported syntax and examples](docs/sql-import-preview.md)

[Installation and rollback](docs/install-2.7.2.md)

## [2.7.1](https://github.com/rheiger/markWriter/releases/tag/v2.7.1) — 2026-11-08

- Keep Finder syntax highlighting on larger source files and longer JSON Lines previews. Finder uses a separate budget for explicitly labeled languages. [#49](https://github.com/rheiger/markWriter/issues/49)
- Register `.jsonl` for Finder Quick Look alongside `.ndjson`. [#49](https://github.com/rheiger/markWriter/issues/49)

## [2.7.0](https://github.com/rheiger/markWriter/releases/tag/v2.7.0) — 2026-11-08

- Render fenced DBML as offline entity-relationship diagrams in Preview, WYSIWYG and self-contained HTML export. The supported subset covers schema-qualified tables, keys, nullability, composite references and cardinality. Preserve the original fence and restore the exact document on Undo. [#33](https://github.com/rheiger/markWriter/issues/33) · [Supported syntax](docs/dbml-2.7.md)
- Render tables, emphasis, inline code and inert link labels in Finder Quick Look. Render the reported Mermaid flowchart and state diagram within the existing offline safety limits. [#48](https://github.com/rheiger/markWriter/issues/48)
- Highlight longer supported fences and standalone Bash, Python, Makefile and SQL in Finder. Highlight escaped XML source when the file falls outside the formatting subset. [#49](https://github.com/rheiger/markWriter/issues/49)
- Carry forward Markdown preview add-ons for Windows Explorer and GNOME Files and Markdown thumbnails for Dolphin on the tested Ubuntu baseline. [#63](https://github.com/rheiger/markWriter/issues/63) · [#64](https://github.com/rheiger/markWriter/issues/64)
- SQL DDL import, native PDF export and app-controlled update installation remain open. [#42](https://github.com/rheiger/markWriter/issues/42) · [#41](https://github.com/rheiger/markWriter/issues/41) · [#59](https://github.com/rheiger/markWriter/issues/59)

[PR #66](https://github.com/rheiger/markWriter/pull/66) · [Installation and rollback](docs/install-2.7.0.md)

## [2.6.3 preliminary](https://github.com/rheiger/markWriter/releases/tag/v2.6.3) — 2026-11-07

- Add optional Markdown previews in Windows File Explorer and GNOME Files with Sushi, and a Markdown thumbnail provider for KDE Dolphin. Retain Finder Quick Look on Apple silicon. [#48](https://github.com/rheiger/markWriter/issues/48) · [#63](https://github.com/rheiger/markWriter/issues/63) · [#64](https://github.com/rheiger/markWriter/issues/64)

## [2.6.2 preliminary](https://github.com/rheiger/markWriter/releases/tag/v2.6.2) — 2026-11-07

- Add Finder Quick Look for Markdown with fenced code colors and supported Mermaid and DOT, plus display formatting and highlighting for supported JSON, NDJSON, YAML and XML. Finder showed file information for `.jsonl` on the tested Mac. [#48](https://github.com/rheiger/markWriter/issues/48) · [#49](https://github.com/rheiger/markWriter/issues/49)
- Bring the 2.6 native integration to public packages. Move macOS menus to the screen menu bar, add bounded regular expressions with colored captures and replacement references, route macOS Markdown file opens, and add manual update discovery. [#55](https://github.com/rheiger/markWriter/issues/55) · [#56](https://github.com/rheiger/markWriter/issues/56) · [#48](https://github.com/rheiger/markWriter/issues/48) · [#59](https://github.com/rheiger/markWriter/issues/59)

## [2.5.1](https://github.com/rheiger/markWriter/releases/tag/v2.5.1) — 2026-11-07

- Fix highlighting for longer explicitly labeled Python and JSON fences and consolidate the README. [#44](https://github.com/rheiger/markWriter/issues/44) · [PR #53](https://github.com/rheiger/markWriter/pull/53)

## [2.5.0-alpha1](https://github.com/rheiger/markWriter/releases/tag/v2.5.0-alpha1) — 2026-11-06

- Preserve meaningful inline-code spaces, tabs, whitespace-only spans and backticks through rendered parsing/serialization, ordinary editing, clipboard parsing and HTML export. View-only canonical Markdown remains byte-identical; real rendered edits may normalize surrounding Markdown syntax. [#46](https://github.com/rheiger/markWriter/issues/46)
- Add explicit `math` fences with bounded offline KaTeX rendering, literal WYSIWYG source editing, document Undo/Redo, source folds/correspondence, recovery and static HTML export with embedded fonts and licenses. Inline dollars, numbering/references and arbitrary TeX packages remain deferred. [#50](https://github.com/rheiger/markWriter/issues/50)
- Add bundled searchable Help with editing conventions, actual shortcuts, recovery/font guidance and keyboard-accessible Light/Dark navigation. [#47](https://github.com/rheiger/markWriter/issues/47)
- Extend native and ordinary installed-package acceptance with technical-writing fixtures and strict worker/font/export checks. Released after exact merged/tag qualification; all 12 anonymous public assets match accepted bytes/IDs. See docs/technical-writing-2.5-release-acceptance.md.

## [2.1.0-alpha3](https://github.com/rheiger/markWriter/releases/tag/v2.1.0-alpha3) — 2026-11-06

- Restore CSS, Swift and Makefile highlighting, add Objective-C `m`, and prevent automatic replacements in fenced/inline code and blockquotes while retaining intentional Unicode and composition. Corrected candidate acceptance: docs/alpha3-feedback-acceptance.md; broader detection/languages deferred to #44, existing inline-code whitespace serialization defect tracked in #46.
- Add shared offline ordinary-code highlighting across source, WYSIWYG, Preview and self-contained HTML export, with the full requested language set, conservative unlabeled detection and a saved View/toolbar toggle. [#40](https://github.com/rheiger/markWriter/issues/40)
- Add an illustrated paper-and-brass-nib icon and expanded About with product/open-source credits, preserving the exact Richie attribution. [#39](https://github.com/rheiger/markWriter/issues/39)
- Make toolbar controls follow theme tokens; add synchronized Auto/Light/Dark View choices and live system appearance updates. [#38](https://github.com/rheiger/markWriter/issues/38)
- Add a maintainable native icon master and packaged macOS/Windows/Linux assets; require a valid whole-bundle macOS ad-hoc seal. This does not establish trusted signing or notarization.
- Fix Preview correspondence through token spans, menu stacking/Escape and late completion dismissal, viewport-clamped table picker growth, source synchronization entering rendered Undo history, stale async Cut/Paste ownership, and bounded Windows atomic preference replacement recovery with visible terminal errors. [#45](https://github.com/rheiger/markWriter/issues/45)
- Released source `b40d45bd586c0c127bb696748101ded4276fce52` via PR #43 after exact merged/tagged-source three-platform checks. All 12 public downloads match the same accepted draft IDs/bytes; historical releases/assets/tags/latest remain unchanged. Current evidence: docs/alpha3-release-acceptance.md and attached QUALIFICATION.json. #38/#39/#40/#45 closed; broader detection #44, whitespace serializer #46, Help/Quick View/math and PDF/DBML/SQL DDL import remain deferred.

## [2.1.0-alpha2](https://github.com/rheiger/markWriter/releases/tag/v2.1.0-alpha2) — 2026-11-06

- Add bounded offline DOT/Graphviz rendering to Preview and opaque WYSIWYG atoms, canonical fence preservation, folds/source search/block correspondence and sanitized static SVG export. [#32](https://github.com/rheiger/markWriter/issues/32)
- Add a production Tauri DMG/NSIS/DEB build/install/ordinary-dialog acceptance pipeline, isolated optional profile directory, complete bundled notices and exact-source platform/checksum manifests. Isolate the historical Python publisher; only the Tauri workflow may draft v2 prereleases. [#35](https://github.com/rheiger/markWriter/issues/35)
- Preserve the exact Richie About attribution and synchronize version metadata to2.1.0-alpha2. DBML/PlantUML/draw.io/logs and other deferred scope remain deferred.
- Released source 9bfd2c1 via PR #36 after exact-source three-platform quality/package acceptance and final-byte verification. All 12 public assets match verified bytes; old releases/tags/latest remain unchanged. Windows is unsigned; macOS is linker-ad-hoc/unsealed with failed strict bundle verification, qualified only for the recorded normal launch path under the unsigned experimental allowance. See docs/offline-dot-alpha2-acceptance.md.

## Unreleased preparation — 2026-11-06

- Add About credit: "This program was completely built using vibe coding under the direction of 'Richie'." Version remains `2.1.0-alpha1`; verified in the ordinary rebuilt macOS app with existing frontend/static/build checks passing.
- Record accepted alpha1 merge (PR #34 / `7e29c6f`) and plan alpha2: safe offline DOT #32 plus Tauri prerelease packaging #35; DBML #33 conditional stretch. The next-session prompt includes issue maintenance and qualified commit/push/merge/prerelease authority. No alpha2 feature, tag or release is claimed by preparation.

## Unreleased 2.1.0-alpha1 — 2026-11-06 editing/navigation

- Add document-owned Find/Replace in both editors with scoped matches, keyboard/menu UI and one-step Replace All.
- Add persisted view-only wrap cues and adaptive 5×5 table picker with pointer/keyboard/numeric sizing to 40×40.
- Add parser-owned UTF-16 text/block maps and content-aware bidirectional scroll/caret/selection correspondence, with native Preview text copy and explicit atom fallbacks.
- Fix multiline Code/safe fences/Body, source lists and active formatting state; explicit format caret placement, literal WYSIWYG typing/paste escaping, fresh-vs-restored navigation and Settings focus scrolling.
- Preserve canonical bytes, per-tab histories, captured I/O, recovery and independent fonts; remove inert CB and decorative percentage marker. Add Markdown conventions and complete historical editing disposition.
- See docs/editing-navigation-2.1.0-alpha1.md for exact source/CI/native evidence and limits. Actual offline DOT/DBML/PlantUML spikes were independently deferred at safety/runtime/packaging gates; see docs/notation-offline-spike-2026-11-06.md. #5/#29 remain backlog. No merge/tag/release.

### Historical metadata preparation

- Synchronize root/frontend, Cargo and Tauri version metadata to the exact requested `2.1.0-alpha1`; no new editing/navigation/notation feature is claimed by this bump.
- Add a next-session implementation plan/prompt and reconciled issue index. Core scope: Find/Replace #10, wrapping #21, adaptive picker #26, remaining editing #28, synchronized scroll/caret/selection #30.
- Create notation stretch issues #31 PlantUML, #32 Graphviz/DOT, #33 DBML; keep #29 developer logs and #5 draw.io on backlog.
- Reconcile GitHub implementation status while preserving original requirements. The last feature-qualified source remains `6c6eb56` / `2.0.0-alpha.2`; see the productivity acceptance report. No merge/tag/release.

## Unreleased 2.0.0-alpha.2 — 2026-11-06 productivity increment

- Add single-window document tabs with retained editor histories, safe captured-document saves, Save All, reorder/navigation and all-tab Close/Quit protection.
- Add validated persistent Settings and atomic local session/draft recovery with detached copies for disk conflicts.
- Add accessible WYSIWYG table row/column management, boundary rules, selection and undo.
- Fold Mermaid and long embedded-image source without replacing Markdown; preserve full copy/search and per-tab choices.
- Add a Mermaid ERD starter and self-contained ERD HTML export; preserve embedded images and clean table view changes.
- See docs/productivity-increment-2026-11-06.md for evidence, final qualification and deferred scope. No release/merge/tag.

## Unreleased — 2026-11-05 stabilization

- Move editor mode switching from floating document buttons into a toolbar switch and View-menu choices.
- Replace the static “66” font-size placeholder with a display text-size selector synchronized with zoom controls.
- Show the application version in an accessible About dialog with Close/Escape and focus restoration.

- Preserve original Markdown on unedited mode switches; retain Mermaid, table formatting, task states and images in covered WYSIWYG workflows.
- Isolate editor undo histories by document and cancel stale diagram renders.
- Use shared Markdown parsing and inline Mermaid SVG for HTML export.
- Preserve newer edits during save completion; protect unsaved content and replace files after complete temporary writes.
- Restore real-editor and production-command regression coverage; version dependency lockfiles.
- See docs/stabilization-2026-11-05.md for acceptance boundaries. Still alpha; no release qualification.

## Historical MarkWrite entries

These entries document earlier project changes.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- WYSIWYG Mermaid support via custom Tiptap Node/NodeView (reuses `MermaidRenderer`)
- Underline support (extended Markdown): `++text++` in Markdown, `<u>text</u>` in preview
- WYSIWYG editor based on Tiptap
- Ratio-based scroll sync between Markdown and Preview
- Draggable splitter with clamped bounds; 50/50 initial layout
 - Table picker UX: 12×12 grid with area highlight; outside-click/Escape to close

### Changed
- Markdown editor wraps long lines (no horizontal scroll)
- Toolbar wired to WYSIWYG for bold/italic/headings/lists/HR/blockquote/code block
 - Mode switching stabilized: WYSIWYG ⇄ Markdown sync with caret preservation; CodeMirror kept alive across switches; sync occurs on tab switch only

### Fixed
- Dev crashes from invalid forwardRef generics and regex literal parsing
 - Caret jump on edits/switches (stabilized)

### Known Issues
- Mermaid Preview regression: after second switch back to Markdown, diagrams disappear in raw/preview despite no edits (see Issue #28)
- Duplicate Tiptap extension warnings (link/underline) can still surface in some sessions
- WYSIWYG tables: round-trip to Markdown (GFM) requires verification and polish
- Scroll-sync highlight in Preview not yet implemented

## [2.0.0-alpha.1 WYSIWYG stabilization](https://github.com/rheiger/markWriter/releases/tag/v2.0.0-alpha.1-wysiwyg-stabilized) — published 2025-08-29

### Added
- Complete React + TypeScript frontend rewrite
- CodeMirror 6 integration for Markdown editing
- Zustand state management with Tauri integration
- Comprehensive toolbar with file operations and formatting tools
- Tab system for Markdown and WYSIWYG modes
- Theme system (Light/Dark/System) with CSS variables
- Mermaid diagram support in Markdown preview

### Changed
- Migrated from Python+Qt to Rust+Tauri+React architecture
- Replaced Toast UI Editor with CodeMirror 6
- Updated build system to use Vite and modern tooling
- Implemented native desktop app with web UI flexibility

### Fixed
- Resolved blank window issue with proper component initialization
- Fixed variable scope issues in EditorView component
- Corrected editor reference management in useEffect cleanup
- Added timeout delay for proper DOM initialization

### Known Issues
- **CRITICAL**: File operations (Open, Save, Save As) completely broken due to CSP and dialog permissions
- **CRITICAL**: WYSIWYG mode shows blank content and cannot accept text input
- **HIGH**: Content synchronization broken between Markdown and WYSIWYG modes
- **MEDIUM**: Persistent console errors related to Tauri security configuration

### Technical Notes
- UI now fully visible and functional
- Core editing functionality working in Markdown mode
- Sample content with Mermaid diagrams loads correctly
- Application architecture solid but security configuration needs fixing

## [0.2.4](https://github.com/rheiger/markWriter/releases/tag/v0.2.4) — published 2025-08-20

### Fixed
- Fixed PyInstaller spec files by adding required imports for macOS builds
- Resolved CI failure on macOS due to missing `APP` class import
- Added proper imports for `Analysis`, `PYZ`, `EXE`, and `APP` classes in PyInstaller specs

### Changed
- Updated all documentation files to reflect current offline functionality
- Synchronized version numbers across all documentation files
- Cleaned up outdated references to CDN dependencies

### Removed
- Removed unused Windows installer/uninstaller batch files
- Removed unused test files and legacy editor files
- Cleaned up DebugFeedback directory

## [0.2.3] - 2024-12-19

### Added
- Full offline functionality with locally bundled assets
- Windows support with NSIS installer
- CI/CD pipeline for automated builds and releases
- Cross-platform PyInstaller configurations

### Changed
- Migrated from CDN dependencies to local asset bundling
- Updated build process to include all required assets
- Enhanced documentation and developer guides

## [0.2.1](https://github.com/rheiger/markWriter/releases/tag/v0.2.1) — published 2025-08-19

### Added
- Windows support
- NSIS installer for Windows distribution

## [0.1.3] - 2024-12-19

### Added
- Offline functionality implementation
- Local asset bundling for Toast UI Editor and Mermaid.js

## [0.1.2](https://github.com/rheiger/markWriter/releases/tag/v0.1.2) — published 2025-08-12

### Changed
- Initial offline functionality planning

## [0.1.1](https://github.com/rheiger/markWriter/releases/tag/v0.1.1) — 2025-08-12

- The release points to the [changes since 0.1.0](https://github.com/rheiger/markWriter/compare/v0.1.0...v0.1.1).

## [0.1.0](https://github.com/rheiger/markWriter/releases/tag/v0.1.0) — 2025-08-12

- Fix macOS Open With, align version metadata, improve CI and add the developer handbook.

## [0.0.2](https://github.com/rheiger/markWriter/releases/tag/v0.0.2) — 2025-08-09

- Add zoom controls, a full-width editor, file toolbar controls and About credits.

## [0.0.1](https://github.com/rheiger/markWriter/releases/tag/v0.0.1) — 2025-08-09

- Ship the first public macOS app with Markdown editing, Open, Save and HTML export.

## [0.0.8] - 2024-12-19

### Added
- Basic Markdown editor functionality
- WYSIWYG editing with Toast UI Editor
- File open/save capabilities
- HTML export functionality

---

## Version History Notes

- **v0.2.4**: Focus on CI fixes and documentation cleanup
- **v0.2.3**: Major milestone with full offline functionality and Windows support
- **v0.2.1**: Windows platform support addition
- **v0.1.3**: Offline functionality implementation
- **v0.0.8**: Initial stable release with core features

For detailed information about each release, see the [GitHub releases page](https://github.com/rheiger/markWriter/releases).
