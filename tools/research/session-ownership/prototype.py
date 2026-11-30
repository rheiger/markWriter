#!/usr/bin/env python3
"""APFS session-marker experiment for synthetic files in an owned test directory."""

from contextlib import contextmanager
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
import uuid

LIMIT = 64 * 1024
PROFILE = re.compile(r"[a-z][a-z0-9-]{0,31}\Z")
TOKEN = re.compile(r"[0-9a-f]{32}\Z")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def bounded_read(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            raise ValueError("Unsafe record")
        data = stream.read(LIMIT + 1)
        if len(data) > LIMIT:
            raise ValueError("Record exceeds experiment limit")
        return data


def staged_bytes(directory, data):
    fd, temp = tempfile.mkstemp(dir=directory, prefix=".stage-")
    with os.fdopen(fd, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    return Path(temp)


def replace_bytes(path, data):
    temp = staged_bytes(path.parent, data)
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def check_private_directory(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Unsafe experiment directory")


def physical(path):
    try:
        info = path.stat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Synthetic document is not regular")
    return [info.st_dev, info.st_ino, int(info.st_birthtime * 1_000_000)]


class ProcessBSDInfo(ctypes.Structure):
    # Darwin arm64 SDK sys/proc_info.h, PROC_PIDTBSDINFO.
    _fields_ = [
        ("prefix", ctypes.c_uint32 * 12),
        ("comm", ctypes.c_char * 16),
        ("name", ctypes.c_char * 32),
        ("suffix", ctypes.c_uint32 * 6),
        ("seconds", ctypes.c_uint64),
        ("microseconds", ctypes.c_uint64),
    ]


def process_start(pid):
    """Return a process start observation or fail as unverifiable."""
    proc_pidinfo = ctypes.CDLL("/usr/lib/libproc.dylib", use_errno=True).proc_pidinfo
    proc_pidinfo.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_int]
    proc_pidinfo.restype = ctypes.c_int
    info = ProcessBSDInfo()
    count = proc_pidinfo(pid, 3, 0, ctypes.byref(info), ctypes.sizeof(info))
    if count == ctypes.sizeof(info) and info.prefix[3] == pid and info.prefix[5] == os.getuid():
        return f"{info.seconds}.{info.microseconds:06}"
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return None
    raise ValueError("Process identity unavailable")


class Registry:
    def __init__(self, root):
        self.root = root
        self.directory = root / "registry"
        self.documents = root / "documents"
        for directory in (root, self.directory, self.documents, root / "profiles"):
            check_private_directory(directory)
        self.boot = subprocess.check_output(
            ["/usr/sbin/sysctl", "-n", "kern.bootsessionuuid"], text=True
        ).strip()
        uuid.UUID(self.boot)
        self.host = next(
            line.split('"')[3]
            for line in subprocess.check_output(
                ["/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice"], text=True
            ).splitlines() if '"IOPlatformUUID"' in line
        )
        self.pid = os.getpid()
        self.start = process_start(self.pid)
        if self.start is None:
            raise ValueError("The experiment could not establish its own process identity")

    def slot(self, name):
        if not name or Path(name).name != name:
            raise ValueError("Only fixture basenames are accepted")
        slot = (self.documents / name).resolve()
        if slot.parent != self.documents:
            raise ValueError("Fixture resolves outside the experiment")
        return slot

    @contextmanager
    def guard(self):
        check_private_directory(self.directory)
        path = self.directory / "guard"
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o077 or info.st_uid != os.getuid():
                raise ValueError("Unsafe mutation guard")
            deadline = time.monotonic() + 2
            while True:
                try:
                    fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise ValueError("Mutation guard is busy")
                    time.sleep(0.02)
            if not os.path.samestat(info, path.lstat()):
                raise ValueError("Mutation guard changed")
            yield

    def marker_path(self, slot):
        return self.directory / (digest(os.fsencode(slot.name)) + ".marker")

    def record(self, path):
        info = path.lstat()
        if info.st_mode & 0o077:
            raise ValueError("Marker is accessible outside its owner account")
        record = json.loads(bounded_read(path))
        schema = {
            "version": int, "name": str, "file": (list, type(None)), "host": str,
            "boot": str, "pid": int, "start": str, "token": str, "profile": str, "document": str,
        }
        if (not isinstance(record, dict) or record.keys() != schema.keys()
                or any(not isinstance(record[key], kind) for key, kind in schema.items())):
            raise ValueError("Invalid marker schema")
        if (record["version"] != 1 or not TOKEN.fullmatch(record["token"]) or record["pid"] <= 0
                or not PROFILE.fullmatch(record["profile"]) or not TOKEN.fullmatch(record["document"])
                or not re.fullmatch(r"\d+\.\d{6}", record["start"])
                or (record["file"] is not None and (
                    len(record["file"]) != 3 or any(type(value) is not int for value in record["file"])
                )) or self.marker_path(self.slot(record["name"])) != path):
            raise ValueError("Invalid marker fields")
        uuid.UUID(record["host"])
        uuid.UUID(record["boot"])
        return record

    def classify(self, record):
        if record["host"] != self.host:
            return "unknown"
        if record["boot"] != self.boot:
            return "stale"
        try:
            return "live" if process_start(record["pid"]) == record["start"] else "stale"
        except (OSError, ValueError):
            return "unknown"

    def lookup(self, slot):
        requested = physical(slot)
        matches = []
        for index, path in enumerate(self.directory.glob("*.marker")):
            if index >= 64:
                raise ValueError("Registry scan exceeds experiment limit")
            record = self.record(path)
            original_slot = self.slot(record["name"])
            same_identity = requested is not None and requested in (record["file"], physical(original_slot))
            if slot == original_slot or same_identity:
                matches.append(record)
        if len(matches) > 1:
            raise ValueError("Several markers match this fixture")
        return matches[0] if matches else None

    def inspect(self, slot):
        try:
            with self.guard():
                record = self.lookup(slot)
                if record:
                    return {"state": self.classify(record), "marker": record}
                return {"state": "unclaimed"}
        except (OSError, ValueError) as error:
            return {"state": "unknown", "error": str(error)}

    def claim(self, slot, profile, document, interrupt=False):
        try:
            with self.guard():
                record = self.lookup(slot)
                if record:
                    return {"state": self.classify(record), "marker": record}
                record = {
                    "version": 1, "name": slot.name, "file": physical(slot),
                    "host": self.host, "boot": self.boot, "pid": self.pid, "start": self.start,
                    "token": uuid.uuid4().hex, "profile": profile, "document": document,
                }
                temp = staged_bytes(self.directory, json.dumps(record).encode())
                if interrupt:
                    os._exit(71)
                try:
                    os.link(temp, self.marker_path(slot))
                finally:
                    temp.unlink()
                return {"state": "claimed", "marker": record}
        except (OSError, ValueError) as error:
            return {"state": "unknown", "error": str(error)}

    def remove(self, slot, observed, *, stale):
        try:
            with self.guard():
                current = self.lookup(slot)
                if not observed or current != observed:
                    return False
                owner = current["pid"] == self.pid and current["start"] == self.start
                if not (self.classify(current) == "stale" if stale else owner):
                    return False
                self.marker_path(self.slot(current["name"])).unlink()
                return True
        except (OSError, ValueError):
            return False

    def files(self, profile, document):
        if not PROFILE.fullmatch(profile) or not TOKEN.fullmatch(document):
            raise ValueError("Invalid checkpoint reference")
        directory = self.root / "profiles" / profile
        check_private_directory(directory)
        return directory / document


def evidence(path):
    record = json.loads(bounded_read(path))
    data = bytes.fromhex(record["bytes"])
    if digest(data) != record["sha256"]:
        raise ValueError("Checkpoint digest mismatch")
    return data


def write_evidence(path, data):
    replace_bytes(path, json.dumps({"bytes": data.hex(), "sha256": digest(data)}).encode())


class Session:
    def __init__(self, registry, profile):
        self.registry = registry
        self.profile = profile
        self.document = uuid.uuid4().hex
        self.prefix = registry.files(profile, self.document)
        self.slot = None
        self.marker = None
        self.view = None
        self.revision = 0
        self.current = None

    def open(self, name, choice="ordinary", interrupt=False):
        slot = self.registry.slot(name)
        if self.slot == slot and self.marker:
            return {"state": "same-tab", "document": self.document}
        if self.slot is not None:
            raise ValueError("Experiment worker already has a document")
        if choice == "cancel":
            return {"state": "cancelled"}
        if choice == "read-only":
            return {"state": "read-only", "original": digest(bounded_read(slot))}
        observed = self.registry.inspect(slot)
        if choice == "edit-anyway":
            if observed["state"] != "live" and observed["state"] != "unknown":
                return observed
            marker = None
        else:
            observed = self.registry.claim(slot, self.profile, self.document, interrupt)
            if observed["state"] != "claimed":
                return observed
            marker = observed["marker"]
        try:
            initial = bounded_read(slot)
            write_evidence(self.prefix.with_suffix(".baseline"), initial)
        except (OSError, ValueError) as error:
            if marker:
                self.registry.remove(slot, marker, stale=False)
            return {"state": "unknown", "error": str(error)}
        self.slot, self.marker, self.current = slot, marker, initial
        self.view = "window-a"
        return {**observed, "state": "claimed" if marker else "editing-with-warning",
                "baseline": digest(initial), "document": self.document}

    def checkpoint(self, text):
        self.revision += 1
        self.current = text.encode()
        write_evidence(self.prefix.with_suffix(".draft"), self.current)
        return {"draft": digest(self.current), "revision": self.revision, "window": self.view}

    def recover(self, name):
        slot = self.registry.slot(name)
        observed = self.registry.inspect(slot)
        if observed["state"] != "stale":
            return observed
        marker = observed["marker"]
        result = {"state": "detached", "baseline": None, "draft": None, "original": None, "errors": {}}

        def recorded(kind):
            prefix = self.registry.files(marker["profile"], marker["document"])
            return evidence(prefix.with_suffix("." + kind))

        for key, read in (
            ("baseline", lambda: recorded("baseline")),
            ("draft", lambda: recorded("draft")),
            ("original", lambda: bounded_read(slot)),
        ):
            try:
                result[key] = digest(read())
            except (OSError, ValueError, KeyError, TypeError) as error:
                result["errors"][key] = str(error)
        result["correspondence"] = (
            "unknown" if not result["baseline"] else
            "matches" if result["baseline"] == result["original"] else "different-or-missing"
        )
        if not result["draft"]:
            result["state"] = "recovery-unavailable"
        return result

    def save(self, captured=None):
        expected = evidence(self.prefix.with_suffix(".baseline"))
        if self.current is None or self.slot is None:
            raise ValueError("No owned or bypass document")
        if bounded_read(self.slot) != expected:
            return {"state": "disk-conflict"}
        content = self.current if captured is None else captured.encode()
        if content == expected:
            return {"state": "unchanged"}
        observed = physical(self.slot)
        preimage = staged_bytes(self.prefix.parent, expected)
        staged = None
        committed = False
        result = {"state": "saved", "original": digest(content), "backup": None,
                  "newer_draft": self.current != content}
        try:
            staged = staged_bytes(self.slot.parent, content)
            if bounded_read(self.slot) != expected or physical(self.slot) != observed:
                return {"state": "disk-conflict"}
            os.replace(staged, self.slot)
            committed = True
            os.replace(preimage, self.prefix.with_suffix(".backup"))
            result["backup"] = digest(expected)
            write_evidence(self.prefix.with_suffix(".baseline"), content)
        except OSError as error:
            if not committed:
                raise
            return {**result, "state": "saved-with-maintenance-error", "error": str(error)}
        finally:
            if staged:
                staged.unlink(missing_ok=True)
            if not committed:
                preimage.unlink(missing_ok=True)
        return result

    def save_as(self, name, fail=False):
        if self.current is None or self.slot is None:
            raise ValueError("No source document")
        destination = self.registry.slot(name)
        claimed = self.registry.claim(destination, self.profile, self.document)
        if claimed["state"] != "claimed":
            return {"state": "destination-conflict", "owner": claimed["state"]}
        token = claimed["marker"]
        temp = None
        try:
            if fail:
                raise PermissionError("Synthetic failure after destination reservation")
            temp = staged_bytes(destination.parent, self.current)
            os.link(temp, destination)
        except OSError as error:
            self.registry.remove(destination, token, stale=False)
            return {"state": "save-failed", "error": str(error)}
        finally:
            if temp:
                temp.unlink()
        if self.marker:
            self.registry.remove(self.slot, self.marker, stale=False)
        self.slot, self.marker = destination, token
        write_evidence(self.prefix.with_suffix(".baseline"), self.current)
        return {"state": "saved-as", "original": digest(self.current), "marker": token}

    def discard(self):
        self.prefix.with_suffix(".draft").unlink(missing_ok=True)
        released = bool(self.marker and self.registry.remove(self.slot, self.marker, stale=False))
        self.slot = self.marker = self.current = None
        return {"state": "discarded", "released": released}


def worker(root, profile):
    registry = Registry(root)
    session = Session(registry, profile)
    for line in sys.stdin:
        request = json.loads(line)
        action = request.pop("action")
        method = {
            "open": session.open, "checkpoint": session.checkpoint, "save": session.save,
            "save_as": session.save_as, "recover": session.recover, "discard": session.discard,
        }.get(action)
        try:
            if action == "simultaneous-open":
                print(json.dumps({"ready": registry.pid}), flush=True)
                deadline = time.monotonic() + 5
                while not (root / "release-race").is_file():
                    if time.monotonic() >= deadline:
                        raise ValueError("Barrier was not released")
                    time.sleep(0.002)
                result = session.open(**request)
            elif method:
                result = method(**request)
            elif action == "inspect":
                result = registry.inspect(registry.slot(request["name"]))
            elif action == "cleanup":
                result = {"removed": registry.remove(registry.slot(request["name"]), request["marker"], stale=True)}
            elif action == "move":
                session.view = request["window"] if session.slot else None
                result = {"window": session.view, "document": session.document, "marker": session.marker}
            else:
                raise ValueError("Unknown experiment command")
        except (OSError, ValueError, TypeError, KeyError) as error:
            result = {"state": "failed", "error": str(error)}
        print(json.dumps(result), flush=True)


if __name__ == "__main__":
    if sys.platform != "darwin" or os.uname().machine != "arm64" or len(sys.argv) != 3:
        raise SystemExit("Use run_experiment.py on arm64 macOS")
    worker(Path(sys.argv[1]), sys.argv[2])
