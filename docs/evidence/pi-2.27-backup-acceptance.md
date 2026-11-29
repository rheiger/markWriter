# PI 2.27 installed backup acceptance

The production packaging jobs run these checks on the ordinary installed
executables for 2.27 and later. The checks drive the editor and inspect its
isolated profile and synthetic files after the native writes. The Windows and
Ubuntu jobs select two generations in Settings. The hosted Apple silicon job
loads the same count from a fresh versioned preferences file and uses native
Accessibility, input events and menu actions. The pinned offline SupportOS
helper continues to run its separate release qualification.

The original begins at A with CRLF, Unicode, two trailing spaces and no final
newline. Three real edits and Saves assert the entire ordered history after
each operation. The expected histories are [A], [B,A] and [C,B]. A repeat Save
of D retains [C,B]. The driver copies the older B to a new file and compares
the bytes. It opens the restored file in a new application process. The
persisted clean document and saved baseline must both equal B. The original
must still contain D and keep its own history.

Windows and Ubuntu first leave an unsaved edit to the owned backup document
with D recorded as its saved baseline. The first abrupt process restart
recovers the same owner and opens its saved/current Markdown comparison to
verify D. The driver closes the recovered tab and chooses Discard. A second
abrupt process restart must leave the retired tab absent. Opening the original
again establishes a different clean owner at D, with [C,B] unchanged. After this
check the driver copies and opens B.

Windows and Ubuntu also exercise deliberate replacement with a dirty tab. The
driver preserves D, replaces the original with B, observes the external-change
notice and attempts Save. The conflict must leave the restored original and
retained generations intact. The driver saves the still-dirty buffer to a fresh
path, verifies that copy, then explicitly confirms Reload from Disk. It checks
the clean B baseline and that disabling backups preserves [C,B].

## Hosted Apple silicon application rollback

The 2.27 packaging job downloads the public v2.26.2 Apple silicon DMG, verifies
its fixed SHA-256, mounts it read-only and checks the staged app's seal,
architecture and version. All launches are from specific verified bundle paths
on the disposable runner, using synthetic files and isolated profiles. This
exercise covers editor and profile compatibility through a staged application
rollback. Finder registration and the platform installation procedure have
their own release checks.

1. After the candidate has saved D and reopened the restored B, quit normally.
   Copy the whole isolated profile to a trial directory. Keep the original
   candidate profile in place so file identities recorded in its history are
   preserved.
2. Launch the exact v2.26.2 staged app with `MARKWRITER_PROFILE_DIR` pointing to
   the trial copy. Open D and the independently restored B in the ordinary
   editor. Check their exact disk bytes and clean persisted saved baselines.
   Quit normally, then check the trial copy still contains C and B in order.
3. Launch the exact candidate again with the original candidate profile.
   Verify that D and the restored B reopen with their original bytes and
   baselines and that [C,B] remains discoverable.
4. Close the original tab, quit normally, preserve D in another fresh file,
   and deliberately replace the original with B while the editor is stopped.
   Relaunch the candidate. Open the replaced path and verify the clean B
   baseline and retained history. Verify the independent D copy and quit.

This procedure checks clean workspace readability and the preservation of
generation bytes. Trial-copy file identities can change when the profile is
copied. Use the original candidate profile to resume managed history. Preserve
any useful edits made while running the older app in new document paths before
leaving the trial profile.

## Receipts

The Windows and Ubuntu installed artifacts contain `backup-generations.json`.
The hosted macOS installed artifact contains `editor-export/backup-generations.json`
and, for 2.27, `editor-export/backup-profile-rollback.json`. The receipts bind
observed bytes to the installed executable and workflow source. The macOS
receipts also record the package digest. The rollback receipt records both
package digests and both executable digests.
