#!/usr/bin/env python3
"""Exercise ordinary Launch Services routing in a verified, disposable app copy."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor

BASELINE_DMG = "165c359dfa401626e846588b2ceedd27c9922b16f9bc4913e6a2ae33cc3821bd"
BASELINE_APP = "7292564ff7301e3264b19ec048e2e4baa91981a8d52108828d4bfe1c6518d324"
FIXTURE = "# Session café\n\nSame file.  \nSecond line ☃".encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(*args, timeout=15, expected_code=0):
    try:
        result = subprocess.run(
            args, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
        )
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(f"{args[0]} timed out after {timeout} seconds") from error
    if result.returncode != expected_code:
        raise RuntimeError(f"{args[0]} failed ({result.returncode}): {result.stdout.strip()}")
    return result.stdout.strip()


def wait_for(description, condition):
    deadline = time.monotonic() + 14
    while time.monotonic() < deadline:
        result = condition()
        if result:
            return result
        time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {description}")


def documents(profile):
    workspace = profile / "workspace.json"
    try:
        value = json.loads(workspace.read_text())
    except FileNotFoundError:
        return []
    return value["documents"]


def owned_processes(executable):
    return {
        int(fields[0])
        for line in run("ps", "-Ao", "pid=,command=").splitlines()
        if (fields := line.split(maxsplit=1))
        and len(fields) == 2
        and fields[1] == str(executable)
    }


def identity(pid):
    return {"pid": pid, "started": run("ps", "-p", str(pid), "-o", "lstart=")}


def main():
    if not __debug__:
        raise SystemExit("Run with assertions enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dmg", type=Path)
    args = parser.parse_args()
    if digest(args.dmg.read_bytes()) != BASELINE_DMG:
        raise SystemExit("DMG differs from the recorded v2.27.3 public package")
    root = Path(tempfile.mkdtemp(prefix="markwriter-242-native-")).resolve()
    print(f"Native evidence directory: {root}", flush=True)
    mount = root / "mount"
    mount.mkdir()
    app = root / "MarkWriter.app"
    executable = app / "Contents/MacOS/markwriter"
    dmg = root / args.dmg.name
    shutil.copyfile(args.dmg, dmg)
    run("hdiutil", "attach", str(dmg), "-nobrowse", "-readonly", "-mountpoint", str(mount), timeout=45)
    try:
        run("ditto", str(mount / app.name), str(app))
    finally:
        run("hdiutil", "detach", str(mount), timeout=30)
    run("codesign", "--verify", "--deep", "--strict", str(app), timeout=30)
    assert digest(executable.read_bytes()) == BASELINE_APP
    assert run("lipo", "-archs", str(executable)) == "arm64"
    opener = root / "open-document"
    run("xcrun", "swiftc", str(Path(__file__).with_name("open_document_macos.swift").resolve()), "-o", str(opener), timeout=60)
    run(str(opener), "check-clear")
    fixture = root / "Shared.md"
    another = root / "Forwarded.md"
    fixture.write_bytes(FIXTURE)
    another.write_bytes(b"# Forwarded to existing owner\n")
    first, second, third = [root / label for label in ("forwarding", "process-a", "process-b")]
    for profile in (first, second, third):
        profile.mkdir(mode=0o700)
        (profile / "preferences.json").write_text(json.dumps({
            "version": 1, "config": {"automaticUpdateChecks": False},
        }))

    def warm_open(pid, source):
        run(str(opener), "warm", str(pid), str(executable), str(source), str(first), timeout=8)

    def stop():
        pids = owned_processes(executable)
        for pid in pids:
            os.kill(pid, signal.SIGTERM)
        wait_for("owned app copies to exit", lambda: not owned_processes(executable))

    def find(profile, source):
        return next((doc for doc in documents(profile) if doc.get("path") == str(source)), None)

    try:
        run("open", "-n", "-a", str(app), "--env", f"MARKWRITER_PROFILE_DIR={first}")
        wait_for("first workspace", lambda: documents(first))
        [single_pid] = owned_processes(executable)
        warm_open(single_pid, fixture)
        original = wait_for("first profile's opened fixture", lambda: find(first, fixture))
        warm_open(single_pid, another)
        wait_for("forwarded file in the same profile", lambda: find(first, another))
        warm_open(single_pid, fixture)
        time.sleep(1)
        assert owned_processes(executable) == {single_pid}
        assert [doc["id"] for doc in documents(first) if doc.get("path") == str(fixture)] == [original["id"]]
        named = [doc for doc in documents(first) if doc.get("path")]
        assert len(named) == 2
        active = json.loads((first / "workspace.json").read_text())["activeId"]
        assert active == original["id"]
        forwarded = {"owner": identity(single_pid), "reopened_same_tab_id": original["id"], "named_tabs": len(named)}
        stop()

        trials = {}
        for label, data in (("LF", FIXTURE), ("CRLF", FIXTURE.replace(b"\n", b"\r\n"))):
            fixture.write_bytes(data)
            if label == "CRLF":
                second, third = [root / ("crlf-" + profile.name) for profile in (second, third)]
                for profile in (second, third):
                    profile.mkdir(mode=0o700)
                    shutil.copyfile(first / "preferences.json", profile / "preferences.json")
            profiles = (second, third)
            processes = []
            for profile in profiles:
                with (profile / "app.log").open("wb") as output:
                    process = subprocess.Popen(
                        [str(executable)], cwd=root,
                        env={**os.environ, "MARKWRITER_PROFILE_DIR": str(profile)},
                        stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                    )
                processes.append(process)
            for profile in profiles:
                wait_for(f"{profile.name} workspace ready", lambda: documents(profile))
            pids = {process.pid for process in processes}
            assert len(pids) == 2 and owned_processes(executable) == pids
            if label == "LF":
                preflight_refusal = run(str(opener), "check-clear", expected_code=2)
                warm_refusal = run(
                    str(opener), "warm", str(processes[0].pid), str(executable), str(another), str(profiles[0]),
                    timeout=8, expected_code=2,
                )
                assert "Close other running MarkWriter instances" in preflight_refusal
                assert "only running MarkWriter instance" in warm_refusal
            barrier = threading.Barrier(2)

            def simultaneous(process):
                barrier.wait(timeout=4)
                start = time.monotonic_ns()
                run(str(opener), "targeted", str(process.pid), str(executable), str(fixture), timeout=8)
                return start

            with ThreadPoolExecutor(max_workers=2) as pool:
                opens = list(pool.map(simultaneous, processes))
            opened = [wait_for(f"{profile.name} to open shared file", lambda: find(profile, fixture))
                      for profile in profiles]
            assert all(not find(profile, another) for profile in profiles)
            assert opened[0]["id"] != opened[1]["id"]
            assert all(doc["savedContent"].encode() == doc["content"].encode() == data for doc in opened)
            observations = [
                {"profile": profile.name, **identity(process.pid), "tab": doc["id"],
                 "baseline_sha256": digest(doc["savedContent"].encode())}
                for profile, process, doc in zip(profiles, processes, opened)
            ]
            assert fixture.read_bytes() == data
            trials[label] = {"profiles": observations, "open_call_spread_ns": max(opens) - min(opens),
                             "original_sha256": digest(data)}
            stop()
            for process in processes:
                process.wait(timeout=3)
        result = {
            "surface": "actual desktop, public app from the verified DMG copied to private scratch",
            "os": run("sw_vers", "-productVersion"),
            "build": run("sw_vers", "-buildVersion"),
            "boot": run("sysctl", "-n", "kern.bootsessionuuid"),
            "dmg_sha256": BASELINE_DMG,
            "app_executable_sha256": BASELINE_APP,
            "forwarding": forwarded,
            "busy_desktop_preflight_and_warm_open_refused": True,
            "simultaneous": trials,
        }
        (root / "receipt.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result, indent=2))
    finally:
        stop()


if __name__ == "__main__":
    main()
