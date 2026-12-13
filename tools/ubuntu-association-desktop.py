"""Drive the installed application from Nautilus in a disposable X11 session."""
import configparser
import csv
import io
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

from gi.repository import Gio
import pyatspi

MIME = "text/markdown"
MARKWRITER = "MarkWriter.desktop"
INCUMBENT = "markwriter-test-incumbent.desktop"
ROOT = Path(os.environ["MARKWRITER_ASSOCIATION_ROOT"])
EVIDENCE = Path(os.environ["MARKWRITER_ASSOCIATION_EVIDENCE"])


def command(*args, timeout=None):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=timeout).stdout.strip()


def wait(description, check, seconds=30):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except (LookupError, OSError, RuntimeError, json.JSONDecodeError, subprocess.CalledProcessError):
            pass
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {description}")


def descendants(node):
    yield node
    for child in node:
        yield from descendants(child)


def editable_fixture(text):
    for node in descendants(pyatspi.Registry.getDesktop(0)):
        state = node.getState()
        if not state.contains(pyatspi.STATE_SHOWING) or not state.contains(pyatspi.STATE_EDITABLE):
            continue
        try:
            accessible_text = node.queryText()
            if text in accessible_text.getText(0, accessible_text.characterCount):
                return node
        except NotImplementedError:
            continue
    return None


