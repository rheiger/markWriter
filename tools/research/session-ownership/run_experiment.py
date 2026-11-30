#!/usr/bin/env python3
"""Run the #242 two-process APFS experiment and retain synthetic evidence."""

from contextlib import ExitStack
import ctypes
import json
import os
from pathlib import Path
import platform
import plistlib
import select
import shutil
import subprocess
import sys
import tempfile

from prototype import digest

WORKER = Path(__file__).with_name("prototype.py").resolve()


class Actor:
    def __init__(self, root, profile, restart=None):
        self.profile = root / "profiles" / profile
        if restart is None:
            self.profile.mkdir(mode=0o700)
        log_name = f"{restart}.log" if restart else "worker.log"
        self.log = (self.profile / log_name).open("xb")
        self.process = subprocess.Popen(
            [sys.executable, str(WORKER), str(root), profile],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log,
        )

    def __enter__(self):
        return self

    def __exit__(self, *_):
        try:
            self.stop()
        except subprocess.TimeoutExpired:
            self.kill()
        self.process.stdout.close()
        self.log.close()

    def stop(self):
        self.process.stdin.close()
        return self.process.wait(2)

    def kill(self):
        self.process.kill()
        self.process.wait(3)

    def send(self, action, **fields):
        self.process.stdin.write(json.dumps({"action": action, **fields}).encode() + b"\n")
        self.process.stdin.flush()

    def receive(self):
        if not select.select([self.process.stdout], [], [], 8)[0]:
            raise RuntimeError(f"Worker timed out, inspect {self.profile / 'worker.log'}")
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError(f"Worker stopped before response, inspect {self.profile / 'worker.log'}")
        return json.loads(line)

    def ask(self, action, **fields):
        self.send(action, **fields)
        return self.receive()


def prepare(root):
    root.mkdir(mode=0o700)
    for name in ("documents", "registry", "profiles"):
        (root / name).mkdir(mode=0o700)
    (root / "registry" / "guard").touch(mode=0o600)
    sentinel = root / "documents" / "Unrelated.md"
    sentinel.write_bytes(b"Unrelated synthetic sentinel\n")
    return sentinel


def marker_file(root, name):
    return root / "registry" / (digest(os.fsencode(name)) + ".marker")


def rewrite_marker(path, record):
    path.write_text(json.dumps(record))


def observe(actor, name, expected):
    result = actor.ask("inspect", name=name)
    assert result["state"] == expected, result
    return result


def check_state(actor, action, state, **fields):
    result = actor.ask(action, **fields)
    assert result["state"] == state, result
    return result


