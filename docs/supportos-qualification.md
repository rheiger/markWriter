# Offline SupportOS release qualification

Run the exact reviewed Apple silicon macOS DMG in a dedicated offline UTM guest with an automatically logged-in test account. The host verifies the hosted package before boot. The guest performs the native editor, HTML export, Finder and source-fidelity checks with a disposable profile. Both sides retain bounded evidence.

## One-time setup

1. Install stable UTM v5.0.9-2 (5.0.9, build 132) or a stable successor with Apple-VM input and capture. Back up the powered-off SupportOS VM. Use a dedicated copy or a new synthetic macOS guest. Remove every network adapter. Keep one writable VirtioFS directory named `MarkWriterSupportOS`. Share that directory alone. The guest path must be `/Volumes/My Shared Files/MarkWriterSupportOS`. Enable automatic login only for the guest test account. Use an English-language guest desktop for the native shutdown dialog guard. Record the VM UUID and name as shown by `/Applications/UTM.app/Contents/MacOS/utmctl list`.
2. On the arm64 host, confirm `xcrun --find swiftc` works. Build the helper from its independently reviewed commit. Set `$spool` to the absolute path of the dedicated shared directory.

   ```sh
   tools/supportos/build-helper.sh "$spool/bootstrap"
   ```

   Record the resulting bundle path, identifier `com.markwriter.supportos-qualification`, `source-revision.txt`, `helper-sha256.txt`, `fixture-hashes.txt` and CDHash from `helper-signature.txt`. Keep this exact kit for candidate and tag runs.
3. Start the test guest for setup. From its logged-in desktop, install the reviewed CDHash.

   ```sh
   bash '/Volumes/My Shared Files/MarkWriterSupportOS/bootstrap/install-guest.sh' REVIEWED_HELPER_CDHASH
   ```

   The installer verifies the bundle seal and identity and installs to `~/Applications/MarkWriter SupportOS Qualification.app`. If replacing a previously reviewed kit, unload its LaunchAgent and move the existing bundle aside in the guest before running the installer. A changed CDHash can require reauthorizing the bundle.
4. In the guest's System Settings, enable **Accessibility** for the installed helper. The preflight checks both Accessibility and event posting. Enable guest **Screen & System Audio Recording** only for the explicit guest capture fallback. On the Mac, Apple Events come from the host's `/usr/bin/osascript` launcher. If macOS prompts for Automation permission, allow its requesting host app to control UTM in that GUI session.
5. From the host, check the fresh helper receipt, exact UTM registry share and guest permissions. Make sure the UTM display window is open. Then shut the test VM down before invoking a qualification.

   ```sh
   python3 tools/supportos/qualify.py preflight --spool "$spool" \
     --vm-uuid "$vm_uuid" --vm-name "$vm_name" --helper-cdhash "$helper_cdhash"
   ```

