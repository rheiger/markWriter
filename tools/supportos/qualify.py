#!/usr/bin/env python3
"""Run the reviewed arm64 MarkWriter DMG in an isolated SupportOS VM."""

import argparse
from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import uuid

TOOL = Path(__file__).resolve().parent
UTM = Path("/Applications/UTM.app")
PACKAGE_LIMIT = 128 * 1024 * 1024
RECEIPT_LIMIT = 64 * 1024
EVIDENCE_LIMIT = 48 * 1024 * 1024
EVIDENCE_ENTRIES = 200
PNG_LIMIT = 8 * 1024 * 1024
HEX = re.compile(r"[a-f0-9]{64}")
REVISION = re.compile(r"[a-f0-9]{40}")
VERSION = re.compile(r"[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}")
RUN_ID = re.compile(r"[0-9]{1,20}")
FINDER_CASES = (
    "closed-cold", "closed-warm-reverse", "rejected-source", "mixed-and-four-slots",
    "aggregate-limit", "app-open", "controlled-timeout", "next-request",
)
FIXTURE_HASHES = {
    "installed.input.md": "20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e",
    "installed.expected.md": "fe57f096853824ce40ea42ac1883bfa2371e6b8ed26e3a175278d0a615db594e",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def regular(path, limit, *, allow_empty=False, dir_fd=None):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dir_fd)
    try:
        found = os.fstat(descriptor)
        require(stat.S_ISREG(found.st_mode) and (allow_empty or found.st_size > 0) and found.st_size <= limit,
                f"Expected a bounded regular file at {path}")
        return os.fdopen(descriptor, "rb")
    except BaseException:
        os.close(descriptor)
        raise


def read_bytes(path, limit, *, dir_fd=None):
    with regular(path, limit, dir_fd=dir_fd) as handle:
        data = handle.read(limit + 1)
    require(0 < len(data) <= limit, f"File length out of bounds at {path}")
    return data


def read_json(path, *, dir_fd=None):
    result = json.loads(read_bytes(path, RECEIPT_LIMIT, dir_fd=dir_fd))
    require(isinstance(result, dict) and type(result.get("schemaVersion")) is int and result["schemaVersion"] == 1,
            f"Unexpected schema version at {path}")
    return result


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def directory(path):
    path.mkdir(mode=0o700, exist_ok=True)
    require(path.is_dir() and path == path.resolve(), f"Expected a real directory at {path}")
    return path


def canonical_uuid(value):
    try:
        return isinstance(value, str) and str(uuid.UUID(value)) == value
    except ValueError:
        return False


def command(*arguments, timeout=15, check=True):
    result = subprocess.run(arguments, text=True, capture_output=True, timeout=timeout, check=False)
    if check and result.returncode:
        raise ValueError(f"{Path(arguments[0]).name} exited {result.returncode}: {result.stderr.strip()[-1600:]}")
    return result


class Guest:
    def __init__(self, args):
        require(platform.system() == "Darwin" and platform.machine() == "arm64",
                "SupportOS qualification requires an arm64 macOS host")
        self.vm_id = str(args.vm_uuid).upper()
        self.name = args.vm_name
        self.spool = args.spool.absolute()
        require(self.spool.name == "MarkWriterSupportOS" and self.spool.is_dir() and
                self.spool.resolve() == self.spool, "Use the dedicated MarkWriterSupportOS directory")
        with (UTM / "Contents/Info.plist").open("rb") as file:
            info = plistlib.load(file)
        self.version = info["CFBundleShortVersionString"]
        self.build = info["CFBundleVersion"]
        require(VERSION.fullmatch(self.version) and tuple(map(int, self.version.split("."))) >= (5, 0, 9) and
                (self.version != "5.0.9" or int(self.build) >= 132),
                "Install stable UTM v5.0.9-2 (build 132) or later")
        inspected = Path(self.send("inspect").stdout.strip()).resolve(strict=True)
        require(inspected == self.spool, f"UTM registry shares {inspected}, expected {self.spool}")

    def send(self, action, *arguments, timeout=15, check=True):
        return command("/usr/bin/osascript", TOOL / "utm.applescript", action, self.vm_id, self.name,
                       *arguments, timeout=timeout, check=check)

    def state(self, timeout=15):
        return self.send("status", timeout=timeout).stdout.strip()

    def start(self):
        require(self.state() == "stopped", "Qualification requires the dedicated VM to be powered off")
        command(UTM / "Contents/MacOS/utmctl", "start", self.vm_id, timeout=25)

    def capture(self, path, timeout=15):
        require(not path.exists(), f"Capture target already exists: {path}")
        self.send("capture", path, timeout=timeout)
        data = read_bytes(path, PNG_LIMIT)
        require(len(data) >= 33 and data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"),
                "UTM did not return a PNG")
        width, height = struct.unpack(">II", data[16:24])
        require(320 <= width <= 8192 and 240 <= height <= 8192 and width * height <= 24_000_000,
                "UTM display dimensions exceed the evidence bounds")
        return data

    def stop(self, evidence, guard, report):
        started = time.monotonic()
        limit = 50
        deadline = started + limit
        requested = confirmation_sent = False
        attempts = report["shutdownCaptureAttempts"] = []
        report["shutdownTimeoutSeconds"] = limit

        def time_left(cap):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Graceful shutdown deadline expired")
            return min(cap, remaining)

        while time.monotonic() < deadline:
            try:
                state = self.state(timeout=time_left(12))
                report["lastVMState"] = state
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                report["shutdownStatusError"] = str(error)
                break
            if state == "stopped":
                report.update(stopped=True, shutdownRequested=requested)
                return
            if state == "started" and not requested:
                requested = True
                report["shutdownRequested"] = True
                try:
                    self.send("power", timeout=time_left(12))
                except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                    report["shutdownPowerError"] = str(error)
            elif state == "started" and not confirmation_sent and len(attempts) < 8:
                image = evidence / f"shutdown-{len(attempts) + 1}.png"
                attempt = {"frame": image.name}
                attempts.append(attempt)
                try:
                    frame = self.capture(image, timeout=time_left(12))
                    result = command(guard, image, timeout=time_left(4), check=False)
                    require(result.returncode == 0, result.stderr.strip()[-1000:] or
                            f"Shutdown dialog recognizer exited {result.returncode}")
                    coords = result.stdout.split()
                    require(len(coords) == 2 and all(c.isdecimal() for c in coords), "Invalid shutdown coordinates")
                    width, height = struct.unpack(">II", frame[16:24])
                    x, y = map(int, coords)
                    require(0 <= x < width and 0 <= y < height, "Shutdown confirmation is outside the captured display")
                    confirmation_sent = True
                    self.send("confirm-power", *coords, timeout=time_left(12))
                    report["shutdownDialogConfirmed"] = True
                except (ValueError, OSError, subprocess.TimeoutExpired) as error:
                    attempt["error"] = str(error)
                finally:
                    attempt["elapsedSeconds"] = round(time.monotonic() - started, 2)
            time.sleep(max(0, min(1, deadline - time.monotonic())))
        raise TimeoutError(f"SupportOS did not reach stopped within the {limit}s graceful shutdown window")


