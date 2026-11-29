# Offline SupportOS release qualification

SupportOS is an Apple silicon macOS VM with an automatic desktop login. Its VirtioFS share `/Volumes/My Shared Files/markWriter/` maps to the primary MarkWriter checkout on the host. The host CLI uses the primary checkout's ignored `release-assets/pi-2.24/supportos/` spool even when invoked from a linked worktree. The guest helper reads fixed job data from the spool and runs the qualification from its own cache directory.

## One-time setup

1. Power down SupportOS and edit that VM in UTM. Remove its network device and leave the writable MarkWriter directory sharing device in place. Start SupportOS and confirm its normal Aqua desktop login. Apple's Virtualization framework uses a distinct device for VirtioFS, so the share can remain available when the emulated network device is absent. [UTM macOS guest support](https://docs.getutm.app/guest-support/macos/) · [Apple Virtualization shared directory device](https://developer.apple.com/documentation/virtualization/vzvirtiofilesystemdeviceconfiguration/)
2. On the arm64 host, build from the reviewed integration commit containing both the SupportOS and installed app/export drivers. Set `bootstrap` to the absolute path under the primary checkout's ignored spool.

   ```sh
   tools/supportos/build-helper.sh "$bootstrap"
   ```

3. Record the displayed `CDHash` alongside `source-revision.txt` and `fixture-hashes.txt`. In the SupportOS desktop Terminal, run the installer with the recorded CDHash.

   ```sh
   bash '/Volumes/My Shared Files/markWriter/release-assets/pi-2.24/supportos/bootstrap/install-guest.sh' REVIEWED_HELPER_CDHASH
   ```

4. In the guest's System Settings under Privacy & Security, add and enable `~/Applications/MarkWriter SupportOS Qualification.app` in **Accessibility** and **Screen & System Audio Recording**. The first grant permits AX queries and synthetic input. The second permits capturing the actual Finder preview window. The installed helper uses its own signed code for both operations.
5. From the host, check the installed helper, permissions, and boot session. The first receipt after login can take several seconds.

   ```sh
   python3 tools/supportos/qualify.py preflight --helper-cdhash REVIEWED_HELPER_CDHASH
   ```

The guest-only setup uses the existing GUI account without administrator access. The helper is ad hoc signed and sealed with the fixed identifier `com.markwriter.supportos-qualification`. Its CDHash and fixture hashes bind the executable and reviewed synthetic inputs. Retain this exact helper for repeated tests. To install a changed helper after review, unload the old LaunchAgent and move the existing helper bundle aside in the guest first. A changed code identity can require refreshing the two guest grants.

## One host invocation per run

Get the exact sealed arm64 DMG and independently verify its SHA-256 from the reviewed package evidence. Then run the offline qualification from the host.

The workspace operator is the trusted writer of the shared spool. Supply the digest from independently reviewed package evidence. The ad hoc seals verify the app and extension integrity and bundle identities. The spool relies on the operator and the isolated guest for receipt provenance.

```sh
python3 tools/supportos/qualify.py run "$dmg" "$reviewed_dmg_sha256" \
  --helper-cdhash "$reviewed_helper_cdhash"
```

For a fresh-boot gate, record a preflight boot UUID before shutting down the VM. Submit the command with `--different-boot "$earlier_boot_uuid"` and start the VM normally. The helper launches on GUI login and processes the staged job on its own. The host verifies the distinct boot UUID in the receipt. You can stage the request while the VM is stopped.

To qualify failure recovery on the same reviewed DMG, substitute `verify-recovery` for `run`. The host requires an intentional digest failure before any install, an intentional failure after registering and launching an isolated app, and then a complete successful job. The two negative receipts must show cleanup.

Each invocation returns the bounded JSON receipt path, protocol result and exit status. Lookup by job UUID under `completed/`. Retain the evidence directory with the receipt. A host wait that expires leaves the request and any eventual receipt available under its printed job UUID.

## Evidence and cleanup

- The job schema contains the UUID, protocol version, expected package digest and one of two fixed modes. The guest copies and hashes that DMG from a regular-file descriptor in private scratch space. It validates the disk image, read-only mounts, extracts and verifies the arm64 app and extension, records package identities, and registers the temporary copy without changing the default app.
- The guest proves that public IPv4 and IPv6 addresses have no applicable route and that bounded direct literal-address network probes fail, both before and after the positive qualification. An atomic receipt returned through the share proves the writable VirtioFS path survived isolation.
- Finder evidence includes app-closed cold and warm requests, rejected source, mixed diagrams and the four-slot limit, the aggregate budget, app-open rendering, controlled timeout, and the next successful request. Each case retains accessibility, a window screenshot, provider logs, and a receipt with the exact live provider identity and renderer versus desktop accessibility timing. The independent watchdog starts in its own session and acknowledges readiness before the helper pauses the exact verified provider. It checks the process lifetime again before resuming it.
- The installed application driver exercises the ordinary editor and native HTML export, and retains the generated HTML and static verification. Direct packaged WebKit evidence and exact edge assertions come from the hosted package lane.
- The helper cleans the temporary app and provider processes, registration, mount and local job files before reporting its result. It checks for interrupted requests on later launches. The LaunchAgent serializes jobs with a guest-local lock and handles one queue entry at a time. Logs and artifacts are capped at 48 MiB and 200 entries per job.

For diagnosis, consult `~/Library/Caches/com.markwriter.supportos-qualification/helper.log` in SupportOS. A pass requires the full receipt, cleanup, and all applicable cases. The preflight receipt establishes the GUI helper's identity and permission readiness.