The host needs a logged-in GUI session with UTM available and its virtual display window open. The driver uses a job-scoped wake assertion and does not change sleep settings. On the feasibility host, UTM 5.0.9 build 132 returned current guest pixels and accepted VM-directed input while the logged-in session was locked. Keep experimental coverage and complete qualification results distinct in the evidence. Run the driver on a maintainer-controlled Mac with exact reviewed artifacts from GitHub-hosted workflows. [UTM scripting dictionary](https://github.com/utmapp/UTM/blob/v5.0.9-2/Scripting/UTM.sdef) · [GitHub Actions security guidance](https://docs.github.com/en/actions/reference/security/secure-use)

## One host invocation per run

Download the exact arm64 DMG and `macos-arm64.manifest.json` from the reviewed GitHub Actions run. Supply the independently reviewed source SHA and a new evidence directory outside the writable spool.

```sh
python3 tools/supportos/qualify.py run "$dmg" "$mac_manifest" \
  --source "$reviewed_commit" --spool "$spool" \
  --vm-uuid "$vm_uuid" --vm-name "$vm_name" --helper-cdhash "$helper_cdhash" \
  --evidence-dir "$evidence"
```

The driver checks the VM UUID, name, Apple backend, zero virtual network adapters, and exact scoped share. It checks the DMG basename, length and SHA-256 against the hosted manifest before starting the VM. A fresh boot UUID and a new guest preflight prove GUI and VirtioFS readiness. The default capture uses UTM for a bounded PNG from the owned display. The helper verifies the owned Finder Quick Look window via Accessibility. The host runs accurate OCR on the original title strip and requires exactly one literal case/job marker before returning the frame. Finder Accessibility identifies the complete filename before and after capture. The helper checks the same crop and retains the frame hash, and the host compares both records.

For PDF component diagrams, the sealed helper records the sole main document’s scroll area, verifies its geometry before and after capture, and retains the original Quick Look window and the full visible viewport at capture resolution. The host checks all eight retained fixture files against their reviewed SHA-256 values. It classifies each saved AX window from its unique PDF document container or web area. The thumbnail list must be separate. On UTM runs the guest reports `requires-host-accurate`. Before the host can pass the job it replays that geometry against the original UTM display frame, requires every exact component label from the captured fixture above the diagram caption and before the source appendix, and saves the recognition and image digests in `<captureId>.diagram.json`. For UTM captures the host compares decoded window and viewport pixels against the original display. Guest capture uses local accurate recognition and a single fast CPU fallback on a framework exception. Its host also verifies the viewport pixels against the retained window and performs accurate OCR on that crop. Both modes reject missing or incorrect recognized labels. `--capture guest` uses the same pinned helper's Screen Recording path for Finder captures. Both paths still require a working UTM display for host readiness and guarded graceful shutdown.

Use `--fidelity-variant crlf` to vary the approved input on a second cold boot under the same helper identity. The host stages the two tracked files in `tools/fixtures/source-fidelity/` and both sides check their fixed digests. The helper generates the requested LF or CRLF variant. If running from the helper's standalone review branch before the fixture change is merged, point `--fixture-dir` at that reviewed fixture directory. Use `--different-boot` to require a boot UUID distinct from a particular earlier receipt. The driver also checks the VM's prior preflight boot UUID when available.

Substitute `verify-recovery` for `run` to require three consecutive requests during a single boot. The first supplies an intentionally incorrect digest and must fail before installation. The second runs an intentional bounded command timeout while the exact installed app is live and must remove the app, registration, mount and work files. The third must qualify successfully, including a controlled Finder renderer timeout, verified watchdog resume, and the next successful request from the expected provider. A release candidate still needs two complete cold-start qualifications and a separate run on the tagged artifact.

## Evidence and cleanup

- Each invocation records its host receipt, exact package manifest, fresh guest preflight, boot UUID, per-job receipts and diagnostic frames. Guest results and artifacts are copied outside the share. The host leaves the VM stopped after observing graceful shutdown. It clicks the confirmation at most once, after identifying the centered native shutdown prompt and its four aligned buttons in a fresh owned UTM capture. The receipt records rejected frames and elapsed time within the 50-second shutdown window.
- The guest checks public IPv4 and IPv6 routing and connectivity before and after the positive run. It verifies strict app and extension seals, the arm64 app and provider binaries, and the hosted app version and executable hash. The verified bundle moves atomically to a new owned directory under the guest account’s `~/Applications` so Finder can select its extension. The helper opens a disposable document through Launch Services, verifies the package received it, then stops the app before the cold Finder case. Each Finder case asserts the live provider identity and keeps its native renderer and Accessibility evidence.
- The editor driver selects native menu items by their visible Accessibility bounds in the verified foreground app. It exercises native HTML export and opens the exact source-fidelity fixture in WYSIWYG, enters `Edited ` at the start, invokes native Save once and retains expected and actual bytes and a comparison receipt. It preserves the earlier source edit, tabs, undo/redo and reopen checks.
- Before testing a cold Finder preview, the helper registers the sealed app through Launch Services, opens an isolated fixture in the verified editor and waits for normal Quit. It checks that the exact extension remains in PlugInKit’s ordinary Quick Look results after the app closes. It can refresh the owned app’s registration once if discovery does not settle while the editor is open. Finder still has to invoke the exact sealed extension and return the expected preview.
- A failed run keeps bounded diagnostics. The host will cancel its unclaimed requests and the helper uses its fixed local lock, cleanup and watchdog to recover interrupted work. The helper checks the app and provider processes are gone, moves the owned Applications directory into private scratch, and removes the retired bundle before deregistering its exact paths. It compacts the disposable guest registry and checks Launch Services and PlugInKit for remaining app or provider records. The ownership token survives an interruption during those checks. A private record survives until the next guest boot, when the helper rechecks the exact retired paths before announcing readiness. This catches records restored by Launch Services during login. A request left claimed after an interrupted shutdown is cleaned on the next guest boot before the host submits another. A stale unclaimed request blocks startup until reviewed so an earlier request is never replayed implicitly.
- If a failure prevents graceful shutdown, inspect the host receipt and retained frames and check the dedicated VM before another run. The driver does not issue a force stop. Guest launch errors are recorded in `~/Library/Caches/com.markwriter.supportos-qualification/helper.log`.

For release evidence, record the exact candidate and tag build links, source revisions, DMG SHA-256 values, helper identity, two different cold boot IDs, fixture variants, native saved-byte receipts and shutdown results.

## Reuse after a successful qualification

Keep the verified Apple-silicon UTM guest powered off between runs, with its synthetic auto-login account, no network adapters and one scoped VirtioFS share. Retain the exact sealed helper kit, executable digest, CDHash and fixture identities outside the writable share. Use the same capture path in preflight and each qualification. A changed helper CDHash can require refreshing Accessibility and Screen Recording in the guest. Confirm the new exact identity and grants before another cold run.

PI 2.25 qualified both the merged and tagged packages on macOS 27.2.1 with UTM 5.0.9 build 132 and `--capture guest`. Use that configuration as a verified starting point. Confirm readiness, capture and graceful shutdown on any other host or UTM version. Host capture remains an option where its evidence checks pass.

Keep retirement records for the helper to reconcile at the next login. If preflight stalls, inspect the guest helper log and host receipt before touching the queue. Leave active claims and retirement records in place for owned cleanup. Treat any run requiring a manual intervention as diagnostic evidence. Keep raw artifacts and screenshots in restricted host storage, and redact private paths, credentials and unrelated UI content from shared copies.

See the [PI 2.25 release qualification](evidence/pi-2.25-release-qualification.md) for exact recorded evidence.

### Finder table, prose and math captures

Use a guest-local folder containing the seven frozen layout fixtures. Copy
`licensing.md`, `worksheets.md`, `wide-numeric.md` and `tall-row.md` from
`native/quicklook/tests/fixtures/layout/`. Take `README.md`,
`technical-writing.md` and `editor-gutters.md` from the qualified sample ZIP.
Compile the capture helper on the Mac and stage it and the Python driver in
the guest kit.

```sh
xcrun swiftc tools/finder-layout-surface.swift -o "$kit/finder-layout-surface"
cp tools/capture-finder-layout.py "$kit/"
```

After the exact package install, run the following in the disposable guest's
logged-in GUI session with Finder automation, Accessibility and Screen
Recording access. Pass a new output directory for each run.

```sh
python3 "$kit/capture-finder-layout.py" "$kit/finder-layout-surface" \
  "$fixtures" "$output" "$installed_source_sha"
```

The driver selects each fixture in Finder, sizes the pane and Space window,
visits each page counted by Space on both surfaces, and records the screenshot, actual
window and page bounds, surface width, source
and image SHA-256 and renderer log. Observe source revision and package identity
from the separately verified install. The narrow and wide targets are 280 and
470 points for the pane and 580 and 735 points for Space. Use `--size narrow`
or `--size wide` to repeat one size in a new output directory. Review the PNGs at both widths for row
boundaries, gutter alignment, visible terms and page whitespace. Compare the
source rule in `tall-row.md` to the ordinary prose transition in `README.md`.
Record the visual verdict and provider attribution for each surface. The guest
restoration procedure covers Finder window and view changes.