@contextmanager
def host_lock(spool):
    fd = os.open(spool / ".host.lock", os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_RDWR, 0o600)
    try:
        require(stat.S_ISREG(os.fstat(fd).st_mode), "Host lock must be a regular file")
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("A host invocation already owns the qualification spool") from error
        yield
    finally:
        os.close(fd)


def package_manifest(path, source, dmg):
    try:
        manifest = read_json(path)
        asset = manifest["asset"]
        binary = manifest["binaryInspection"]
        version = manifest["version"]
        run = manifest["buildRun"]
        signing = manifest["signing"]
        require(manifest["product"] == "MarkWriter" and manifest["platform"] == "macos-arm64" and
                manifest["architecture"] == "arm64" and manifest["source"] == source and
                VERSION.fullmatch(version) and RUN_ID.fullmatch(run) and
                manifest["buildUrl"] == f"https://github.com/rheiger/markWriter/actions/runs/{run}" and
                asset["name"] == dmg.name == f"MarkWriter-{version}-macos-arm64.dmg" and
                type(asset["size"]) is int and 0 < asset["size"] <= PACKAGE_LIMIT and
                HEX.fullmatch(asset["sha256"]) and binary["format"] == "Mach-O" and
                binary["architecture"] == "arm64" and HEX.fullmatch(binary["sha256"]) and
                signing["status"] == "ad-hoc" and signing["strictVerified"] is True and signing["sealed"] is True and
                signing["trusted"] is False and signing["notarized"] is False and
                manifest["acceptance"]["passed"] is True and
                manifest["acceptance"]["packageSha256"] == asset["sha256"],
                "Manifest does not identify the exact reviewed hosted macOS package")
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError("Invalid hosted package manifest") from error
    return manifest


def load_fixtures(root):
    fixtures = {name: read_bytes(root / name, 4096) for name in FIXTURE_HASHES}
    require(all(hashlib.sha256(data).hexdigest() == FIXTURE_HASHES[name] for name, data in fixtures.items()),
            "The source-fidelity files differ from the approved fixture")
    return fixtures


def copy_verified_package(dmg, output, asset):
    total = 0
    digest = hashlib.sha256()
    with regular(dmg, PACKAGE_LIMIT) as source, output.open("xb") as destination:
        while data := source.read(64 * 1024):
            total += len(data)
            require(total <= asset["size"], "Package exceeded the reviewed size")
            digest.update(data)
            destination.write(data)
        destination.flush()
        os.fsync(destination.fileno())
    require(total == asset["size"] and digest.hexdigest() == asset["sha256"],
            "Local DMG does not match the reviewed hosted manifest")


def stage(spool, package, manifest, fixtures, args, mode, negative):
    job_id = str(uuid.uuid4())
    expected = "0" * 64 if negative else manifest["asset"]["sha256"]
    request = {
        "schemaVersion": 2, "jobId": job_id, "packageSha256": expected, "mode": mode,
        "packageVersion": manifest["version"], "source": manifest["source"],
        "appExecutableSha256": manifest["binaryInspection"]["sha256"],
        "capture": args.capture, "fidelityVariant": args.fidelity_variant,
    }
    incoming = spool / "incoming"
    with tempfile.TemporaryDirectory(prefix=".stage-", dir=incoming) as stage_root:
        temporary = Path(stage_root)
        copy_verified_package(package, temporary / "package.dmg", manifest["asset"])
        for name, data in fixtures.items():
            (temporary / name).write_bytes(data)
        write_json(temporary / "request.json", request)
        temporary.rename(incoming / job_id)
    return request


