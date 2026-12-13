# MarkWriter PI 2.36 line-number acceptance

This covers [#283](https://github.com/rheiger/markWriter/issues/283) against the 2.36.12 package. Capture results against the exact candidate commit and installed artifacts.

| Slice | Earlier installed evidence | Automated check for S10 | Installed readback |
| --- | --- | --- | --- |
| New and existing profiles, Settings Apply and Cancel, restart, window-local View override | [#289 and PI 2.33](https://github.com/rheiger/markWriter/issues/296#tagged-package-and-public-release-evidence) | App, SettingsDialog and persistence suites. Swift tests for missing, legacy, valid and malformed Finder records. | Check editor profile and ordinary Finder profile separately. |
| Source and raw Split, physical blank lines, collapsed blocks, digit boundaries and copied CRLF | [#287 and its tagged receipts](https://github.com/rheiger/markWriter/issues/287#issuecomment-7484263307) | CodeMirror gutter entries before and after expanding the Mermaid fold. Same-document 9→10 and 99→100 through edit, Undo and Redo. Copy exact CRLF across the toggle. | Observe actual line alignment and wrapped blank gutter rows. |
| WYSIWYG, nested content, local snippet labels, later source numbers, selection and history | [#287 and its tagged receipts](https://github.com/rheiger/markWriter/issues/287#issuecomment-7484263307) | Test source correspondence through nested lists and diagram gaps on all four newline variants, selection stability, exact source and revision across edits and Undo/Redo. | Observe positions and colors in both appearances. Exercise edit, caret and Undo/Redo on the installed app. |
| Standalone Preview and Split distinction | [#288 and PI 2.33](https://github.com/rheiger/markWriter/issues/296#tagged-package-and-public-release-evidence) | Preview suite checks mock layout, wrapped and collapsed source breaks, selection, view and tab switches, and active export links. | Compare same file and viewport in standalone Preview and Split. Verify read-only selection and copy. |
| Finder Space and Finder Preview pane with MarkWriter closed | [#290 and v2.34.0 acceptance](https://github.com/rheiger/markWriter/issues/290#issuecomment-7545723409) | Rich renderer covers all four newline variants. Native fallback preserves displayed code, numbers authored blank code rows and omits the phantom row at EOF. Direct WebKit/PDF checks visible, right-aligned digits around both transitions and authored-only selection. | Capture both actual Finder surfaces using the exact installed provider and saved Settings default while offline. Confirm pixels and input hashes. |

The Swift fallback renders a basic Markdown document when the rich renderer is unavailable. The S10 regression covered an unclosed fence that reaches EOF. Its terminal newline remains in the code text and no longer creates a numbered row. The line range is 9–100 with and without a final LF or CRLF.

## Fixture and evidence preparation

Run from the S10 checkout.

```sh
node tools/fixtures/editor-gutters/stage-s10.mjs "$S10_EVIDENCE/fixtures"
(cd "$S10_EVIDENCE/fixtures" && shasum -a 256 -c SHA256SUMS)
```

The fixture directory must be new. Copy it into the disposable Mac. Preserve it for Finder and use copies of the Markdown files for editing. The four newline variants all have the same authored content. Both short boundary files start with 9 or 99 physical lines, contain an authored blank line at 2 and end without a final CRLF. The other boundary fixture has four headings at 9, 10, 99 and 100. The intervening Markdown blanks collapse in rendered surfaces, placing all four labels on one Finder page.

Identify the installed package, app and Quick Look executable by source commit, version and SHA-256. Record OS version and build, actual provider path and renderer SHA-256 for Finder, saved preference by phase, capture surface, window size and appearance. Keep the original window frame, observed outcome and fixture SHA-256 together. Record failures and skips per row. Use the existing guest operator workflow for installation, offline verification and restoring appearance or configuration.

## Installed editor

1. Launch the approved installed package with a fresh `MARKWRITER_PROFILE_DIR`. Open the LF file and confirm the default is on. In Source verify 1–5, including blanks at 2 and 5. Narrow the window until line 3 wraps. Check the continuation gutter is empty and line 4 starts at the correct row. Collapse the Mermaid source. Confirm 14, 17 and 19 remain aligned and 15–16 return on expansion. In Split check the same raw gutter and the rendered pane's empty gutter.
2. Open each short boundary file in Source. Go to EOF and press Return. Capture 9→10 and 99→100 at the end of each file and compare the right edge and width with the unchanged top of the document. Undo and Redo. Save As at each history checkpoint. Compare original bytes after Undo and original bytes plus one CRLF after Redo. Check standalone Preview and WYSIWYG reserve the wider gutter after Redo.
3. With each LF/CRLF × terminal-newline variant, capture Source, Split, WYSIWYG and Preview. In WYSIWYG and Preview check nested lines 6 and 7, code numbers 1 and 2, a blank continuation for the long code row, the Mermaid gap at 14–17 and the heading at 19. Exercise Light and Dark with readable source and distinct snippet colors. Select and copy across a line break with numbers toggled on and off. In WYSIWYG insert one character, Undo and Redo, and verify caret, selection and exact saved bytes. In Preview confirm keyboard input leaves the document unchanged and selection/copy contains only authored visible text.
4. In the current window toggle View → Line Numbers. Traverse tabs and views and confirm the override persists. Set the default off in Settings and cancel. Reopen Settings to confirm it stayed on. Apply off, open a second window and verify the new window follows the saved default. Quit and relaunch the same profile to confirm the override clears and the setting remains off. Open a legacy-profile copy with a version 1 settings record lacking the line-number key and confirm it defaults on.

## Finder with the editor closed

1. Use the ordinary disposable guest user. Finder reads `~/Library/Application Support/com.markwriter.app/preferences.json` on each request. Only the editor honors `MARKWRITER_PROFILE_DIR`. Use the guest's existing install and offline controls and verify the exact provider that ran.
2. With the editor closed and no preference record in the fresh guest profile, capture the shared fixture in both Space and Finder Preview pane. Open the ordinary app, save the default off in Settings, toggle View → Line Numbers back on in the current window, quit and verify the app process exited. Reopen both Finder surfaces on **the same file URL**. Check that numbering follows the saved off setting. Repeat after saving on. Document which settings file and hash applied to each observation.
3. With the saved default on, capture both surfaces for all four newline variants and the boundary file. Check 6 and 7 at their respective nested items, snippet 1 and 2 without extra labels on soft wraps, source 19 after the diagram, 30–31 dashed against malformed source and 34 after it. In the boundary file check 9, 10, 99 and 100 have complete glyphs and align on the right with clearance from card edges. Record narrow and wide viewport observations and at least one light and one dark Finder appearance. The provider renders the PDF page in its own light appearance.
4. Select and copy block text using the PDF UI where selection is available. Confirm gutter numbers do not enter the selection. Recheck all original fixture hashes. Verify the ordinary app's persisted preference and any restored guest state separately from whether Finder displays the candidate's output.
