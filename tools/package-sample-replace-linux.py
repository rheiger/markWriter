#!/usr/bin/env python3
"""Invoke the named button on the real sample replacement dialog in Xvfb."""
import time

from gi.repository import GLib
import pyatspi

until = time.monotonic() + 12
while time.monotonic() < until:
    try:
        for application in pyatspi.Registry.getDesktop(0):
            for dialog in application:
                if not (dialog.name == "Replace Existing Sample ZIP?"
                        and dialog.getState().contains(pyatspi.STATE_SHOWING)):
                    continue
                pending = [dialog]
                while pending:
                    item = pending.pop()
                    if item.name == "Replace" and item.getRoleName() == "push button":
                        if item.queryAction().doAction(0):
                            raise SystemExit(0)
                    pending.extend(item)
    except (GLib.Error, LookupError, NotImplementedError, RuntimeError):
        pass
    time.sleep(0.1)
raise SystemExit("The owned GTK sample replacement dialog did not expose a Replace button")