def read_preflight(spool, args, started, earlier_boots):
    result = read_json(spool / "preflight.json")
    try:
        stamp = datetime.fromisoformat(result["updatedAt"].replace("Z", "+00:00"))
        boot = uuid.UUID(result["bootSession"])
        now = datetime.now(timezone.utc)
        require((now - stamp).total_seconds() <= 45 and
                (stamp - now).total_seconds() <= 15 and
                (started is None or stamp >= started) and boot not in earlier_boots,
                "Preflight did not come from the freshly started guest")
    except (KeyError, TypeError, AttributeError) as error:
        raise ValueError("Guest preflight lacks a valid time or boot session") from error
    grants = ["accessibility", "eventPosting"] + (["screenRecording"] if args.capture == "guest" else [])
    require(result.get("helperCDHash") == args.helper_cdhash and result.get("guestShare") == "VirtioFS" and
            all(result.get(grant) is True for grant in grants),
            "Fresh guest preflight lacks the reviewed helper or required GUI grants")
    return result


def finder_crop(data, window, display):
    for bounds in (window, display):
        require(isinstance(bounds, list) and len(bounds) == 4 and
                all(type(value) in (int, float) and -16384 <= value <= 16384 for value in bounds) and
                bounds[2] > 0 and bounds[3] > 0, "Invalid guest Finder or display bounds")
    wx, wy, ww, wh = window
    dx, dy, dw, dh = display
    require(dx <= wx and dy <= wy and wx + ww <= dx + dw and wy + wh <= dy + dh,
            "Finder window bounds are outside the guest display")
    width, height = struct.unpack(">II", data[16:24])
    sx, sy = width / dw, height / dh
    require(abs(sx - sy) < 0.03, "Guest display bounds and UTM frame use different aspect ratios")
    x = (wx - dx) * sx
    y = (wy - dy) * sy
    left, top = math.floor(x), math.floor(y)
    right, bottom = math.ceil(x + ww * sx), math.ceil(y + wh * sy)
    require(0 <= left < right <= width and 0 <= top < bottom <= height, "Invalid Finder window pixel crop")
    return [left, top, right - left, bottom - top]


@contextmanager
def open_capture_directory(path, *, dir_fd=None):
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=dir_fd)
    try:
        yield descriptor
    finally:
        os.close(descriptor)


def serve_capture(guest, job_id, evidence, served, recognizer):
    with ExitStack() as directories:
        try:
            spool_fd = directories.enter_context(open_capture_directory(guest.spool))
            running_fd = directories.enter_context(open_capture_directory("running", dir_fd=spool_fd))
            claim_fd = directories.enter_context(open_capture_directory(job_id, dir_fd=running_fd))
            request = read_json("capture-request.json", dir_fd=claim_fd)
        except FileNotFoundError:
            return
        serve_capture_request(guest, job_id, running_fd, claim_fd, request, evidence, served, recognizer)


def serve_capture_request(guest, job_id, running_fd, claim_fd, request, evidence, served, recognizer):
    capture_id = request.get("captureId")
    filename = request.get("filename")
    require(set(request) == {"schemaVersion", "jobId", "captureId", "filename", "windowBounds", "displayBounds"} and
            request.get("jobId") == job_id and canonical_uuid(capture_id) and isinstance(filename, str) and
            filename in {f"mw-{index}-{job_id[:8]}-{case}.md"
                         for index, case in enumerate(FINDER_CASES, 1)}, "Invalid UTM capture request")
    if capture_id in served:
        return
    require(len(served) < len(FINDER_CASES) + 1, "Guest exceeded the bounded UTM capture count")
    frame = evidence / (capture_id + ".png")
    data = guest.capture(frame, timeout=10)
    crop = finder_crop(data, request["windowBounds"], request["displayBounds"])
    marker = "-".join(filename.split("-", 3)[:3])
    digest = hashlib.sha256(data).hexdigest()
    proof = {"source": "utm-primary-display", "jobId": job_id, "captureId": capture_id,
             "fixture": filename, "frameSha256": digest, "cropPixels": crop, "caseMarker": marker,
             "windowBounds": request["windowBounds"], "displayBounds": request["displayBounds"]}
    try:
        title = json.loads(command(recognizer, frame, *map(str, crop), marker, timeout=45).stdout)
        require(isinstance(title, dict) and set(title) == {"recognizedText", "titleCropPixels", "titleCropSha256"}
                and isinstance(title["recognizedText"], str) and len(title["recognizedText"]) <= 320
                and re.findall(r"(?<![A-Za-z0-9-])" + re.escape(marker) + r"(?=-)", title["recognizedText"]) == [marker]
                and title["titleCropPixels"] == crop[:3] + [min(96, crop[3])]
                and HEX.fullmatch(str(title["titleCropSha256"])), "Invalid Finder title recognition proof")
        proof.update(title)
        still_running = os.stat(job_id, dir_fd=running_fd, follow_symlinks=False)
        require(os.path.samestat(still_running, os.fstat(claim_fd)) and
                read_json("capture-request.json", dir_fd=claim_fd) == request,
                "Capture request changed before publication")
        proof["responsePublishedAt"] = publish_capture(claim_fd, capture_id, data)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        proof["captureError"] = str(error)
        raise
    finally:
        write_json(evidence / (capture_id + ".capture.json"), proof)
    served[capture_id] = proof


