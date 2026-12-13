# Windows Settings editor rollback qualification

Use a checkpointed Windows 11 x64 Hyper-V guest with its network adapter disconnected from every switch. Run the exercise through the guest console. Keep the checkpoint until the receipt is collected. Copy test inputs through the hypervisor and stage only synthetic fixtures. Leave shared drives and host applications outside the exercise.

Stage the following files together in a directory writable by the test account in the guest. Verify installer hashes and source provenance on the connected host before copying them.

- `tools/test-windows-offline-rollback.ps1` and `tools/windows-editor-registration.ps1`
- `MarkWriter-2.8.2-windows-x64.exe` and its published Windows manifest renamed to `manifest-2.8.2.json`
- `MarkWriter-<candidate>-windows-x64.exe` and its matching Windows manifest renamed to `manifest-<candidate>.json`. Replace `<candidate>` with the exact integrated candidate version.

Close any existing MarkWriter windows and the Explorer Preview pane inside the guest. Use a fresh staging directory and checkpoint for each run. Keep all personal documents and profiles outside the guest. Staged executables and the verified manifest must be the same for all phases of a run. The candidate must have a numeric three-part version newer than 2.8.2.

Use both **Unselected** and **Competing** scenarios. In Unselected, start from a clean account without a user-selected editor for either extension. A machine fallback can still exist. In Competing, use **Settings → Apps → Default apps** to select a competing editor for both `.md` and `.markdown` **before** the first phase. The two selections may differ. Never write, delete or reset Windows UserChoice values.

In ordinary Windows PowerShell in the staging directory, replace the example candidate version, scenario and phase. Approve install, uninstall and synthetic fixture UAC prompts in the guest console. The helper checks the Hyper-V guest, disconnected adapters and ordinary desktop account before proceeding.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\test-windows-offline-rollback.ps1 -ConfirmOfflineGuest -CandidateVersion 2.36.9 -Scenario Competing -Phase Prepare
```

Run **Fresh** by itself on a clean machine for each scenario. Restore the checkpoint before starting a separate upgrade sequence. For every observation, inspect **Open with → Choose another app** on the selected synthetic file and report whether MarkWriter is listed. Capture the actual chooser on both extensions. If removal leaves a stale entry, retain the failure, refresh Explorer and record the second observation separately. For the double-click checks cancel the list and double-click the named file. Enter the eight-character code from the active editor and identify the app. In Unselected, if Windows asks you to choose an application, cancel the chooser and enter `chooser` instead. This records a prompt without crediting document delivery.

| Phase | Guest console action |
| --- | --- |
| Fresh | Observe both extensions before installation and after installing the exact candidate into an unused location. Then choose **MarkWriter → Just once** for the two Open With controls. Retain the standalone receipt and restore the checkpoint. |
| Prepare | Qualify the 2.8.2 package. In the isolated app, check About and type the draft printed by the helper in an empty document. Keep the window open and return to PowerShell. The helper verifies that draft and stops its own test process. A retry archives the failed first Prepare receipt. |
| Baseline | Keep the original editor selections and perform both Explorer checks. |
| Upgrade | Install the candidate and confirm the recovered draft. Check both double-clicks. Then use **Just once**, this time starting with `.markdown`. A failed observation can resume from the same verified candidate. |
| OptIn | In the Competing run only, use **Settings → Apps → Default apps** to select MarkWriter separately for `.md` and `.markdown` before running the phase. Double-click both files in each order. Leave MarkWriter running between files and quit when prompted between pairs. Restore both original editors via Settings before Remove. Skip this phase in Unselected. |
| Remove | Approve the uninstall prompts. The helper holds a read handle on the candidate preview DLL for the first attempt and releases it before retrying. Check the actual list and double-click behavior after each attempt. |
| Rollback | Reinstall 2.8.2, repeat the two Explorer checks and confirm the recovered draft. Observe the Preview pane separately and report the heading it displays for the saved fixture. |

The helper compares the current and legacy per-user choice locations with the effective Windows Shell ProgID before and after each gesture. For MarkWriter pairs it also checks the installed path and running process identity. The chooser entry and displayed code are operator observations. If the guest has no independent preview registration, the release exercise adds a synthetic current-user `.markdown` preview value. That fixture has no implementing preview process. Restoring the checkpoint removes test state.

Collect `state/receipt.json` and console captures before reverting. Preserve failures with their original package and scenario. The receipt includes synthetic file hashes, package and source identifiers, per-extension choices and each observation. It omits protected registry hashes and personal profile contents. A Fresh receipt covers only that clean install. A complete lifecycle receipt must finish Rollback. Preserve separate evidence for the explicit switch, test accounts, hosted package checks and actual Windows 11 desktop.
