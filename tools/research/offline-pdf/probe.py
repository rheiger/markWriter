#!/usr/bin/env python3
"""Run the synthetic Apple silicon print probe in a private directory."""

import argparse
import hashlib
import os
from pathlib import Path
import platform
import resource
import signal
import subprocess
import tempfile
import time

PROBE_DIR = Path(__file__).resolve().parent
MAX_CAPTURE_BYTES = 1024 * 1024
MAX_BYTES = 16 * 1024 * 1024
MAX_SECONDS = 12
NO_NETWORK = "(version 1) (allow default) (deny network*)"


def captured_print_input(path):
    with path.open("rb") as capture:
        raw = capture.read(MAX_CAPTURE_BYTES + 1)
    if len(raw) > MAX_CAPTURE_BYTES:
        raise ValueError("captured HTML exceeds the 1 MiB input limit")
    html = raw.decode("utf-8")
    head = '<!DOCTYPE html>\n<html lang="en" data-theme="light"><head>'
    if not html.startswith(head) or "</head><body>" not in html:
        raise ValueError("expected the synthetic MarkWriter HTML export")
    policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"
    csp = f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
    css = (PROBE_DIR / "captured-print.css").read_text(encoding="utf-8")
    protected = html.replace(head, head + csp, 1).replace("</head><body>", f"<style>{css}</style></head><body>", 1)
    return raw, protected.encode("utf-8")


def limit_file_size():
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_BYTES, MAX_BYTES))


def stop_worker(process):
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    process.wait()


def print_fixture(executable, fixture, staged, seconds, synchronous_control):
    command = ["/usr/bin/sandbox-exec", "-p", NO_NETWORK, executable, fixture, staged]
    if synchronous_control:
        command.append("--synchronous-control")
    started = time.monotonic()
    with subprocess.Popen(command, preexec_fn=limit_file_size, start_new_session=True) as worker:
        try:
            status = worker.wait(timeout=seconds)
            if status < 0:
                outcome = signal.Signals(-status).name
            else:
                outcome = "completed" if status == 0 else f"worker exit {status}"
        except subprocess.TimeoutExpired:
            stop_worker(worker)
            outcome = "timeout"
        except KeyboardInterrupt:
            stop_worker(worker)
            outcome = "cancelled"
    return outcome, time.monotonic() - started


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="new .pdf path in an existing directory")
    parser.add_argument("--seconds", type=float, default=MAX_SECONDS, help="print deadline in seconds (maximum 12)")
    parser.add_argument("--synchronous-control", action="store_true", help="exercise the historical blocking call")
    parser.add_argument("--captured-html", type=Path, help="synthetic HTML from capture.mjs")
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("this probe requires an Apple silicon Mac")
    if not 0 < args.seconds <= MAX_SECONDS:
        parser.error("the print deadline must be greater than 0 and at most 12 seconds")
    destination = args.destination.parent.resolve() / args.destination.name
    if destination.suffix.lower() != ".pdf" or not destination.parent.is_dir():
        parser.error("destination must name a PDF in an existing directory")
    if os.path.lexists(destination):
        parser.error("destination already exists")

    with tempfile.TemporaryDirectory(prefix=".markwriter-pdf-probe-", dir=destination.parent) as private_dir:
        scratch = Path(private_dir)
        executable = scratch / "print-pdf"
        fixture = scratch / "fixture.html"
        if args.captured_html:
            try:
                captured, fixture_bytes = captured_print_input(args.captured_html)
            except (OSError, ValueError) as error:
                parser.error(str(error))
            print(f"Captured HTML SHA-256 {hashlib.sha256(captured).hexdigest()}", flush=True)
        else:
            fixture_bytes = (PROBE_DIR / "fixture.html").read_bytes()
        fixture.write_bytes(fixture_bytes)
        print(f"Fixture SHA-256 {hashlib.sha256(fixture_bytes).hexdigest()}", flush=True)
        subprocess.run(
            ["/usr/bin/xcrun", "swiftc", "-warnings-as-errors", "-parse-as-library",
             PROBE_DIR / "PrintPDF.swift", "-o", executable],
            check=True, timeout=30,
        )
        staged = scratch / "native.pdf"
        outcome, elapsed = print_fixture(executable, fixture, staged, args.seconds, args.synchronous_control)
        size = staged.stat().st_size if staged.is_file() else 0
        print(f"Print outcome {outcome} in {elapsed:.3f} s, {size} bytes", flush=True)
        if size > MAX_BYTES:
            parser.exit(1, "native output exceeded the probe limit\n")
        contents = staged.read_bytes() if size else b""
        if contents:
            print(f"Native output SHA-256 {hashlib.sha256(contents).hexdigest()}", flush=True)
        if outcome != "completed":
            if contents:
                end_marker = contents.rstrip().endswith(b"%%EOF")
                page_objects = contents.count(b"/Type /Page /Parent")
                print(f"Failed draft EOF marker {end_marker}, provisional page objects {page_objects}", flush=True)
            return {"cancelled": 130, "timeout": 124, "SIGXFSZ": 125}.get(outcome, 1)
        if not (contents.startswith(b"%PDF-") and contents.rstrip().endswith(b"%%EOF")):
            parser.exit(1, "native output is missing a complete PDF header or trailer\n")
        try:
            # Same filesystem, exclusive creation, and no partial destination on failure.
            os.link(staged, destination)
        except FileExistsError:
            parser.exit(1, "destination appeared during export and was preserved\n")
        print(f"Published local PDF {destination}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