def publish_capture(directory_fd, capture_id, data):
    response = "capture-" + capture_id + ".png"
    temporary = "." + response
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory_fd)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        # Publish the complete inode without replacing an existing response.
        os.link(temporary, response, src_dir_fd=directory_fd, dst_dir_fd=directory_fd, follow_symlinks=False)
        published_at = datetime.now(timezone.utc).isoformat()
    finally:
        os.unlink(temporary, dir_fd=directory_fd)
    os.fsync(directory_fd)
    return published_at


def expect_provider(value, manifest, job_id):
    app = value.get("applicationPath") if isinstance(value, dict) else None
    require(isinstance(value, dict) and value.get("version") == manifest["version"] and
            value.get("appExecutableSha256") == manifest["binaryInspection"]["sha256"] and
            all(REVISION.fullmatch(str(value.get(field, ""))) for field in ("appCDHash", "providerCDHash")) and
            all(HEX.fullmatch(str(value.get(field, ""))) for field in ("providerExecutableSha256", "rendererSha256")) and
            isinstance(app, str) and app.endswith(f"/Applications/MarkWriter SupportOS Job {job_id}/MarkWriter.app") and
            value.get("providerPath") == app + "/Contents/PlugIns/MarkWriterQuickLook.appex/Contents/MacOS/QuickLookPrototype",
            "Guest did not report the exact reviewed installed app and provider identities")


def retain_guest_evidence(source, target):
    remaining = EVIDENCE_LIMIT
    seen = 0
    for entry in source.rglob("*"):
        seen += 1
        require(seen <= EVIDENCE_ENTRIES and entry == entry.resolve(), "Guest evidence tree exceeds its bounds")
        output = target / entry.relative_to(source)
        require(len(str(output.relative_to(target)).encode()) <= 200, "Guest evidence path exceeds its bounds")
        if entry.is_dir():
            output.mkdir(mode=0o700)
        else:
            with regular(entry, remaining, allow_empty=True) as handle:
                data = handle.read(remaining + 1)
            require(len(data) <= remaining, "Guest evidence grew beyond its bounds")
            remaining -= len(data)
            output.write_bytes(data)


# These are the inputs to the sealed Finder test, independent of the evidence
# returned by the guest. The aggregate uses the generated three-fence source.
FINDER_FIXTURES = {
    "closed-cold": "components", "closed-warm-reverse": "reverse", "rejected-source": "fallback",
    "mixed-and-four-slots": "mixed", "aggregate-limit": "aggregate", "app-open": "components",
    "controlled-timeout": "components", "next-request": "reverse",
}
FINDER_SHA256 = {
    "components": "d849eb951f758dc1591ee10207c310a31ad3a633cfd685b0c23dbadc35d5d3ca",
    "reverse": "55e6dc791ad1e00d316bd05ca9f47d211de8b4b595c0797b808d9bd5e6707fbf",
    "fallback": "c30d3cf2bbb0fae1afcf13976b6fe89c72337a5e295a6c0429c0544a109a668c",
    "mixed": "1b1c12c99566300ff37c67f998f058bd4f406dcd40f44ed09c8effc1b1463650",
    "aggregate": "38ededfe7b79c7e06fd431f4ef0b1e30a1e5fbc3ffa8105d4496c7558305dc40",
}


def verify_case_fixture(directory, case):
    name = case["name"]
    fixture = FINDER_FIXTURES[name]
    inputs = TOOL.parents[1] / "native/quicklook/tests/fixtures/components"
    template = "components" if fixture == "aggregate" else fixture
    trusted = read_bytes(inputs / (template + ".md"), RECEIPT_LIMIT)
    require(hashlib.sha256(trusted).hexdigest() == FINDER_SHA256[template], "Host Finder template differs from reviewed bytes")
    actual = read_bytes(directory / "fixture.md", RECEIPT_LIMIT)
    actual_hash = hashlib.sha256(actual).hexdigest()
    require(FINDER_SHA256[fixture] == actual_hash == case.get("fixtureSha256"), f"Wrong Finder fixture bytes for {name}")
    if name in ("rejected-source", "controlled-timeout"):
        return []
    # The aggregate's first fence is the same components fixture with whitespace padding.
    fence = re.search(r"^```plantuml\n(.*?)^```$", trusted.decode(), re.MULTILINE | re.DOTALL)
    labels = re.findall(r"^component (.+)$", fence[1], re.MULTILINE) if fence else []
    require(labels and len(labels) == len(set(labels)), f"No unique trusted component declarations for {name}")
    return labels


