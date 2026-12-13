# Install, upgrade and roll back MarkWriter 2.36.15

**Upgrading from MarkWriter 2.32–2.35?** If Check for Updates fails, open the [official GitHub release page](https://github.com/rheiger/markWriter/releases/latest) in your browser, download the installer for your system and verify it against that release’s `SHA256SUMS`. Save your work and quit the editor before upgrading. Older installations need this manual step to receive the repaired checker.

These installation instructions apply to the MarkWriter 2.36.15 GitHub Release packages. Download the package for your system from that release. Before installing, compare your package's SHA-256 digest with the corresponding entry in `SHA256SUMS`. Keep the previous installer and back up your MarkWriter profile before upgrading.

Before rolling back, save any drafts you want to keep and quit MarkWriter. Keep
a separate copy of your Markdown files and the entire current profile, including
the preferences, workspace and `document-backups` directory. If you are using an
isolated profile, copy the entire directory named by `MARKWRITER_PROFILE_DIR`.
Keep that copy untouched during the downgrade.

Both versions support explicit Save backups, workspace recovery and the
**Detect language in unlabeled code fences** setting. The setting controls
guesses for unlabeled fences. **View → Syntax highlighting** controls
highlighting as a whole. After restoring v2.35.10, confirm the version in
**About MarkWriter**, open a known saved document, review any recovered draft
and check the detection setting before making further edits. Quit v2.35.10
before reinstalling v2.36.15. Review any external-change warnings on documents
changed during the downgrade.

## Choose a default editor

To open a Markdown file once, right-click it and choose **Open With → MarkWriter**. To change what opens on double-click, follow **Help → User Guide → Choose a default editor**. Test both `.md` and `.markdown`. Finder also supports `.mdown` and `.mkd`. Ubuntu Files groups `.mkd` with Markdown. Windows registers the two primary extensions separately. To undo a change, select your previous editor in the same chooser. A file preview can come from another application regardless of your default editor.

## Download the sample documents

Choose **Help → Download Sample Files…**. MarkWriter proposes the `MarkWriter Samples` subfolder of the system Downloads folder. Choose a different destination if needed. The app downloads `MarkWriter-2.36.15-samples.zip` from the matching GitHub release and verifies the ZIP before saving. A cancelled or failed transfer leaves any previously saved sample pack in place. The User Guide remains available offline.

Compare the saved ZIP with `SHA256SUMS`, extract it to a writable folder, and start with the archive’s `README.md` for filenames, expected output, and platform coverage. Open copies of any samples you want to edit.

**Settings → Show line numbers by default** controls the default for each profile. New and older profiles without the setting start with line numbers on. **View → Line Numbers** overrides it for the current window across tabs and views until you close that window. The default applies to Source, the raw pane of Split, WYSIWYG and standalone Preview. Highlighted snippets in WYSIWYG and standalone Preview start at 1.

On rollback, v2.35.10 reads the saved default in the profile. Keep the full profile backup described above.

## Restore an earlier saved version

In Settings, set **Backup generations** to a whole number from 0 through 10.
The default is 0. Changing to 0 keeps the existing generations. A lower positive
limit takes effect the next time a modified Save rotates a history.

MarkWriter keeps backups in a per-user data directory.

| Platform | Backup directory |
|---|---|
| Apple silicon macOS | `~/Library/Application Support/com.markwriter.app/document-backups` |
| Windows | `%LOCALAPPDATA%\com.markwriter.app\document-backups` |
| Ubuntu | `${XDG_DATA_HOME:-$HOME/.local/share}/com.markwriter.app/document-backups` |
| Isolated profile | `document-backups` inside `MARKWRITER_PROFILE_DIR` |

1. Preserve unsaved edits with **Save As** and a fresh file name. The tab
   adopts that new path and the original stays in place. If the tab shows an
   external-change notice, use its **Save a Copy** button to keep the original
   tab open. Keep a separate copy of the original if you intend to replace it.
2. Find the `history.json` whose `path` matches the document's full canonical path.
   Each history lives in a separate subfolder. Its generations run from newest
   to oldest. The first entry is the file that the most recent eligible Save
   replaced.
3. Copy the selected generation's file to a fresh path outside the managed backup
   directory. Compare its SHA-256 with the recorded value. Use
   `shasum -a 256` on macOS, `sha256sum` on Ubuntu or
   `Get-FileHash -Algorithm SHA256` in PowerShell. Open the verified copy and check
   the contents. If a file is missing or its digest differs, keep the current
   original, the history folder and the other generations.
4. To deliberately replace the original, finish reviewing and close any tab
   that owns its path. Open the verified restored copy and use **Save As** to
   select the original, confirming replacement. Alternatively, quit MarkWriter
   and use your file manager to replace the original with a copy of the verified
   generation. Open the original path and check the restored contents. If you
   replace the file externally with its tab still open, use the
   external-change notice's **Save a Copy** button to preserve any dirty
   draft. Then use **Reload from Disk** to accept the restored file.

A recovery warning can appear after an interrupted Save. If a pending
transaction cannot be resolved because the original changed, keep the history
folder, the original and any unsaved draft. In `pending.json`, look for
`preimage.file` and verify its bytes against `preimage.sha256`. If that file
is absent, `staged_preimage` identifies the temporary file that may still
contain those bytes. Copy the verified file to a fresh path before proceeding.
You can continue a draft using
**Save As** to a fresh path while reviewing the affected history. If you need
to resume rotation at the original path after securing those copies, quit
MarkWriter and move the entire affected history subfolder to a fresh archive
path outside `document-backups`. The next eligible Save begins a new history.
Keep the archive with its manifest and pending record for manual recovery.
You can still restore verified Markdown bytes from a copied profile. Because
MarkWriter checks file identities before it prunes a generation, a copied or
recreated history may need to be archived before rotating at that path again.

History follows the saved path. Moving or renaming the original outside
MarkWriter leaves the previous history under its old path. Back up the data
directory independently if you need generations to survive a failure of the
disk or profile. Crash recovery covers process interruption on qualified local filesystems.
A committed Save can reach disk before the workspace records its new saved
baseline. On restart, an older dirty checkpoint whose original has changed
can open as a separate recovery tab. Review the recovered draft alongside
the saved original before choosing which to keep. An interruption before the
backup transaction is recorded can leave staging files in place. MarkWriter
only cleans staging that it can identify as belonging to a recorded Save.

An external writer can still change a destination between the final check and
atomic replacement. On Windows the application flushes file data and relies
on the filesystem for rename durability. Windows directory metadata and
device-level power loss are outside qualification. Network shares and cloud
placeholders also fall outside qualification.

## Read the licenses offline

The main installers include the complete MarkWriter MIT license and the
third-party notices as plain-text files.

| Platform | MarkWriter MIT license | Third-party notices |
|---|---|---|
| macOS | `MarkWriter.app/Contents/Resources/LICENSE.txt` | `MarkWriter.app/Contents/Resources/THIRD_PARTY_NOTICES.txt` |
| Windows | `%ProgramFiles%\MarkWriter\LICENSE.txt` | `%ProgramFiles%\MarkWriter\THIRD_PARTY_NOTICES.txt` |
| Ubuntu | `/usr/share/doc/mark-writer/copyright` | `/usr/share/doc/mark-writer/THIRD_PARTY_NOTICES.txt` |

On macOS, open **Show Package Contents** in Finder on the app in the mounted
DMG or the installed copy. On Windows, open the installation folder if you
used a location other than the default shown above.

## macOS on Apple silicon

Mount `MarkWriter-2.36.15-macos-arm64.dmg` and copy `MarkWriter.app` to a staging folder. Eject the image, then run `codesign --verify --deep --strict` with the path to the staged app. The released app and bundled Quick Look extension carry ad hoc integrity seals. See the release manifest for their trust and notarization status. For a fresh install, move the verified app to Applications and open it. When replacing an older copy, use the upgrade and rollback procedure below before moving the verified app into place.

MarkWriter registers as a default-rank editor for `.md`, `.markdown`, `.mdown` and `.mkd`. To choose it for an account with another Markdown editor, select a Markdown file in Finder, choose **File → Get Info → Open with → MarkWriter**, click **Change All…** and confirm. Double-click another Markdown file to verify. [Apple’s Finder instructions](https://support.apple.com/guide/mac-help/mh35597/mac)

Gatekeeper may block the first launch of the downloaded app because the ad-hoc seal
carries no Apple developer identity or notarization. After verifying the download,
see [Apple's guidance on opening apps from unidentified developers](https://support.apple.com/en-us/102445).

To copy highlighted C, Rust, Swift, Bash, CSS or XML plist text, select the file in Finder and press Space. Select the text inside the Quick Look window and copy it. The Preview pane shows the same source, while Finder’s Copy command in that pane copies the selected file. Bounded binary plist previews show decoded keys and values. Finder chooses the active preview provider independently of the file’s default editor.

Quit the selected app and close its Finder previews before removing or restoring it. Keep the [previous verified DMG](https://github.com/rheiger/markWriter/releases/tag/v2.35.10) and a profile backup for rollback. See the [macOS upgrade and rollback procedure](https://github.com/rheiger/markWriter/blob/v2.7.5/docs/install-2.7.5.md#macos-on-apple-silicon) for the exact-path workflow and Finder registration checks.

## Windows x64

Close MarkWriter and the Explorer Preview pane. Run the verified Windows x64 installer and approve elevation. The standard machine-wide installation uses `%ProgramFiles%\MarkWriter`. Run the installer directly over v2.35.10. It replaces the installed program and restores a missing uninstaller. If a previous uninstall left only the original v2.33.3 uninstaller in that directory, setup can recover it. If setup reports other files there, inspect the folder and preserve those files before retrying.

### Manual rollback to the previous machine-wide installation

1. Close MarkWriter and the File Explorer Preview pane. Open **Settings → Apps → Installed apps → MarkWriter → Uninstall**. Leave the application data deletion option unchecked. If the uninstaller reports that the preview DLL is still in use, sign out and back in before retrying.
2. If unrelated files remain in `%ProgramFiles%\MarkWriter`, move them to a safe location before reinstalling. Keep the originals of your Markdown files and your profile in place.
3. Download the [previous Windows x64 installer](https://github.com/rheiger/markWriter/releases/tag/v2.35.10), verify it against that release's `SHA256SUMS`, and run it. Launch MarkWriter from Start and confirm its version in **About MarkWriter**. Open a known saved document and check that any recovery draft is available.
4. In File Explorer, choose **Open with → MarkWriter** or check the Preview pane if you use the bundled preview. Windows chooses the effective editor and preview provider from your existing associations.

The Windows installer, editor and Explorer preview DLL are unsigned. Check the installer against the release’s `SHA256SUMS`.

## Ubuntu 26.04 x64

Close any running MarkWriter before replacing the editor package. Install with `sudo apt install ./MarkWriter-2.36.15-ubuntu-26.04-x64.deb`. In GNOME Files, right-click a Markdown file (`.md`, `.markdown` or `.mkd`), select **Open With…**, and choose **MarkWriter**. Enable **Always use for this file type** only if you want to change the default Markdown editor. Manage the optional Sushi and Dolphin preview providers separately and remove or disable them before replacing their files during rollback. See the [Files preview instructions](#gnome-files-preview-on-debian-13-and-ubuntu-2604-amd64) and [Dolphin instructions](#dolphin-thumbnails-on-debian-13-and-ubuntu-2604-amd64) below. To remove the editor, close it and run `sudo apt remove mark-writer`. For rollback, keep the profile backup and reinstall the [previous verified DEB](https://github.com/rheiger/markWriter/releases/tag/v2.35.10) with `sudo apt install --allow-downgrades ./MarkWriter-2.35.10-ubuntu-26.04-x64.deb`. Open a saved document from the editor and verify your recovery drafts.

MarkWriter can check for stable updates at startup and every 24 hours while it is running. Automatic checks can be turned off in Settings. Choose **Skip This Release** to suppress automatic notices for that version, or **Remind Me Later** to defer the next notice for 24 hours. To check manually, use **MarkWriter → Check for Updates…** on macOS or **Help → Check for Updates…** on Windows and Ubuntu. When a matching installer is available, the download opens in your default browser for manual installation.

The first graphical session can offer [optional preview setup](https://github.com/rheiger/markWriter/blob/v2.36.15/docs/linux-preview-setup.md). You can skip it and keep using the editor. Choose **Help → Preview Setup…** to inspect Files and Dolphin separately. Follow the offline instructions for the installed managers, then recheck and test a Markdown file in each. A failed setup leaves a warning with a bounded diagnostic you can copy. After a successful test, confirm it in Preview Setup to clear that companion’s warning.

## Dolphin thumbnails on Debian 13 and Ubuntu 26.04 amd64

Install Dolphin and the companion for your distribution from the verified release directory. On Ubuntu 26.04 use

```sh
sudo apt install dolphin ./MarkWriter-2.36.15-ubuntu-26.04-x64-dolphin-preview.deb
```

On Debian 13 use

```sh
sudo apt install dolphin ./MarkWriter-2.36.15-debian-13-x64-dolphin-preview.deb
```

Open Dolphin. Under **Configure Dolphin → Interface → Previews**, enable **MarkWriter Markdown**. In **View**, turn on **Show Previews** (F12). This also applies to Dolphin in a GNOME session. To remove the provider, close Dolphin, run `sudo apt remove markwriter-dolphin-preview` and reopen Dolphin. The license is installed under `/usr/share/doc/markwriter-dolphin-preview/`.

## GNOME Files preview on Debian 13 and Ubuntu 26.04 amd64

Files uses Sushi when you select a file and press **Space**. The editor DEB targets Ubuntu 26.04. Both preview companions can be installed independently of the editor. Choose the ZIP that matches your distribution, even when Dolphin and Files are installed together.

| System | Sushi package version | Verified ZIP to extract |
| --- | --- | --- |
| Debian 13 amd64 | `46.0-2` | `MarkWriter-2.36.15-debian-13-x64-sushi-preview.zip` |
| Ubuntu 26.04 amd64 | `50.0-0ubuntu0.1` | `MarkWriter-2.36.15-ubuntu-26.04-x64-sushi-preview.zip` |

1. Install **Files** and **GNOME Sushi** from your distribution, for example with `sudo apt install nautilus gnome-sushi`. Check the installed version with `dpkg-query -W gnome-sushi`. Leave an unqualified build unchanged.
2. Verify the ZIP against `SHA256SUMS`, then extract it into an empty directory. Keep this directory for removal. It includes the viewer, installer and MIT license.
3. As the desktop user, run `sh ./install.sh enable` there. The viewer is installed under `$XDG_DATA_HOME/sushi/viewers` or `~/.local/share/sushi/viewers`. The installer refuses a competing viewer or a modified copy. Keep those files and review the conflict before retrying.
4. Save your work, log out and back in, select a sample Markdown file in Files and press **Space**. Look for formatted headings. Press **Space** again to close the preview.

To remove the viewer, run `sh ./install.sh disable` from the same extracted directory and sign out and back in. When upgrading a changed viewer, disable the old one using its matching package first. Removing the companion leaves the editor and file associations in place.
