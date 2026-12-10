#!/usr/bin/env python3
"""Capture an installed package in ordinary Finder, inside a disposable GUI guest."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import time

FILES = ("worksheets.md", "licensing.md", "tall-row.md", "README.md",
         "technical-writing.md", "editor-gutters.md")
REVEAL = """
on run argv
    set fixture to POSIX file (item 1 of argv) as alias
    tell application "Finder"
        activate
        reveal fixture
        delay 0.2
        set current view of front Finder window to list view
        set bounds of front Finder window to {60, 65, 1420, 940}
        select fixture
    end tell
    tell application "System Events" to tell process "Finder"
        set viewMenu to menu 1 of menu bar item "View" of menu bar 1
        if exists menu item "Show Preview" of viewMenu then click menu item "Show Preview" of viewMenu
    end tell
    tell application "Finder" to return POSIX path of (item 1 of (get selection) as alias)
end run
"""


def run(*args):
    return subprocess.check_output(list(map(str, args)), text=True, timeout=25).strip()


def key(command):
    run("osascript", "-e", 'tell application "System Events" to tell process "Finder" to ' + command)


def checksum(path):
    return sha256(path.read_bytes()).hexdigest()


def capture(opts, file, size):
    path = opts.fixtures / file
    digest = checksum(path)
    if Path(run("osascript", "-e", REVEAL, path)).resolve() != path:
        raise RuntimeError("Finder selected another file")
    lengths = {}
    for surface, width in (("pane", size[1]), ("space", size[2])):
        def helper(action, number):
            return run(opts.helper, surface, path.parent.name, file, action, number)

        def info(number, predicate):
            stop = time.monotonic() + 15
            last = None
            while time.monotonic() < stop:
                try:
                    last = json.loads(helper("info", number))
                    if predicate(last):
                        return last
                except subprocess.CalledProcessError:
                    pass
                time.sleep(.35)
            raise RuntimeError(f"{file} {surface} page {number} did not settle: {last}")

        if surface == "space":
            key("keystroke space")
        try:
            current = info(1, lambda _: True)
            while surface == "pane" and current["page"] > 1:
                previous = current["page"] - 1
                helper("previous", previous)
                current = info(previous, lambda d: d["page"] == previous)
            helper("width", width)
            if surface == "space" and current["pageCount"] > 1:
                helper("page", 1)
            number = 1
            while number <= 128:
                if number > 1:
                    helper("page", number)
                data = info(number, lambda d: abs(d["width"] - width) < 45 and d["page"] == number
                            and d.get("visibleFraction", 1) >= .90)
                time.sleep(.2)
                stem = f"{file}-{size[0]}-{surface}-{number:02}"
                png = opts.output / (stem + ".png")
                run("screencapture", "-oxl", data["window"], png)
                if png.stat().st_size < 1000:
                    raise RuntimeError(f"Empty screenshot {png}")
                data.update(sourceSHA256=digest, screenshot=png.name, screenshotSHA256=checksum(png),
                            utc=datetime.now(timezone.utc).isoformat(), sourceRevision=opts.revision)
                (opts.output / (stem + ".json")).write_text(json.dumps(data, indent=2) + "\n")
                if surface == "pane" and not data["next"] or surface == "space" and data["pageCount"] == number:
                    break
                number += 1
            else:
                raise RuntimeError("Finder page count exceeds the renderer limit")
            lengths[surface] = number
        finally:
            if surface == "space":
                key("key code 53")
    if lengths["pane"] != lengths["space"] or checksum(path) != digest:
        raise RuntimeError(f"Page counts or source bytes changed for {file}: {lengths}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("helper", type=Path, help="compiled finder-layout-surface executable")
    parser.add_argument("fixtures", type=Path, help="guest-local fixture directory")
    parser.add_argument("output", type=Path, help="new guest evidence directory")
    parser.add_argument("revision", help="installed package source revision")
    parser.add_argument("files", nargs="*", help="optional subset of six layout fixtures")
    opts = parser.parse_args()
    opts.fixtures = opts.fixtures.resolve()
    opts.helper = opts.helper.resolve()
    opts.output.mkdir(parents=True, exist_ok=False)
    files = opts.files or FILES
    if any(file not in FILES for file in files):
        parser.error("Unknown layout fixture")
    (opts.output / "environment.txt").write_text(run("sw_vers") + "\n" + run("uname", "-m") + "\n")
    with (opts.output / "provider.ndjson").open("w") as log:
        stream = subprocess.Popen(["/usr/bin/log", "stream", "--level", "info", "--style", "ndjson",
                                   "--predicate", 'subsystem == "com.markwriter.app.quicklook"'], stdout=log)
        try:
            # Switch files between sizes so Finder returns to page one on reselection.
            for size in (("narrow", 280, 580), ("wide", 525, 735)):
                for file in files:
                    print(f"Capturing {file} at {size[0]} size", flush=True)
                    capture(opts, file, size)
        finally:
            stream.terminate()
            stream.wait(timeout=10)


if __name__ == "__main__":
    main()