def verify_case_format(tree, case):
    ax = json.loads(read_bytes(tree, EVIDENCE_LIMIT))
    titles = [node for node in ax.get("children", []) if node.get("AXRole") == "AXStaticText"
              and node.get("AXValue", node.get("AXTitle")) == case["fixture"]]
    require(ax.get("AXRole") == "AXWindow" and len(titles) == 1, "Missing unique exact Finder filename in capture AX")
    nodes = [ax]
    pdf = web = 0
    while nodes:
        node = nodes.pop()
        pdf += node.get("AXSubrole") == "AXSharedDocumentContainer"
        web += node.get("AXRole") == "AXWebArea"
        nodes.extend(node.get("children", []))
    require(pdf + web == 1, "Missing or ambiguous Finder document in capture AX")
    observed = "pdf" if pdf else "html"
    require(observed == case.get("previewFormat"), "Reported Finder format differs from capture AX")
    return observed


def verify_pdf_viewport(evidence, request, case, capture, recognizer, labels):
    name = case["name"]
    directory = evidence / "evidence/finder" / name
    viewport = read_json(directory / "pdf-viewport.json")
    tree = directory / "accessibility.json"
    fixture_hash = case["fixtureSha256"]
    window_hash = hashlib.sha256(read_bytes(directory / "preview.png", PNG_LIMIT)).hexdigest()
    pane_hash = hashlib.sha256(read_bytes(directory / "pdf-viewport.png", PNG_LIMIT)).hexdigest()
    require(viewport.get("jobId") == request["jobId"] and viewport.get("fixture") == case["fixture"] and
            viewport.get("fixtureSha256") == case.get("fixtureSha256") == fixture_hash and
            viewport.get("windowSha256") == window_hash and viewport.get("viewportSha256") == pane_hash,
            f"Uncorrelated main PDF viewport for {name}")
    guest_window = directory / "preview.png"
    guest_pane = directory / "pdf-viewport.png"
    if capture is None:
        require(case.get("diagramVerification") == "verified-in-guest", "Missing guest diagram verification")
        original = guest_window
        data = read_bytes(original, PNG_LIMIT)
        width, height = struct.unpack(">II", data[16:24])
        crop = [0, 0, width, height]
        frame_hash = window_hash
        stem = name
    else:
        require(case.get("diagramVerification") == "requires-host-accurate" and capture["windowBounds"] == viewport["windowBounds"],
                "Missing host diagram verification or mismatched window")
        stem = capture["captureId"]
        original = evidence / (stem + ".png")
        data = read_bytes(original, PNG_LIMIT)
        frame_hash = hashlib.sha256(data).hexdigest()
        crop = finder_crop(data, capture["windowBounds"], capture["displayBounds"])
        require(frame_hash == capture["frameSha256"] and crop == capture["cropPixels"], "Host frame or AX window geometry changed")
    pane = evidence / (stem + ".viewport.png")
    replay = subprocess.run([str(recognizer), str(original), str(tree), str(pane), *map(str, crop),
                             str(guest_window), str(guest_pane)],
                            input=json.dumps(labels), capture_output=True, text=True, timeout=60)
    require(replay.returncode == 0, f"Host accurate diagram verification failed for {name}: {replay.stderr[:1024]}")
    observed = json.loads(replay.stdout)
    require(all(observed[k] == viewport[k] for k in ("windowBounds", "viewportBounds", "cropPixels")),
            "Host and guest PDF viewport geometry differs")
    write_json(evidence / (stem + ".diagram.json"),
               {"schemaVersion": 1, "passed": True, "recognitionMode": "host-accurate", "jobId": request["jobId"], **({"captureId": stem} if capture else {}),
                "source": request["source"], "packageSha256": request["packageSha256"],
                "providerCDHash": case["providerCDHash"], "requestId": case["requestId"],
                "fixture": case["fixture"], "fixtureSha256": fixture_hash, "expectedLabels": labels,
                "frameSha256": frame_hash, "windowSha256": window_hash, "guestViewportSha256": pane_hash,
                "viewportSha256": hashlib.sha256(read_bytes(pane, PNG_LIMIT)).hexdigest(),
                "accessibilitySha256": hashlib.sha256(read_bytes(tree, EVIDENCE_LIMIT)).hexdigest(), **observed})