def variant(root, newline):
    sentinel = prepare(root)
    name = "Session.md"
    source = root / "documents" / name
    initial = newline.join(("# Session café ☃", "", "One hard break.  ", "No final newline")).encode()
    capture = initial.replace(b"One", b"Captured")
    draft = initial.replace(b"One", b"Newer")
    outside = initial.replace(b"One", b"Outside")
    source.write_bytes(initial)
    alias = source.with_name("Alias.md")
    alias.symlink_to(source.name)
    link = source.with_name("Hardlink.md")
    os.link(source, link)
    record_path = marker_file(root, name)
    results = {}
    with ExitStack() as stack:
        a = stack.enter_context(Actor(root, "a"))
        b = stack.enter_context(Actor(root, "b"))
        for actor in (a, b):
            actor.send("simultaneous-open", name=name)
        ready = [actor.receive()["ready"] for actor in (a, b)]
        assert ready == [a.process.pid, b.process.pid] and ready[0] != ready[1]
        (root / "release-race").touch(mode=0o600)
        opened = [(actor, actor.receive()) for actor in (a, b)]
        assert sorted(result["state"] for _, result in opened) == ["claimed", "live"], opened
        (owner, claimed), (peer, _) = sorted(opened, key=lambda pair: pair[1]["state"])
        marker = claimed["marker"]
        assert marker["pid"] == owner.process.pid
        record = record_path.read_bytes()
        same = check_state(owner, "open", "same-tab", name=name)
        assert same["document"] == marker["document"]
        aliases = {"symlink": observe(peer, alias.name, "live")["marker"]["token"],
                   "hardlink": observe(peer, link.name, "live")["marker"]["token"]}
        case_alias = source.with_name("session.md")
        if case_alias.exists():
            aliases["case"] = observe(peer, case_alias.name, "live")["marker"]["token"]
        assert set(aliases.values()) == {marker["token"]}
        results["race"] = {"worker_pids": ready, "winner": marker, "alias_tokens": aliases,
                           "same_tab": same["document"], "original": digest(initial)}

        assert check_state(peer, "open", "read-only", name=name, choice="read-only")["original"] == digest(initial)
        check_state(peer, "open", "cancelled", name=name, choice="cancel")
        assert peer.ask("cleanup", name=name, marker=marker) == {"removed": False}
        check_state(peer, "open", "editing-with-warning", name=name, choice="edit-anyway")
        peer.ask("checkpoint", text=outside.decode())
        assert record_path.read_bytes() == record and source.read_bytes() == initial

        owner.ask("checkpoint", text=capture.decode())
        owner.ask("checkpoint", text=draft.decode())
        saved = check_state(owner, "save", "saved", captured=capture.decode())
        assert saved == {"state": "saved", "original": digest(capture), "backup": digest(initial), "newer_draft": True}
        assert source.read_bytes() == capture
        assert link.read_bytes() == initial  # Atomic replacement leaves the hard link on the preimage inode.
        assert observe(peer, link.name, "live")["marker"] == marker
        check_state(peer, "save", "disk-conflict")
        assert not check_state(peer, "discard", "discarded")["released"]
        assert observe(peer, name, "live")["marker"] == marker
        moved = owner.ask("move", window="window-b")
        assert moved == {"window": "window-b", "document": marker["document"], "marker": marker}
        results["choices_save_move"] = {"read_only": digest(initial), "cancelled": True, "save": saved,
                                        "draft": digest(draft), "peer_save_refused": True,
                                        "peer_close_preserved_owner": True, "moved": moved}

        other_path = source.with_name("Other.md")
        other_path.write_bytes(initial)
        other = check_state(peer, "open", "claimed", name=other_path.name)["marker"]
        assert check_state(owner, "save_as", "destination-conflict", name=other_path.name)["owner"] == "live"
        assert other_path.read_bytes() == initial and observe(owner, other_path.name, "live")["marker"] == other
        failing_name = "Refused.md"
        check_state(owner, "save_as", "save-failed", name=failing_name, fail=True)
        assert not source.with_name(failing_name).exists()
        observe(peer, failing_name, "unclaimed")
        assert observe(peer, name, "live")["marker"] == marker
        check_state(peer, "discard", "discarded")

        owner.profile.chmod(0o500)
        try:
            rejected = check_state(owner, "checkpoint", "failed", text=outside.decode())
            assert "Permission denied" in rejected["error"]
        finally:
            owner.profile.chmod(0o700)
        owner.kill()
        restarted = stack.enter_context(Actor(root, owner.profile.name, restart="restart-one"))
        assert restarted.process.pid not in ready
        assert observe(restarted, name, "stale")["marker"] == marker
        recovered = check_state(restarted, "recover", "detached", name=name)
        assert (recovered["original"], recovered["baseline"], recovered["draft"], recovered["correspondence"]) == (
            digest(capture), digest(capture), digest(draft), "matches",
        )
        results["first_restart"] = {"pid": restarted.process.pid, "observed_stale": marker, "checkpoint_write_refused": True, **recovered}
        first_restart_pid = restarted.process.pid
        assert restarted.stop() == 0
        restarted = stack.enter_context(Actor(root, owner.profile.name, restart="restart-two"))
        assert restarted.process.pid not in (*ready, first_restart_pid)
        source.write_bytes(outside)
        changed = check_state(restarted, "recover", "detached", name=name)
        assert changed["original"] == digest(outside) and changed["correspondence"] == "different-or-missing"
        source.unlink()
        deleted = check_state(restarted, "recover", "detached", name=name)
        assert deleted["original"] is None and "original" in deleted["errors"]
        source.write_bytes(outside)
        replaced = check_state(restarted, "recover", "detached", name=name)
        assert replaced["original"] == digest(outside) and replaced["draft"] == digest(draft)
        assert source.read_bytes() == outside
        results["second_restart"] = {"pid": restarted.process.pid, "changed": changed,
                                      "deleted": deleted, "replaced": replaced}

        checkpoint = owner.profile / (marker["document"] + ".draft")
        baseline = checkpoint.with_suffix(".baseline")
        backup = checkpoint.with_suffix(".backup")
        initial_checkpoint = checkpoint.read_bytes()
        checkpoint.unlink()
        missing = check_state(restarted, "recover", "recovery-unavailable", name=name)
        assert "draft" in missing["errors"]
        checkpoint.write_bytes(b'{"bytes":"00","sha256":"wrong"}')
        corrupt = check_state(restarted, "recover", "recovery-unavailable", name=name)
        assert "digest mismatch" in corrupt["errors"]["draft"]
        checkpoint.write_bytes(initial_checkpoint)
        checkpoint.chmod(0)
        denied = check_state(restarted, "recover", "recovery-unavailable", name=name)
        assert "Permission denied" in denied["errors"]["draft"]
        checkpoint.chmod(0o600)
        baseline_bytes = baseline.read_bytes()
        baseline.unlink()
        incomplete = check_state(restarted, "recover", "detached", name=name)
        assert incomplete["baseline"] is None and incomplete["draft"] == digest(draft)
        assert incomplete["correspondence"] == "unknown"
        baseline.write_bytes(b"{malformed")
        damaged = check_state(restarted, "recover", "detached", name=name)
        assert damaged["draft"] == digest(draft) and "baseline" in damaged["errors"]
        baseline.write_bytes(baseline_bytes)
        results["evidence_failures"] = {"missing_draft": missing, "corrupt_draft": corrupt,
                                        "unreadable_draft": denied, "missing_baseline": incomplete,
                                        "corrupt_baseline": damaged}

        # Model PID reuse using a still-live PID with the dead owner's start evidence.
        assert owner.process.pid != peer.process.pid
        rewrite_marker(record_path, {**marker, "pid": peer.process.pid})
        observe(restarted, name, "stale")
        rewrite_marker(record_path, {**marker, "boot": "a9b7086e-4362-4d38-918a-63e37729acc3"})
        observe(restarted, name, "stale")
        unknown = {**marker, "host": "a7cba48b-b3ed-4799-a2ac-26dcae00a406"}
        rewrite_marker(record_path, unknown)
        observe(restarted, name, "unknown")
        check_state(restarted, "open", "read-only", name=name, choice="read-only")
        check_state(restarted, "open", "cancelled", name=name, choice="cancel")
        assert restarted.ask("cleanup", name=name, marker=unknown) == {"removed": False}
        check_state(restarted, "open", "editing-with-warning", name=name, choice="edit-anyway")
        restarted.ask("checkpoint", text=draft.decode())
        source.write_bytes(initial)
        check_state(restarted, "save", "disk-conflict")
        check_state(restarted, "discard", "discarded")
        assert record_path.is_file()
        rewrite_marker(record_path, marker)
        assert restarted.ask("cleanup", name=name, marker=marker) == {"removed": True}
        observe(restarted, name, "unclaimed")
        assert restarted.ask("cleanup", name=name, marker=marker) == {"removed": False}
        claim = check_state(peer, "open", "claimed", name=name)["marker"]
        assert restarted.ask("cleanup", name=name, marker=marker) == {"removed": False}
        assert observe(restarted, name, "live")["marker"] == claim
        results["cleanup"] = {"pid_reuse": "stale (substituted live PID)", "prior_boot": "stale (injected boot record)",
                              "foreign_host": "unknown", "idempotent": True, "replacement_survived": True}

        new_path = source.with_name("New.md")
        peer.ask("checkpoint", text=draft.decode())
        transfer = check_state(peer, "save_as", "saved-as", name=new_path.name)
        assert new_path.read_bytes() == draft and source.read_bytes() == initial
        observe(restarted, name, "unclaimed")
        assert observe(restarted, new_path.name, "live")["marker"] == transfer["marker"]
        peer.ask("checkpoint", text=outside.decode())
        discarded = check_state(peer, "discard", "discarded")
        assert discarded["released"] and backup.read_bytes() == initial
        assert peer.stop() == 0
        relaunched = stack.enter_context(Actor(root, peer.profile.name, restart="after-discard"))
        assert relaunched.process.pid not in (*ready, first_restart_pid, restarted.process.pid)
        observe(relaunched, new_path.name, "unclaimed")
        check_state(relaunched, "recover", "unclaimed", name=new_path.name)
        assert not (peer.profile / (claim["document"] + ".draft")).exists()
        assert checkpoint.read_bytes() == initial_checkpoint and backup.read_bytes() == initial
        results["save_as_discard"] = {"claimed_destination_refused": True, "failure_released_tentative": True,
                                       "transfer": transfer, "discarded": discarded,
                                       "restart_pid": relaunched.process.pid, "retained_preimage": digest(backup.read_bytes())}

        fresh = source.with_name("Storage.md")
        fresh.write_bytes(initial)
        registry = root / "registry"
        registry.chmod(0o500)
        try:
            check_state(relaunched, "open", "unknown", name=fresh.name)
        finally:
            registry.chmod(0o700)
        occupied = marker_file(root, fresh.name)
        occupied.write_bytes(b"unrecognized")
        occupied.chmod(0o600)
        check_state(relaunched, "open", "unknown", name=fresh.name)
        assert occupied.read_bytes() == b"unrecognized"
        occupied.unlink()
        occupied.symlink_to(sentinel)
        check_state(relaunched, "open", "unknown", name=fresh.name)
        assert occupied.is_symlink()
        occupied.unlink()
        interrupted = stack.enter_context(Actor(root, "interrupted"))
        interrupted.send("open", name=fresh.name, interrupt=True)
        assert interrupted.process.wait(3) == 71
        assert len(list(registry.glob(".stage-*"))) == 1
        observe(relaunched, fresh.name, "unclaimed")
        check_state(relaunched, "open", "claimed", name=fresh.name)
        check_state(relaunched, "discard", "discarded")
        assert sentinel.read_bytes() == b"Unrelated synthetic sentinel\n"
        results["storage"] = {"real_denied_marker_create": True, "occupied_record_preserved": True,
                              "symlink_survived": True, "interrupted_before_publish": True,
                              "retry_after_interruption": True, "sentinel": digest(sentinel.read_bytes())}
    return results


