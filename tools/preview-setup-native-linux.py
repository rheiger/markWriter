#!/usr/bin/env python3
"""Drive the named buttons of the owned GTK preview consent dialog on Xvfb."""

import json
import subprocess
import sys
import time

from gi.repository import GLib
import pyatspi

TITLE = "Optional preview setup"


def x11(*args):
    return subprocess.run(
        ["xdotool", *args], capture_output=True, text=True, timeout=2, check=True,
    ).stdout.strip()


def dialog_button(pid, label):
    window = x11("getactivewindow")
    if x11("getwindowname", window) != TITLE or x11("getwindowpid", window) != str(pid):
        return None
    desktop = pyatspi.Registry.getDesktop(0)
    for application in desktop:
        if application.get_process_id() != pid:
            continue
        for dialog in application:
            # GtkMessageDialog's AT-SPI name is "Information"; the exact
            # title and process are already checked on the active X11 window.
            if dialog.getRole() != pyatspi.ROLE_ALERT or not dialog.getState().contains(pyatspi.STATE_SHOWING):
                continue
            pending = [dialog]
            while pending:
                node = pending.pop()
                state = node.getState()
                if node.name == label and node.getRole() == pyatspi.ROLE_PUSH_BUTTON and all(
                    state.contains(flag) for flag in (pyatspi.STATE_SHOWING, pyatspi.STATE_SENSITIVE)
                ):
                    return window, node
                pending.extend(node)
    return None


mode, process_id, label = sys.argv[1:]
if mode not in ("observe", "choose") or label not in ("Cancel", "Install viewer"):
    raise SystemExit("Expected observe or choose and a bundled viewer consent button.")
pid = int(process_id)
deadline = time.monotonic() + 10
last_error = None
while time.monotonic() < deadline:
    # X can report no match or a transient BadWindow while GTK maps/unmaps.
    try:
        result = dialog_button(pid, label)
    except (GLib.Error, LookupError, RuntimeError, subprocess.SubprocessError) as error:
        last_error = error
        result = None
    if result:
        window, button = result
        if mode == "observe":
            break
        # Repeat the foreground check just before performing the single native action.
        try:
            ready = x11("getactivewindow") == window and x11("getwindowpid", window) == str(pid)
        except subprocess.SubprocessError as error:
            last_error = error
            ready = False
        if ready:
            action = button.queryAction()
            if action.nActions != 1 or not action.doAction(0):
                raise SystemExit(f"Could not activate native consent button {label!r}.")
            break
    time.sleep(0.1)
else:
    raise SystemExit(f"Timed out waiting for native consent button {label!r}. Last error: {last_error}")
print(json.dumps({"mode": mode, "window": window, "button": label}))