def verify_success(evidence, result, request, served, manifest, fixtures, diagram_recognizer):
    require(result["packageSha256"] == request["packageSha256"] and
            result["cleanup"].get("passed") is True and result["cleanup"].get("applicationDirectoryRemoved") is True and
            result.get("evidence") == "evidence" and
            all(result.get(phase, {}).get("passed") is True for phase in ("offlineBefore", "offlineAfter")),
            "Receipt is missing exact package, offline or cleanup evidence")
    expect_provider(result.get("provider"), manifest, result["jobId"])
    finder_root = evidence / "evidence/finder"
    finder = read_json(finder_root / "result.json")
    cases = finder.get("cases", [])
    require(finder.get("passed") is True and finder.get("packageSha256") == request["packageSha256"] and
            len(cases) == len(FINDER_CASES) and tuple(case["name"] for case in cases) == FINDER_CASES,
            "Missing complete Finder qualification evidence")
    used_captures = set()
    for index, case in enumerate(cases, 1):
        name = case["name"]
        filename = f"mw-{index}-{request['jobId'][:8]}-{name}.md"
        require(case.get("previewFormat") in ("pdf", "html") and case.get("fixture") == filename and case.get("passed") is True and case.get("captureMode") == request["capture"] and
                all(case.get(field) == result["provider"].get(field) for field in (
                    "providerCDHash", "providerImageUUID", "providerPath")),
                f"Finder case {name} did not use the expected installed provider")
        directory = finder_root / name
        labels = verify_case_fixture(directory, case)
        observed_format = verify_case_format(directory / "accessibility.json", case)
        proof = None
        if request["capture"] == "utm":
            capture = json.loads(read_bytes(finder_root / name / "preview.capture.json", RECEIPT_LIMIT))
            capture_id = capture.get("captureId")
            require(canonical_uuid(capture_id), f"Invalid capture identity for {name}")
            proof = served.get(capture_id, {})
            require(capture.get("jobId") == request["jobId"] and capture.get("fixture") == case["fixture"] and
                    capture_id not in used_captures and
                    all(capture.get(field) == proof.get(field) for field in (
                        "source", "jobId", "captureId", "fixture", "frameSha256", "cropPixels")) and
                    bool(proof.get("recognizedText")), f"Uncorrelated UTM capture for {name}")
            used_captures.add(capture_id)
        if observed_format == "pdf" and labels:
            verify_pdf_viewport(evidence, request, case, proof, diagram_recognizer, labels)
        elif proof:
            capture_id = proof["captureId"]
            original = evidence / (capture_id + ".png")
            require(hashlib.sha256(read_bytes(original, PNG_LIMIT)).hexdigest() == proof["frameSha256"], "Archived frame changed")
            pixels = command(diagram_recognizer, "--window-only", original, directory / "preview.png",
                             *map(str, proof["cropPixels"]), timeout=30).stdout
            write_json(evidence / (capture_id + ".pixels.json"),
                       {"schemaVersion": 1, "jobId": request["jobId"], "captureId": capture_id, "fixture": filename,
                        "frameSha256": proof["frameSha256"], **json.loads(pixels)})
    require(len({proof["frameSha256"] for proof in served.values()}) == len(served), "Different UTM capture requests reused a display frame")
    app = evidence / "evidence/app-export"
    editor = read_json(app / "result.json")
    require(editor.get("passed") is True and editor.get("packageSha256") == request["packageSha256"] and
            editor.get("executableSha256") == result["provider"]["appExecutableSha256"], "Missing exact native editor evidence")
    expected = fixtures["installed.expected.md"]
    original = fixtures["installed.input.md"]
    if request["fidelityVariant"] == "crlf":
        expected = expected.replace(b"\n", b"\r\n")
        original = original.replace(b"\n", b"\r\n")
    hashes = {
        "originalSha256": hashlib.sha256(original).hexdigest(),
        "expectedSha256": hashlib.sha256(expected).hexdigest(),
        "savedSha256": hashlib.sha256(expected).hexdigest(),
    }
    comparison = json.loads(read_bytes(app / "source-fidelity.json", RECEIPT_LIMIT))
    require(comparison == {"variant": request["fidelityVariant"], "exactMatch": True, **hashes} and
            read_bytes(app / "source-fidelity-expected.md", 4096) == expected and
            read_bytes(app / "source-fidelity-saved.md", 4096) == expected, "Native Save did not persist exact fixture bytes")


def wait_for_receipt(guest, args, request, evidence, boot, manifest, fixtures, recognizer):
    spool = guest.spool
    job_id = request["jobId"]
    completion = spool / "completed" / job_id
    claimed = spool / "running" / job_id
    served = {}
    capture_failure = None
    deadline = time.monotonic() + args.timeout
    while time.monotonic() < deadline:
        try:
            require(completion == completion.resolve(), "Completion path points outside the spool")
            result = read_json(completion / "result.json")
            break
        except FileNotFoundError:
            pass
        if request["capture"] == "utm" and not capture_failure:
            try:
                serve_capture(guest, job_id, evidence, served, recognizer)
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                capture_failure = str(error)
                print(f"UTM capture failed for {job_id}: {error}. Waiting for guest cleanup.", file=sys.stderr)
        try:
            failed = read_json(claimed / "publish-error.json")
        except FileNotFoundError:
            time.sleep(0.25)
        else:
            raise ValueError(f"Guest could not publish {job_id}: {failed.get('failureReason')}")
    else:
        raise TimeoutError(f"No bounded SupportOS receipt for {job_id} after {args.timeout}s")
    expected = {
        "surface": "offline-supportos", "jobId": job_id, "expectedPackageSha256": request["packageSha256"],
        "mode": request["mode"], "source": request["source"], "packageVersion": request["packageVersion"],
        "captureMode": request["capture"], "fidelityVariant": request["fidelityVariant"],
        "helperCDHash": args.helper_cdhash,
    }
    require(all(result.get(field) == expected_value for field, expected_value in expected.items()) and
            str(result.get("bootSession", "")).lower() == str(boot) and type(result.get("passed")) is bool and
            isinstance(result.get("cleanup"), dict) and isinstance(result.get("cases"), list),
            f"Receipt identity or result fields differ for {job_id}")
    write_json(evidence / "guest-receipt.json", result)
    print(completion / "result.json", flush=True)
    if result.get("evidence") == "evidence":
        source = completion / "evidence"
        require(source.is_dir() and source == source.resolve(), "Guest evidence directory is missing or redirected")
        retain_guest_evidence(source, directory(evidence / "evidence"))
    if result["passed"]:
        verify_success(evidence, result, request, served, manifest, fixtures, recognizer.with_name("finder-pdf-viewport"))
    if capture_failure:
        raise ValueError(f"UTM capture failed for {job_id}: {capture_failure}")
    return result