def clone_receipt(root):
    source = root / "clone-source"
    copied = root / "ordinary-copy"
    cloned = root / "apfs-clone"
    data = b"Seed for synthetic APFS copy\n" * 150_000
    source.write_bytes(data)
    shutil.copyfile(source, copied)
    clonefile = ctypes.CDLL(None, use_errno=True).clonefile
    clonefile.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
    clonefile.restype = ctypes.c_int
    status = clonefile(os.fsencode(source), os.fsencode(cloned), 0)
    result = {"sha256": digest(data), "ordinary_copy_exact": copied.read_bytes() == data}
    if status != 0:
        result["clone_error"] = os.strerror(ctypes.get_errno())
        return result
    assert cloned.read_bytes() == data
    result["allocated_blocks_reported"] = {p.name: p.stat().st_blocks for p in (source, copied, cloned)}
    with cloned.open("r+b") as stream:
        stream.write(b"Independent clone update")
    with copied.open("r+b") as stream:
        stream.write(b"Independent copy update")
    assert source.read_bytes() == data and copied.read_bytes() != cloned.read_bytes()
    assert clonefile(os.fsencode(source), os.fsencode(cloned), 0) != 0
    assert cloned.read_bytes().startswith(b"Independent clone update")
    result["clone_exact_independent_no_clobber"] = True
    return result


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    if sys.platform != "darwin" or platform.machine() != "arm64" or os.getuid() == 0:
        raise SystemExit("This experiment needs an ordinary arm64 macOS user with local APFS scratch")
    root = Path(tempfile.mkdtemp(prefix="markwriter-242-study-")).resolve()
    print(f"Prototype evidence directory: {root}", flush=True)
    device = subprocess.check_output(["df", "-P", str(root)], text=True).splitlines()[-1].split()[0]
    details = plistlib.loads(subprocess.check_output(["diskutil", "info", "-plist", device]))
    if details.get("FilesystemType") != "apfs":
        raise SystemExit("Only local APFS is qualified for this experiment")
    summary = {"surface": "research prototype in real separate processes", "os": platform.mac_ver()[0],
               "machine": platform.machine(), "filesystem": details["FilesystemType"],
               "LF": variant(root / "lf", "\n"), "CRLF": variant(root / "crlf", "\r\n"),
               "optional_copy": clone_receipt(root)}
    # The raw scoped records contain the local hardware UUID. Keep it out of the shareable summary.
    for name in ("LF", "CRLF"):
        receipt = summary[name]
        for record in (receipt["race"]["winner"], receipt["choices_save_move"]["moved"]["marker"],
                       receipt["first_restart"]["observed_stale"], receipt["save_as_discard"]["transfer"]["marker"]):
            record.pop("host", None)
    (root / "receipt.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
