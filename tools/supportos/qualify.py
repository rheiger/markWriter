#!/usr/bin/env python3
"""Submit the fixed SupportOS VM qualification request and await its evidence."""

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid

SPOOL_PARTS = ("release-assets", "pi-2.24", "supportos")
PACKAGE_LIMIT = 128 * 1024 * 1024
RECEIPT_LIMIT = 64 * 1024
HEX = re.compile(r"[a-f0-9]{64}")
CDHASH = re.compile(r"[a-f0-9]{40}")


def regular(path, limit):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        found = os.fstat(descriptor)
        if not stat.S_ISREG(found.st_mode) or not 0 < found.st_size <= limit:
            raise ValueError(f"Expected a bounded regular file at {path}")
        return os.fdopen(descriptor, "rb")
    except BaseException:
        os.close(descriptor)
        raise


def directory(path):
    path.mkdir(mode=0o700, exist_ok=True)
    if not stat.S_ISDIR(path.lstat().st_mode):
        raise ValueError(f"Expected a real spool directory at {path}")
    return path


def spool():
    common = subprocess.check_output(
        ["git", "-C", str(Path(__file__).resolve().parent), "rev-parse", "--path-format=absolute", "--git-common-dir"],
        text=True, timeout=5,
    ).strip()
    root = Path(common).parent
    for part in SPOOL_PARTS:
        root = directory(root / part)
    for child in ("incoming", "running", "completed"):
        directory(root / child)
    return root


def read_json(path):
    with regular(path, RECEIPT_LIMIT) as handle:
        data = handle.read(RECEIPT_LIMIT + 1)
    if len(data) > RECEIPT_LIMIT:
        raise ValueError(f"Oversized receipt at {path}")
    result = json.loads(data)
    if not isinstance(result, dict) or type(result.get("schemaVersion")) is not int or result["schemaVersion"] != 1:
        raise ValueError(f"Unexpected schema version at {path}")
    return result


def stage(root, source, digest, mode, negative=False):
    job_id = str(uuid.uuid4())
    temporary = Path(tempfile.mkdtemp(prefix=".stage-", dir=root / "incoming"))
    try:
        sha = hashlib.sha256()
        total = 0
        with regular(source, PACKAGE_LIMIT) as candidate, (temporary / "package.dmg").open("xb") as package:
            while data := candidate.read(64 * 1024):
                total += len(data)
                if total > PACKAGE_LIMIT:
                    raise ValueError("DMG grew beyond the supported size while staging")
                sha.update(data)
                package.write(data)
            package.flush()
            os.fsync(package.fileno())
        if sha.hexdigest() != digest:
            raise ValueError("Local DMG does not match the reviewed SHA-256")
        expected = "0" * 64 if negative else digest
        request = {"schemaVersion": 1, "jobId": job_id, "packageSha256": expected, "mode": mode}
        with (temporary / "request.json").open("x", encoding="utf-8") as handle:
            json.dump(request, handle)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        temporary.rename(root / "incoming" / job_id)
        return job_id, expected
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)


def wait_for_receipt(root, job_id, expected, mode, timeout, helper_hash, earlier_boot):
    completion = root / "completed" / job_id
    deadline = time.monotonic() + timeout
    saw_completion = False
    while time.monotonic() < deadline:
        try:
            if not stat.S_ISDIR(completion.lstat().st_mode):
                raise ValueError("Guest completion is not a directory")
            saw_completion = True
            result = read_json(completion / "result.json")
            break
        except FileNotFoundError:
            diagnostic = root / "running" / job_id / "publish-error.json"
            try:
                failed = read_json(diagnostic)
            except FileNotFoundError:
                time.sleep(0.5)
            else:
                if failed.get("jobId") == job_id and isinstance(failed.get("failureReason"), str):
                    raise ValueError(f"Guest could not publish the retained job {job_id}: {failed['failureReason']}")
                raise ValueError(f"Invalid guest publication diagnostic for {job_id}")
    else:
        if saw_completion:
            raise TimeoutError(f"SupportOS published {completion} without result.json within {timeout}s")
        raise TimeoutError(f"No bounded SupportOS receipt for {job_id} after {timeout}s. The published request remains available.")
    if (result.get("jobId") != job_id or result.get("expectedPackageSha256") != expected or
            result.get("mode") != mode or result.get("surface") != "offline-supportos" or
            type(result.get("passed")) is not bool or not isinstance(result.get("cleanup"), dict) or
            not isinstance(result.get("cases"), list) or
            result.get("helperCDHash") != helper_hash):
        raise ValueError(f"Receipt identity or result fields differ for {job_id}")
    try:
        boot = uuid.UUID(result.get("bootSession"))
    except (ValueError, TypeError, AttributeError) as error:
        raise ValueError(f"Receipt lacks a guest boot session ID for {job_id}") from error
    if earlier_boot is not None and boot == earlier_boot:
        raise ValueError(f"The SupportOS VM did not freshly boot for {job_id}")
    if result["passed"] and (result.get("packageSha256") != expected or
            result["cleanup"].get("passed") is not True or result.get("evidence") != "evidence"):
        raise ValueError(f"Successful receipt lacks exact package or cleanup evidence for {job_id}")
    print(completion / "result.json", flush=True)
    print(json.dumps(result, indent=2, sort_keys=True), flush=True)
    return result