def validate_negative(result, stage, manifest):
    require(not result["passed"] and result.get("failureStage") == stage and
            result.get("packageSha256") == manifest["asset"]["sha256"] and result["cleanup"].get("passed") is True and
            result["cleanup"].get("applicationDirectoryRemoved") is True,
            f"Expected a clean guest failure at {stage}")
    if stage == "digest":
        require("provider" not in result and "offlineBefore" not in result and
                not any(case.get("passed") is True for case in result["cases"]),
                "Bad digest ran past the pre-install verification")
    else:
        expect_provider(result.get("provider"), manifest, result["jobId"])
        require(result.get("failureReason") == "Timed out running /bin/sleep" and any(
            case.get("name") == "app-running-before-timeout" and case.get("passed") is True and
            type(case.get("pid")) is int and case["pid"] > 1 for case in result["cases"]),
                "Live timeout did not prove a verified installed app was running")


def queue(spool, name):
    root = directory(spool / name)
    return [child for child in root.iterdir() if canonical_uuid(child.name) and
            child.is_dir() and child.resolve() == child]


def wait_for_guest(guest, args, started, earlier_boots):
    deadline = time.monotonic() + 90
    last_error = "no preflight yet"
    while time.monotonic() < deadline:
        try:
            result = read_preflight(guest.spool, args, started, earlier_boots)
            if guest.state() == "started" and not queue(guest.spool, "running"):
                return result
            last_error = "the guest is still recovering a prior work item"
        except (OSError, ValueError) as error:
            last_error = str(error)
        time.sleep(0.5)
    raise TimeoutError(f"Guest did not become ready: {last_error}")


def stop_after_work(guest, evidence, guard, host_report):
    # Cancel only an unclaimed request. A live job cleans itself, or is
    # recovered by the guest LaunchAgent after the guest watchdog expires.
    for pending in queue(guest.spool, "incoming"):
        with tempfile.TemporaryDirectory(prefix=".cancel-", dir=guest.spool / "incoming") as folder:
            try:
                pending.rename(Path(folder) / pending.name)
            except FileNotFoundError:
                continue
            host_report.setdefault("cancelledUnclaimedJobs", []).append(pending.name)
    deadline = time.monotonic() + 35
    while queue(guest.spool, "running") and time.monotonic() < deadline:
        time.sleep(0.5)
    active = queue(guest.spool, "running")
    if active:
        host_report["activeJobsBeforeShutdown"] = [path.name for path in active]
    guest.stop(evidence, guard, host_report)
    require(not active, "Guest shut down with an interrupted work item; the next cold boot must recover it")


