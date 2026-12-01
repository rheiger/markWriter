#!/usr/bin/env python3
"""Enter a fixture path through a real GTK Open chooser on the test X server."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

from gi.repository import GLib
import pyatspi

window, title, path = sys.argv[1:]
evidence = Path(os.environ.get("MARKWRITER_PACKAGE_DIALOG_EVIDENCE", "package-acceptance-results"))
started = time.monotonic()


def x11(*arguments, check=True):
    return subprocess.run(
        ["xdotool", *arguments], check=check, capture_output=True, text=True, timeout=3,
    ).stdout.strip()


def visible():
    return window in x11("search", "--onlyvisible", "--name", f"^{re.escape(title)}$", check=False).splitlines()


def send(*arguments):
    if x11("getactivewindow") != window or not visible():
        raise RuntimeError("Native input no longer targets the expected GTK Open chooser")
    x11(*arguments)


def active_entry():
    if x11("getactivewindow", check=False) != window:
        return None
    desktop = pyatspi.Registry.getDesktop(0)
    for application in desktop:
        for chooser in application:
            if chooser.name != title or not chooser.getState().contains(pyatspi.STATE_SHOWING):
                continue
            pending = [chooser]
            while pending:
                node = pending.pop()
                state = node.getState()
                if all(state.contains(flag) for flag in (
                    pyatspi.STATE_FOCUSED, pyatspi.STATE_EDITABLE, pyatspi.STATE_SHOWING,
                )):
                    try:
                        text = node.queryText()
                    except NotImplementedError:
                        continue
                    return {
                        "role": node.getRoleName(), "text": text.getText(0, text.characterCount),
                        "caret": text.caretOffset, "selections": text.getNSelections(),
                    }
                # The location entry is outside the potentially large recent-files list.
                if node.getRoleName() not in ("table", "tree table", "list"):
                    pending.extend(node)
    return None


def wait_for_entry(description, check, seconds=4):
    until = time.monotonic() + seconds
    observed = None
    while time.monotonic() < until and visible():
        try:
            observed = active_entry()
        except (GLib.Error, LookupError, RuntimeError) as error:
            observed = {"accessibilityError": str(error)}
        if observed and check(observed):
            return observed
        time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {description}. Last observation: {observed!r}")


def capture(phase):
    subprocess.run(
        ["scrot", "--overwrite", str(evidence / f"os-dialog-{phase}.png")],
        check=False, timeout=3,
    )


def trace(phase, **details):
    with (evidence / "ubuntu-open-dialog.jsonl").open("a", encoding="utf-8") as output:
        print(json.dumps({
            "phase": phase, "path": path, "window": window, "title": title,
            "elapsedMs": round((time.monotonic() - started) * 1000), **details,
        }), file=output)


def settled(entry):
    return entry.get("text") == path and entry["caret"] == len(path) and entry["selections"] == 0


try:
    if not Path(path).is_absolute() or not Path(path).is_file():
        raise ValueError("Open requires an existing absolute fixture path")
    trace("before")
    x11("windowactivate", "--sync", window)
    x11("windowfocus", "--sync", window)
    send("key", "--clearmodifiers", "ctrl+l")
    entry = wait_for_entry("a focused editable location field", lambda value: "text" in value)
    trace("focused", entry=entry)
    send("key", "--clearmodifiers", "ctrl+a")
    send("type", "--clearmodifiers", "--delay", "3", "--", path)
    entry = wait_for_entry("the exact fixture path", lambda value: value.get("text") == path)
    trace("typed", entry=entry)
    # GTK can insert an inline completion and leave the filename suffix
    # selected. End puts the caret after the full path before Return.
    send("key", "--clearmodifiers", "End")
    entry = wait_for_entry("the exact path with no selected completion", settled)
    trace("verified", entry=entry)
    capture("entered")
    for attempt in (1, 2):
        # Snapshotting can take time. Check the same focused field immediately
        # before submitting, including if the first Return left the chooser up.
        entry = wait_for_entry("the same ready location field before Return", settled)
        trace("return", attempt=attempt, entry=entry)
        send("key", "--clearmodifiers", "Return")
        until = time.monotonic() + (1.5 if attempt == 1 else 4)
        while time.monotonic() < until and visible():
            time.sleep(0.1)
        if not visible():
            trace("closed", attempt=attempt)
            break
    else:
        raise RuntimeError("GTK Open chooser did not close after submitting the verified fixture path")
except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
    trace("failed", error=str(error))
    capture("failure")
    raise SystemExit(str(error))
