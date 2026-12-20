# Install, upgrade and roll back MarkWriter 2.41.1

On macOS, quit MarkWriter and close any open Finder previews before replacing the app. The [RPM preview check](https://github.com/rheiger/markWriter/blob/v2.41.1/docs/shell-preview-matrix.md#rpm-spec-files) includes a positive fixture and a plain-text control. You can keep your current default editor.

Choose the Apple silicon macOS DMG, Windows x64 installer or Ubuntu 26.04 x64 DEB. Compare the package's SHA-256 digest with `SHA256SUMS` before opening it. The macOS package carries ad hoc signatures without Developer ID or notarization. The Windows installer and its binaries are unsigned.

Before upgrading, save your documents and quit MarkWriter. Keep the previous verified installer and a copy of your MarkWriter profile. The platform profiles, package verification steps, app replacement instructions and optional shell preview setup are described in the earlier guide. Use the verified 2.41.1 package for the upgrade. [Platform installation procedures](https://github.com/rheiger/markWriter/blob/v2.36.16/docs/install-2.36.md)

On Ubuntu 26.04 x64, install the new package with `sudo apt install ./MarkWriter-2.41.1-ubuntu-26.04-x64.deb`. Debian 13 preview packages are available separately from the Ubuntu editor package.

To roll back, quit MarkWriter and set aside the upgraded profile before replacing the app. Install the verified v2.40.2 package and restore a copy of your pre-upgrade profile with the app closed. On Ubuntu, use `sudo apt install --allow-downgrades ./MarkWriter-2.40.2-ubuntu-26.04-x64.deb`. Open a saved document and verify any recovery drafts before resuming work. [Verified rollback release](https://github.com/rheiger/markWriter/releases/tag/v2.40.2)
