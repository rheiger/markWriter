# Choosing the Markdown editor

The offline **Help → User Guide → Choose a default editor** topic includes the steps below. To try MarkWriter once, right-click a file and use **Open With**. Leave any “always” option off. To change what happens on double-click, use your desktop’s chooser.

| Desktop | How to choose MarkWriter | Eligible file endings |
| --- | --- | --- |
| macOS Finder | Select a file, choose **File → Get Info → Open with → MarkWriter**, click **Change All…** and confirm. Check another file of each type you use. | `.md`, `.markdown`, `.mdown`, `.mkd` |
| Windows Explorer | In **Settings → Apps → Default apps**, search for `.md`, select MarkWriter and confirm. Repeat for `.markdown`. | `.md`, `.markdown` |
| Ubuntu 26.04 Files | Right-click a file, choose **Open With… → MarkWriter**, turn on **Always use for this file type** and open it. | `.md`, `.markdown`, `.mkd` when recognized as `text/markdown` |

Double-click a second file with MarkWriter closed and another with it running. To undo the change, repeat the steps with your previous editor. If the chooser has an old list, close it, start MarkWriter once from the installed location and reopen the list. Check that only one intended copy is installed. Avoid resetting all file associations.

A desktop can choose a fallback when an account has no explicit choice. A displayed default alone cannot establish whether a user chose it. Finder’s Quick Look button names the editor that will open the file. Identify the rendering provider independently. Explorer’s Preview pane, GNOME Sushi and Dolphin thumbnails also have separate registrations.

## Registration audit

- The [macOS bundle](../src-tauri/tauri.macos.conf.json) declares a default-rank Editor. [DMG staging](../tools/package-quicklook-macos.sh) supplies the Markdown and alias content types. A default rank leaves the actual decision to Launch Services.
- The [Windows NSIS hooks](../src-tauri/windows/hooks.nsh) register the quoted open command, OpenWithProgids, supported types and Default apps capabilities. They populate an empty machine fallback, leave a different machine default in place, notify the Shell on install and removal, and remove values only when still owned. The generic Tauri association list stays empty on Windows.
- The [Ubuntu DEB](../src-tauri/tauri.linux.conf.json) installs a [desktop entry](../src-tauri/linux/markwriter.desktop) with `%F` for local paths. The desktop resolves MIME types. The [native intake filter](../src-tauri/src/os_open.rs) independently limits the accepted suffixes on each platform. Preview eligibility alone never adds an editor association.

## Installed evidence for #282

Use disposable accounts with synthetic files only. Compare an account known to have no user-selected Markdown editor with one where the operator explicitly chose another editor. Capture the effective editor and the visible Open With list before installation, after a clean install, a verified baseline upgrade, removal and rollback. Retain the package hashes, OS build and phase. Check both primary extensions in both launch orders. A chooser prompt on an unselected account is a valid observation. Record whether the file actually opened. Keep one-time opens, user opt-in, returning to the incumbent and preview selection separate.

### Finder

Compile the [observer](../tools/macos-editor-associations.swift) with `xcrun swiftc -warnings-as-errors tools/macos-editor-associations.swift -o "$work/editor-probe"` in an empty build directory. Transfer the executable to an isolated, offline Apple virtual Mac. Use its disposable account’s ordinary workspace for Finder launches. Close other MarkWriter sessions first. Verify the install separately and unmount the DMG. The observer never installs, registers, selects defaults or injects input. It refuses a nonvirtual Mac and requires the absence of IPv4 and IPv6 public and default routes.

From the guest folder containing the binary, run these commands one at a time. Save each invocation’s JSON lines to its own evidence file. Use a fresh label for each independent run.

```sh
./editor-probe --offline-clone stage control
./editor-probe --offline-clone removed control
# After installation, inspect both the effective application and the candidate list.
./editor-probe --offline-clone installed control
# In a run with an explicitly chosen competitor, check its identity.
./editor-probe --offline-clone installed control com.apple.TextEdit
./editor-probe --offline-clone once control cold-md.md
./editor-probe --offline-clone once control warm-markdown.markdown
```

For each **once** command, use the revealed Finder item’s **Open With → MarkWriter** during the 90-second observation. Capture the menu separately. Quit normally, switch via **Get Info** for the opt-in run and verify both extensions. For **watch**, double-click the revealed item. The probe checks one running installed editor, the active document’s exact path and content, unchanged bytes and modification date, and the same process on warm starts. It cannot prove which gesture you made. Retain the corresponding console captures.

```sh
./editor-probe --offline-clone stage chosen
./editor-probe --offline-clone installed chosen com.markwriter.app
./editor-probe --offline-clone watch chosen cold-md.md
./editor-probe --offline-clone watch chosen warm-markdown.markdown
# Quit MarkWriter normally before reversing the order.
./editor-probe --offline-clone watch chosen cold-markdown.markdown
./editor-probe --offline-clone watch chosen warm-md.md
```

Restore the competing choice via Finder and repeat the installed or removed check through each package transition, passing the competitor’s bundle ID. Double-click the synthetic files in that editor and retain its displayed filename and body. Capture the Quick Look button for both primary suffixes and correlate the rendering provider with the independent [Finder evidence](finder-structured-qualification.md). Keep evidence of other defaults and stale copies. An unverified choice history remains unknown.

### Windows and Ubuntu

Follow the [Windows 11 console procedure](windows-default-editor-qualification.md) for Settings consent and the actual chooser. Hosted Windows package checks exercise the installed machine registrations, foreground Explorer pointer dispatch, process-start evidence and editor content. The historical rollback and multi-selection controls use the default Enter verb. The Windows Server runner cannot certify Windows 11 choices.

The [Ubuntu package harness](../tools/test-ubuntu-associations.sh) runs in the production package workflow on a disposable GitHub-hosted Ubuntu runner. It preserves separate XDG profiles for an unselected account, a competing editor, one-time Open With and opt-in. It checks the effective MIME handler and explicit preference independently, drives Files under X11, and verifies double-click delivery, source preservation and warm process reuse. The test opts in through `gio mime`. Also exercise the visible **Always use** switch on a supported desktop before claiming that interaction. Keep Wayland and Dolphin evidence distinct. In Dolphin inspect **Open With**, then double-click each extension with MarkWriter closed and running. Use the desktop’s file-type settings to change and restore its default. A thumbnail proves no editor behavior.
