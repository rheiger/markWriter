"""Exercise the real Open With audit with isolated XDG files and fake UI boundaries."""
import importlib.util
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


class ChoiceTests(unittest.TestCase):
    def run_audit(self, mode, change_at=None):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            config = root / "config"
            config.mkdir()
            env = {
                "MARKWRITER_ASSOCIATION_ROOT": temp,
                "MARKWRITER_ASSOCIATION_EVIDENCE": temp,
                "XDG_CONFIG_HOME": str(config),
                "XDG_DATA_HOME": str(root / "data"),
            }
            gio = Mock()
            gio.File.new_for_path.return_value.query_info.return_value.get_content_type.return_value = "text/markdown"
            modules = {"gi": SimpleNamespace(), "gi.repository": SimpleNamespace(Gio=gio), "pyatspi": Mock()}
            with patch.dict(os.environ, env), patch.dict(sys.modules, modules):
                path = Path(__file__).with_name("ubuntu-association-desktop.py")
                spec = importlib.util.spec_from_file_location("desktop", path)
                desktop = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(desktop)

                # Hold the effective handler constant, including when the
                # chooser mistakenly persists the fallback or drops a choice.
                target = desktop.MARKWRITER if mode == "fresh" else desktop.INCUMBENT
                desktop.mime_state = lambda: {"default": target, "recommended": [desktop.MARKWRITER]}
                defaults = f"[Default Applications]\ntext/markdown={target};\n"
                prefs = config / "mimeapps.list"
                if mode == "existing":
                    prefs.write_text(defaults)

                def open_once(window, path, label, multiple=False):
                    explicit = mode == "existing"
                    if label == change_at:
                        explicit = not explicit  # Persist the fallback or lose the incumbent.
                    recent = f"[Added Associations]\ntext/markdown={desktop.MARKWRITER};\n"
                    prefs.write_text(recent + (defaults if explicit else ""))

                desktop.verify_default_dispatch = Mock(return_value=[])
                desktop.launch_files = Mock(return_value="files")
                desktop.choose_markwriter = open_once
                desktop.editor_window = Mock(return_value="123")
                desktop.command = Mock(return_value="123")
                desktop.editable_fixture = Mock()
                desktop.active_document = desktop.observe = lambda p: {"id": "owner", "content": p.read_text()}
                desktop.workspace = lambda: {"activeId": "owner"}
                desktop.dirty_checkpoint = lambda p: {
                    "id": "owner", "path": str(p), "content": "dirty-draft",
                    "isDirty": True, "savedContent": p.read_text(),
                }
                first = root / "association-fixtures" / "A Grüße 文件.md"
                desktop.documents = lambda: [desktop.dirty_checkpoint(first)]
                return desktop.audit(mode)

    def test_one_time_opens(self):
        for mode, labels in (("fresh", ["fresh", "fresh-warm"]),
                             ("existing", ["existing", "warm", "reopen", "multiselect"])):
            actions = ["cold", "warm", "reopen", "multiselect"][:len(labels)]
            with self.subTest(mode=mode):
                result = self.run_audit(mode)
                self.assertEqual(list(result["openWithChecks"]), actions)
                for check in result["openWithChecks"].values():
                    self.assertEqual(check["explicitDefaults"], result["explicitDefaults"])
                    self.assertEqual(check["default"], result["associations"]["default"])
            for action, label in zip(actions, labels):
                with self.subTest(mode=mode, action=action):
                    with self.assertRaises(AssertionError) as failure:
                        self.run_audit(mode, change_at=label)
                    self.assertEqual(failure.exception.args[0][:2], (mode, action))


if __name__ == "__main__":
    unittest.main()