def qualify(guest, args):
    manifest = package_manifest(args.manifest, args.source, args.dmg)
    fixtures = load_fixtures(args.fixture_dir)
    require(args.evidence_dir.absolute() == args.evidence_dir.resolve() and
            not args.evidence_dir.resolve().is_relative_to(guest.spool),
            "Store host evidence outside the guest-writable share")
    evidence = args.evidence_dir.resolve()
    evidence.mkdir(mode=0o700, parents=True)
    package = evidence / manifest["asset"]["name"]
    try:
        copy_verified_package(args.dmg, package, manifest["asset"])
    except BaseException:
        package.unlink(missing_ok=True)
        raise
    write_json(evidence / "package-manifest.json", manifest)
    host_report = {"schemaVersion": 1, "passed": False, "vmUUID": guest.vm_id, "vmName": guest.name,
                   "hostOS": platform.mac_ver()[0], "utmVersion": guest.version, "utmBuild": guest.build,
                   "spool": str(guest.spool), "source": args.source, "packageVersion": manifest["version"],
                   "packageSha256": manifest["asset"]["sha256"], "packageBuildUrl": manifest["buildUrl"],
                   "captureMode": args.capture, "fidelityVariant": args.fidelity_variant, "jobs": [],
                   "startedAt": datetime.now(timezone.utc).isoformat()}
    try:
        with host_lock(guest.spool):
            require(guest.state() == "stopped", "Qualification requires the dedicated VM to be powered off")
            require(not queue(guest.spool, "incoming"), "Review the existing unclaimed request before starting SupportOS")
            directory(guest.spool / "completed")
            try:
                previous_boot = uuid.UUID(read_json(guest.spool / "preflight.json")["bootSession"])
            except FileNotFoundError:
                previous_boot = None
            earlier_boots = {boot for boot in (previous_boot, args.different_boot) if boot}
            with tempfile.TemporaryDirectory(prefix="markwriter-supportos-host-") as scratch:
                guard = Path(scratch) / "shutdown-dialog"
                command("/usr/bin/xcrun", "swiftc", TOOL / "shutdown-dialog.swift", "-o", guard, timeout=35)
                recognizer = Path(scratch) / "finder-capture"
                if args.capture == "utm":
                    command("/usr/bin/xcrun", "swiftc", "-O", TOOL / "finder-capture.swift", "-o", recognizer, timeout=35)
                command("/usr/bin/xcrun", "swiftc", "-O", "-parse-as-library", TOOL / "finder-pdf-viewport.swift",
                        TOOL / "qualification-vision.swift", "-o", recognizer.with_name("finder-pdf-viewport"), timeout=35)
                with subprocess.Popen(["/usr/bin/caffeinate", "-dis", "-w", str(os.getpid())]) as wake:
                    try:
                        started = datetime.now(timezone.utc).replace(microsecond=0)
                        guest.start()
                        preflight = wait_for_guest(guest, args, started, earlier_boots)
                        write_json(evidence / "guest-preflight.json", preflight)
                        boot = uuid.UUID(preflight["bootSession"])
                        host_report["bootSession"] = str(boot)
                        if previous_boot:
                            host_report["previousBootSession"] = str(previous_boot)
                        guest.capture(evidence / "guest-ready.png")
                        scenarios = []
                        if args.task == "verify-recovery":
                            scenarios.extend((("qualify", True, "digest"), ("timeout-after-install", False, "live-timeout")))
                        scenarios.append(("qualify", False, None))
                        for mode, negative, failure_stage in scenarios:
                            request = stage(guest.spool, package, manifest, fixtures, args, mode, negative)
                            job_id = request["jobId"]
                            host_report["jobs"].append({"jobId": job_id, "mode": mode, "expectedFailure": failure_stage})
                            print(f"Staged {job_id}. Waiting for the installed SupportOS helper.", flush=True)
                            job_evidence = directory(evidence / job_id)
                            write_json(job_evidence / "request.json", request)
                            result = wait_for_receipt(guest, args, request, job_evidence, boot, manifest, fixtures, recognizer)
                            if failure_stage:
                                validate_negative(result, failure_stage, manifest)
                            else:
                                require(result["passed"], f"Guest job {job_id} failed: {result.get('failureReason')}")
                    finally:
                        had_failure = sys.exc_info()[0] is not None
                        try:
                            stop_after_work(guest, evidence, guard, host_report)
                        except (OSError, ValueError, subprocess.SubprocessError) as error:
                            host_report["shutdownError"] = str(error)
                            if not had_failure:
                                raise
                        finally:
                            wake.terminate()
            host_report["passed"] = host_report.get("stopped") is True and "shutdownError" not in host_report
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        host_report["failure"] = str(error)
        raise
    finally:
        package.unlink(missing_ok=True)
        write_json(evidence / "host-receipt.json", host_report)
        print(evidence / "host-receipt.json", flush=True)
    return 0 if host_report["passed"] else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    tasks = parser.add_subparsers(dest="task", required=True)
    for task, purpose in (
        ("preflight", "Check the setup of an already running VM"),
        ("run", "Cold start, run the production qualification, and shut down"),
        ("verify-recovery", "Reject a bad digest, recover from a live timeout, qualify, and shut down"),
    ):
        sub = tasks.add_parser(task, help=purpose)
        sub.add_argument("--spool", required=True, type=Path, help="Absolute path to the dedicated MarkWriterSupportOS share")
        sub.add_argument("--vm-uuid", required=True, type=uuid.UUID, help="Dedicated qualification VM UUID")
        sub.add_argument("--vm-name", required=True, help="Dedicated qualification VM name")
        sub.add_argument("--helper-cdhash", required=True, help="Reviewed helper CDHash")
        sub.add_argument("--capture", choices=("utm", "guest"), default="utm",
                         help="Finder capture path (default: UTM, guest requires Screen Recording)")
        if task == "preflight":
            continue
        sub.add_argument("dmg", type=Path)
        sub.add_argument("manifest", type=Path, help="Hosted macos-arm64.manifest.json for this run")
        sub.add_argument("--source", required=True, help="Independently reviewed 40-character source revision")
        sub.add_argument("--evidence-dir", required=True, type=Path, help="A new host-only directory for this invocation")
        sub.add_argument("--fixture-dir", type=Path, default=TOOL.parent / "fixtures/source-fidelity")
        sub.add_argument("--fidelity-variant", choices=("lf", "crlf"), default="lf")
        sub.add_argument("--different-boot", type=uuid.UUID, metavar="BOOT_UUID")
        sub.add_argument("--timeout", type=int, choices=range(60, 901), metavar="60..900", default=720,
                         help="Maximum seconds to wait for each guest receipt (default: 720)")
    args = parser.parse_args()
    if not REVISION.fullmatch(args.helper_cdhash) or (
            args.task != "preflight" and not REVISION.fullmatch(args.source)):
        parser.error("expected 40 lowercase hex characters for source revision and helper CDHash")
    require(args.spool.is_absolute(), "Use an absolute path to the dedicated spool")
    guest = Guest(args)
    if args.task == "preflight":
        require(guest.state() == "started", "Start the dedicated VM for the one-time preflight")
        print(json.dumps(read_preflight(guest.spool, args, None, set()), indent=2, sort_keys=True))
        return 0
    return qualify(guest, args)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        sys.exit(1)
