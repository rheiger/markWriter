# Optional file manager previews on Linux

**Help → Preview Setup…** checks this desktop locally. The editor installs, starts and edits files independently of preview setup. A noninteractive editor DEB installation never writes a viewer or starts a package prompt.

In the main window, **Review preview setup** opens the same dialog without installing anything. **Skip this version** dismisses the offer until the editor version changes. **Don’t ask again** dismisses future offers in this profile. Help stays available after either choice. Reviewing the offer also dismisses it for this version.

The dialog looks for actual file managers, including Dolphin on GNOME. It offers actions for the following amd64 combinations when the system package database and the relevant file manager are available. This table describes preview compatibility. Check the release installation guide separately for editor availability.

| Distribution | Files Space preview | Dolphin thumbnail package |
| --- | --- | --- |
| Debian 13 | GNOME Files and `gnome-sushi` `46.0-2` | `debian-13-x64-dolphin-preview.deb` |
| Ubuntu 26.04 | GNOME Files and `gnome-sushi` `50.0-0ubuntu0.1` | `ubuntu-26.04-x64-dolphin-preview.deb` |

Other systems, including Red Hat, have no automatic setup path. An unknown package state, a different installed version or a competing viewer can also leave only manual instructions. Keep existing files and review ownership or version differences first.

## Files and Sushi

1. If Sushi is missing, **Open Sushi package handler…** asks the desktop to open `apt:gnome-sushi`. Review the version and dependencies in the system installer. If there is no handler, use the distribution’s package manager. Skip installation if the available build differs. Choose **Recheck setup** after installation.
2. Choose **Install bundled Files viewer…** and confirm the change. This copies the packaged viewer offline to `$XDG_DATA_HOME/sushi/viewers/markwriterMarkdown.js`, defaulting to `~/.local/share/sushi/viewers/markwriterMarkdown.js`. It runs as the desktop user and changes no file associations. It refuses links, unsafe shared directories, other viewers and modified files. An identical viewer may stay in place.
3. Sign out and back in. Save the sample from Preview Setup as a new local Markdown file, select it in Files and press **Space**. The heading should appear without its Markdown marker. File verification alone cannot establish that Files displayed the viewer.

For manual installation, verify the matching Sushi ZIP from the official release and extract it. As the desktop user, run `sh ./install.sh enable` from the extracted folder. To remove either the bundled or manually installed viewer, use `sh ./install.sh disable` from the original matching ZIP. Sign out and back in after either change. Each account manages its own viewer. When changing versions, remove a differing, unmodified viewer using its original package first. Preserve modified files for review.

## Dolphin

1. Choose **Download and open Dolphin package…** and confirm. MarkWriter obtains the running release’s `SHA256SUMS`, distribution-specific preview record and exact DEB from GitHub. It verifies the record, package size and SHA-256, then checks the package name, architecture and version with `dpkg-deb`. Verification checks consistency with the public release. It does not add a separate publisher signature.
2. MarkWriter keeps the verified DEB in `preview-packages` alongside the profile preferences and requests the default desktop handler. If this opens an archive viewer or no installer is available, use the system package installer with the matching verified DEB. The system installer handles system-wide changes, dependency resolution and authentication. Only approve changes you intend.
3. Choose **Recheck setup**. Restart Dolphin and enable **MarkWriter Markdown** in its preview settings and **Show Previews** in the folder. Check the thumbnail using the sample from Preview Setup. Each account controls its own preview settings.
4. To disable thumbnails for one account, uncheck the provider in Dolphin. To remove the system package, remove only `markwriter-dolphin-preview` through the package manager. For upgrade or rollback, review the verified target package manually. Existing installed versions are never automatically replaced. Cached DEBs can be removed after the system installer finishes.

## Manual setup and diagnostics

Choose **Open companion downloads** to find the matching release, or use an offline copy. Obtain the exact filename shown for your distribution and `SHA256SUMS` from the same official release. In the download folder run `sha256sum --ignore-missing -c SHA256SUMS` and require `OK` for that exact filename. Do not install a package that failed verification. A package manager may still need repository access to resolve dependencies.

A package handoff reports only whether the request reached the desktop handler. MarkWriter cannot observe a separate package prompt. If it fails, select what happened in the open dialog and choose **Record result locally**. Cancellation leaves earlier diagnostics intact. No report is sent. Review the saved step, reason and any available exit status, fix the cause and retry. A verified bundled viewer installation clears its own warning. After a manual repair, choose **Recheck setup**, test the result visually and choose **Confirm test passed**.

The profile stores the offer decision in `preview-offer.json` and at most one diagnostic per add-on in `preview-setup.json`. The editor and each preview component can be removed or rolled back separately. Changing the editor version does not uninstall or rewrite viewers.