def run_job(root, args, mode="qualify", negative=False):
    job_id, expected = stage(root, args.dmg, args.sha256, mode, negative=negative)
    print(f"Staged {job_id} ({'negative digest' if negative else mode}); waiting for SupportOS.", flush=True)
    return wait_for_receipt(root, job_id, expected, mode, args.timeout, args.helper_cdhash, args.different_boot)


def assert_negative(result, stage_name, package_digest):
    if (result["passed"] or result.get("failureStage") != stage_name or
            result.get("packageSha256") != package_digest or result["cleanup"].get("passed") is not True):
        raise ValueError(f"Expected a clean guest failure at {stage_name}")
    if stage_name == "synthetic-failure" and not any(
        isinstance(case, dict) and case.get("name") == "app-running-before-synthetic-failure"
        and case.get("passed") is True and type(case.get("pid")) is int and case["pid"] > 1
        for case in result["cases"]
    ):
        raise ValueError("Synthetic failure did not prove a verified installed app was running before cleanup")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    tasks = parser.add_subparsers(dest="task", required=True)
    preflight = tasks.add_parser("preflight", help="Read fresh helper identity, GUI permissions and guest boot session")
    preflight.add_argument("--helper-cdhash", required=True, help="Reviewed CDHash printed at helper build")
    for task, purpose in (
        ("run", "Submit the production qualification"),
        ("verify-recovery", "Require clean digest failure, clean synthetic failure, then full qualification"),
    ):
        sub = tasks.add_parser(task, help=purpose)
        sub.add_argument("dmg", type=Path)
        sub.add_argument("sha256", help="Independently reviewed SHA-256 for this exact DMG")
        sub.add_argument("--helper-cdhash", required=True, help="Reviewed CDHash printed at helper build")
        sub.add_argument("--different-boot", type=uuid.UUID, metavar="BOOT_UUID",
                         help="Require a guest boot UUID different from the supplied earlier session")
        sub.add_argument("--timeout", type=int, choices=range(30, 901), metavar="30..900", default=720,
                         help="Maximum seconds to wait for each receipt (default: 720)")
    args = parser.parse_args()
    if not CDHASH.fullmatch(args.helper_cdhash):
        parser.error("expected a 40-character lowercase hex helper CDHash")
    root = spool()
    if args.task == "preflight":
        result = read_json(root / "preflight.json")
        print(json.dumps(result, indent=2, sort_keys=True))
        try:
            stamp = datetime.fromisoformat(result["updatedAt"].replace("Z", "+00:00"))
            boot = uuid.UUID(result["bootSession"])
            age = (datetime.now(timezone.utc) - stamp).total_seconds()
        except (KeyError, TypeError, AttributeError, ValueError) as error:
            raise ValueError("Guest preflight lacks a valid time or boot session") from error
        if result.get("helperCDHash") != args.helper_cdhash or not -15 <= age <= 45:
            raise ValueError(f"Preflight is from a different helper build or is stale for boot {boot}")
        return 0 if all(result.get(grant) is True for grant in ("accessibility", "eventPosting", "screenRecording")) else 1
    if not HEX.fullmatch(args.sha256):
        parser.error("expected a 64-character lowercase hex SHA-256")
    if args.task == "verify-recovery":
        assert_negative(run_job(root, args, negative=True), "digest", args.sha256)
        assert_negative(run_job(root, args, mode="fail-after-install"), "synthetic-failure", args.sha256)
    return 0 if run_job(root, args)["passed"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