def click_in(window, node, button="1"):
    x, y, width, height = node.queryComponent().getExtents(pyatspi.WINDOW_COORDS)
    assert width > 0 and height > 0
    command("xdotool", "mousemove", "--window", window, str(x + width // 2), str(y + height // 2),
            "click", button)


def window_id(name):
    return command("xdotool", "search", "--onlyvisible", "--name", name).splitlines()[-1]


def editor_window():
    return command("xdotool", "search", "--onlyvisible", "--class", r"^markwriter$").splitlines()[-1]


def visible_point(pattern, screenshot, region=None):
    # GTK4 versions that do not expose the app chooser's rows through AT-SPI
    # still render those labels. Match actual visible text and retain that frame.
    def find():
        screenshot.unlink(missing_ok=True)
        arguments = ["scrot"]
        if region:
            arguments.extend(("--autoselect", ",".join(str(value) for value in region)))
        command(*arguments, str(screenshot))
        rows = csv.DictReader(io.StringIO(command("tesseract", str(screenshot), "stdout",
                                                "--psm", "6" if region else "11", "tsv")), delimiter="\t")
        lines = {}
        for row in rows:
            if row["text"]:
                key = tuple(row[column] for column in ("block_num", "par_num", "line_num"))
                lines.setdefault(key, []).append(row)
        for words in lines.values():
            label = " ".join(word["text"] for word in words)
            if re.fullmatch(pattern, label, re.IGNORECASE):
                first = words[0]
                return int(first["left"]) + int(first["width"]) // 2, int(first["top"]) + int(first["height"]) // 2
        return None

    x, y = wait(pattern, find, 12)
    if region:
        x, y = x + region[0], y + region[1]
    return x, y


def click_visible_text(pattern, screenshot, region=None):
    x, y = visible_point(pattern, screenshot, region)
    command("xdotool", "mousemove", str(x), str(y), "click", "1")


def launch_files(directory, label):
    settings = "org.gnome.nautilus.preferences"
    command("gsettings", "set", settings, "default-folder-viewer", "icon-view")
    command("gsettings", "set", settings, "default-sort-order", "name")
    command("gsettings", "set", settings, "default-sort-in-reverse-order", "false")
    command("gsettings", "set", "org.gnome.nautilus.icon-view", "default-zoom-level", "medium")
    with (EVIDENCE / f"{label}-nautilus.log").open("w") as log:
        subprocess.Popen(["nautilus", "--new-window", str(directory)], stdout=log, stderr=log)
    window = wait("Nautilus fixture window", lambda: window_id("^" + re.escape(directory.name) + "$"))
    command("xdotool", "windowactivate", "--sync", window)
    command("xdotool", "windowsize", "--sync", window, "890", "550")
    command("xdotool", "sleep", "0.5")
    return window


def fixture_tile(window, path, label):
    # At the explicitly configured grid size, four name-sorted synthetic files
    # fit on one row. Every operation below checks the exact opened path(s).
    index = sorted(path.parent.iterdir()).index(path)
    assert 0 <= index < 4
    command("xdotool", "windowactivate", "--sync", window)
    command("scrot", "--window", window, str(EVIDENCE / f"{label}-selected-tile.png"))
    x, y, _, _ = window_geometry(window)
    return x + 282 + 167 * index, y + 122


def choose_markwriter(window, path, label, multiple=False):
    tile_x, tile_y = fixture_tile(window, path, label)
    command("xdotool", "mousemove", str(tile_x), str(tile_y), "click", "1")
    if multiple:
        command("xdotool", "key", "ctrl+a")
    # Right-clicking an already selected tile leaves the whole batch selected.
    command("xdotool", "click", "3", "sleep", "0.3")
    command("scrot", str(EVIDENCE / f"{label}-context.png"))
    # Nautilus puts the chooser under the default open action. A multi-file
    # selection adds a New Folder row and separator above both open actions.
    chooser_row_offset = 100 if multiple else 54
    command("xdotool", "mousemove", str(tile_x + 45), str(tile_y + chooser_row_offset), "click", "1")
    try:
        dialog = wait("Open File dialog window", lambda: window_id(r"^Open (?:File|Items)"), 2)
    except RuntimeError:
        # Nautilus can present its chooser inside the existing Files window.
        # The embedded chooser opens with focus in its application search.
        _, title_y = visible_point(r".*Open (?:File|Items).*", EVIDENCE / f"{label}-chooser.png")
        x, y, width, height = window_geometry(window)
        command("xdotool", "type", "--clearmodifiers", "MarkWriter")
        list_top = title_y + 99
        list_height = min(392, y + height - list_top)
        click_visible_text(r"[^a-z0-9]*Mark\s*Writer[^a-z0-9]*",
                           EVIDENCE / f"{label}-chooser-labels.png",
                           (x + width // 2 - 145, list_top, 315, list_height))
    else:
        command("scrot", "--window", dialog, str(EVIDENCE / f"{label}-chooser.png"))
        if mime_state()["default"] != MARKWRITER:
            x, y, width, height = window_geometry(dialog)
            # Exclude the icons so adjacent letter strokes do not merge into them.
            click_visible_text(r"[^a-z0-9]*Mark\s*Writer[^a-z0-9]*",
                               EVIDENCE / f"{label}-chooser-labels.png",
                               (x + 74, y + 90, width - 90, height - 156))
    command("xdotool", "key", "Return")


def window_geometry(window):
    geometry = dict(line.split("=") for line in
                    command("xdotool", "getwindowgeometry", "--shell", window).splitlines())
    return tuple(int(geometry[key]) for key in ("X", "Y", "WIDTH", "HEIGHT"))


def mime_state():
    default = Gio.AppInfo.get_default_for_type(MIME, False)
    return {
        "default": default.get_id() if default else None,
        "recommended": [app.get_id() for app in Gio.AppInfo.get_recommended_for_type(MIME)],
    }


def workspace():
    return json.loads((Path(os.environ["MARKWRITER_PROFILE_DIR"]) / "workspace.json").read_text())


def documents():
    state = workspace()
    return state["documents"] + [
        doc for window in state.get("windows", []) for doc in window["workspace"]["documents"]
    ]


def observe(path):
    return next((doc for doc in documents() if doc.get("path") == str(path)), None)


def dirty_checkpoint(path):
    doc = observe(path)
    return doc if doc and doc["isDirty"] and "dirty-draft" in doc["content"] else None


def explicit_defaults():
    # Gio's effective fallback can be MarkWriter even without a user choice.
    choices = {}
    for directory in (Path(os.environ["XDG_CONFIG_HOME"]), Path(os.environ["XDG_DATA_HOME"]) / "applications"):
        for path in directory.glob("*mimeapps.list"):
            parser = configparser.ConfigParser(interpolation=None, strict=False)
            parser.read(path, encoding="utf-8")
            choice = parser.get("Default Applications", MIME, fallback="")
            if choice:
                choices[str(path.relative_to(ROOT))] = choice.rstrip(";")
    return choices


def double_click(window, path, label):
    tile_x, tile_y = fixture_tile(window, path, label)
    command("xdotool", "mousemove", str(tile_x), str(tile_y),
            "click", "--repeat", "2", "--delay", "100", "1")


def capture_visible_editor(editor, pid, path, doc, screenshot):
    # The persisted active document can precede WebKit painting it. Verify
    # the pixels of the exact frame retained as evidence, including on warm opens.
    sentinel = doc["content"].rstrip("\n")
    pending = screenshot.with_suffix(".pending.png")

    def same_owner():
        active = active_document(path)
        return (active and active["id"] == doc["id"] and active["content"] == doc["content"]
                and command("xdotool", "getwindowpid", editor, timeout=3) == str(pid))

    def capture():
        if not same_owner():
            return None
        pending.unlink(missing_ok=True)
        command("scrot", "--window", editor, str(pending), timeout=5)
        lines = command("tesseract", str(pending), "stdout", "--psm", "11", timeout=5).splitlines()
        if sentinel not in lines or not same_owner():
            return None
        pending.replace(screenshot)
        return sentinel

    try:
        return wait(f"visible {sentinel!r} in editor PID {pid}", capture, 20)
    finally:
        pending.unlink(missing_ok=True)


def verify_default_dispatch(mode, target):
    directory = ROOT / mode / "default-fixtures"
    directory.mkdir(parents=True)
    paths = [directory / "A Grüße 文件.md", directory / "B Ångström sample.markdown"]
    if mode == "selected-markdown":
        paths.reverse()
    for path in paths:
        path.write_text(f"Association {mode} {path.suffix} sentinel\n", encoding="utf-8")
        info = Gio.File.new_for_path(str(path)).query_info(
            "standard::content-type", Gio.FileQueryInfoFlags.NONE, None)
        assert info.get_content_type() == MIME, (path.name, info.get_content_type())
    before = {path: (path.read_bytes(), path.stat().st_mtime_ns) for path in paths}
    window = launch_files(directory, f"{mode}-default")
    pid = None
    observations = []
    for index, path in enumerate(paths):
        label = f"{mode}-{index}"
        log = ROOT / "incumbent-paths.txt"
        log.unlink(missing_ok=True)
        if target == MARKWRITER and not index:
            assert not (Path(os.environ["MARKWRITER_PROFILE_DIR"]) / "workspace.json").exists()
            assert subprocess.run(["xdotool", "search", "--onlyvisible", "--class", "^markwriter$"],
                                  capture_output=True).returncode == 1
        double_click(window, path, label)
        observation = {"name": path.name, "target": target, "editorPid": None}
        if target == INCUMBENT:
            wait("double-click dispatch to the incumbent", lambda: log.read_text().strip() == str(path))
        else:
            doc = wait("double-click opened the active document", lambda: active_document(path))
            assert doc["content"].encode() == before[path][0]
            editor = wait("installed MarkWriter window", editor_window)
            current = int(command("xdotool", "getwindowpid", editor))
            assert Path(f"/proc/{current}/exe").resolve() == Path("/usr/bin/markwriter").resolve()
            assert pid is None or current == pid, (pid, current)
            pid = current
            observation["editorPid"] = pid
            observation["visibleSentinel"] = capture_visible_editor(
                editor, pid, path, doc, EVIDENCE / f"{label}-editor.png")
        observations.append(observation)
    assert mime_state()["default"] == target
    for path, original in before.items():
        assert (path.read_bytes(), path.stat().st_mtime_ns) == original
    return observations


def active_document(path):
    state = workspace()
    return next((doc for doc in state["documents"] if doc.get("path") == str(path)
                 and doc["id"] == state["activeId"]), None)


def audit(mode):
    installed = mode in {"fresh", "existing", "new-install", "pre-switch", "selected-md",
                         "selected-markdown", "unselected-install", "unselected-upgrade"}
    mime = mime_state()
    assert (MARKWRITER in mime["recommended"] or mime["default"] == MARKWRITER) == installed, mime
    choices = explicit_defaults()
    phase = {"associations": mime, "explicitDefaults": choices}
    if mode.startswith("unselected-"):
        assert not choices, choices
        if mime["default"] == MARKWRITER:
            phase["doubleClicks"] = verify_default_dispatch(mode, MARKWRITER)
            assert not explicit_defaults()
        return phase
    if mode == "fresh":
        assert not choices, choices
    else:
        target = MARKWRITER if mode.startswith("selected-") else INCUMBENT
        assert mime["default"] == target, mime
        assert choices and all(value.split(";")[0] == target for value in choices.values()), choices
        phase["doubleClicks"] = verify_default_dispatch(mode, target)
        assert explicit_defaults() == choices
    if mode not in {"fresh", "existing"}:
        if mode == "rollback":
            process = subprocess.Popen(["/usr/bin/markwriter"])
            try:
                window = wait("rolled-back editor window", editor_window)
                assert int(command("xdotool", "getwindowpid", window)) == process.pid
                original_state = json.loads((EVIDENCE / "dirty-workspace.json").read_text())
                draft = next(doc for doc in original_state["documents"] if doc["isDirty"])
                restored = wait("rolled-back editor recovered dirty document", lambda: observe(Path(draft["path"])))
                assert all(restored[key] == draft[key] for key in ("id", "content", "savedContent", "isDirty"))
                phase["rolledBackEditorRecoveredDirtyOwner"] = True
            finally:
                process.terminate()
                process.wait(timeout=10)
        return phase

    # A one-time open can update Added Associations (last-used ordering).
    # Only Default Applications records an explicit choice. A new choice can
    # match the original fallback and leave Gio's effective handler unchanged.
    phase["openWithChecks"] = {}

    def check_choice(action):
        current = {"default": mime_state()["default"], "explicitDefaults": explicit_defaults()}
        phase["openWithChecks"][action] = current
        assert current["explicitDefaults"] == choices, (mode, action, choices, current)
        assert current["default"] == mime["default"], (mode, action, mime, current)

    directory = ROOT / "association-fixtures"
    directory.mkdir(exist_ok=True)
    first = directory / "A Grüße 文件.md"
    second = directory / "B Ångström sample.markdown"
    third = directory / "C café sample.md"
    fourth = directory / "D résumé sample.mkd"
    originals = {first: b"AssociationOwnerSentinel\n", second: b"AssociationSecondSentinel\n"}
    if mode == "existing":
        originals.update({third: b"AssociationThirdSentinel\n", fourth: b"AssociationFourthSentinel\n"})
    for path, source in originals.items():
        path.write_bytes(source)
        info = Gio.File.new_for_path(str(path)).query_info(
            "standard::content-type", Gio.FileQueryInfoFlags.NONE, None)
        assert info.get_content_type() == MIME, (path.name, info.get_content_type())
    baseline = {path: path.stat().st_mtime_ns for path in originals}
    window = launch_files(directory, mode)
    if mode == "fresh":
        first, second = second, first
    choose_markwriter(window, first, mode)
    owner = wait("cold shell open of Unicode Markdown", lambda: active_document(first))
    assert owner["content"].encode() == originals[first]
    check_choice("cold")
    phase["coldOpen"] = first.name
    cold_editor = wait("MarkWriter application window", editor_window)
    phase["openWithPid"] = int(command("xdotool", "getwindowpid", cold_editor))

    if mode == "fresh":
        choose_markwriter(window, second, "fresh-warm")
        opened = wait("warm Open With of .md", lambda: active_document(second))
        assert opened["content"].encode() == originals[second]
        check_choice("warm")
        phase["warmOpen"] = second.name
    if mode == "existing":
        # Edit the visible buffer in the installed WebView. Observe the dirty
        # checkpoint and active document before and after real shell dispatch.
        editor = wait("MarkWriter application window", editor_window)
        command("xdotool", "windowactivate", "--sync", editor)
        text = wait("editable fixture text", lambda: editable_fixture("AssociationOwnerSentinel"))
        if not text.queryComponent().grabFocus():
            click_in(editor, text)
        command("xdotool", "key", "End")
        command("xdotool", "type", "--clearmodifiers", " dirty-draft")
        draft = wait("dirty recovery checkpoint", lambda: dirty_checkpoint(first))
        choose_markwriter(window, second, "warm")
        second_doc = wait("warm shell open of .markdown", lambda: active_document(second))
        assert second_doc["content"].encode() == originals[second]
        check_choice("warm")
        choose_markwriter(window, first, "reopen")
        wait("reopened dirty owner selected", lambda: workspace()["activeId"] == owner["id"])
        wait("reopened editor in the foreground", lambda: command("xdotool", "getactivewindow") == editor)
        check_choice("reopen")
        choose_markwriter(window, first, "multiselect", multiple=True)
        for path in (third, fourth):
            opened = wait(f"{path.name} from one actual Nautilus multiselect", lambda: observe(path))
            assert opened["content"].encode() == originals[path]
        check_choice("multiselect")
        same_path = [doc for doc in documents() if doc.get("path") == str(first)]
        assert len(same_path) == 1
        assert same_path[0]["id"] == owner["id"] and same_path[0]["isDirty"]
        assert same_path[0]["content"] == draft["content"]
        assert same_path[0]["savedContent"].encode() == originals[first]
        phase.update({"incumbentDispatch": first.name, "warmOpen": second.name,
                      "dirtyOwnerPreserved": True, "actualMultiselect": [path.name for path in originals]})

    for path, source in originals.items():
        assert path.read_bytes() == source and path.stat().st_mtime_ns == baseline[path]
    phase["sourcePreserved"] = True
    assert int(command("xdotool", "getwindowpid", editor_window())) == phase["openWithPid"]
    phase["defaultAfterOpenWith"] = mime_state()["default"]
    phase["explicitDefaultsAfterOpenWith"] = explicit_defaults()
    assert phase["defaultAfterOpenWith"] == mime["default"], phase
    assert phase["explicitDefaultsAfterOpenWith"] == choices, phase
    return phase


if __name__ == "__main__":
    mode = sys.argv[1]
    try:
        result = audit(mode)
        (EVIDENCE / f"{mode}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        print(json.dumps(result, ensure_ascii=False))
    except Exception:
        subprocess.run(["scrot", str(EVIDENCE / f"{mode}-failure.png")], check=False)
        subprocess.run(["xdotool", "search", "--onlyvisible", "--name", ".", "getwindowname", "%@"],
                       check=False)
        raise
    finally:
        if mode in {"fresh", "existing", "selected-md", "selected-markdown",
                    "unselected-install", "unselected-upgrade"}:
            # The X server and profile belong solely to this test. Keep the
            # unsaved checkpoint as evidence and stop only this editor.
            try:
                editor_pid = int(command("xdotool", "getwindowpid", editor_window()))
                os.kill(editor_pid, signal.SIGTERM)
            except (LookupError, OSError, subprocess.CalledProcessError):
                pass
