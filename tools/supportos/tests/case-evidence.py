"""Test independently pinned Finder source and saved AX-format classification."""
import importlib.util
import json
import hashlib
import struct
import subprocess
import tempfile
import zlib
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("qualify", Path(__file__).resolve().parents[1] / "qualify.py")
q = importlib.util.module_from_spec(spec)
spec.loader.exec_module(q)


class CaseEvidence(unittest.TestCase):
    def test_consistent_wrong_source_and_reported_hash(self):
        expected = q.TOOL.parents[1] / "native/quicklook/tests/fixtures/components/components.md"
        for source, valid in ((expected.read_bytes(), True), (b"```plantuml\ncomponent Gateway\n```\n", False)):
            with tempfile.TemporaryDirectory() as folder:
                directory = Path(folder)
                (directory / "fixture.md").write_bytes(source)
                case = {"name": "app-open", "fixtureSha256": hashlib.sha256(source).hexdigest()}
                if valid:
                    self.assertEqual(q.verify_case_fixture(directory, case), ["Gateway", "Service", "Storage"])
                else:
                    with self.assertRaises(ValueError):
                        q.verify_case_fixture(directory, case)

    def test_format_is_observed_for_each_case(self):
        pdf = {"AXRole": "AXGroup", "AXSubrole": "AXSharedDocumentContainer"}
        html = {"AXRole": "AXWebArea"}
        title = {"AXRole": "AXStaticText", "AXValue": "fixture.md"}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "accessibility.json"
            for nodes, claimed, valid in [([pdf], "pdf", True), ([html], "html", True), ([pdf], "html", False),
                                          ([html], "pdf", False), ([pdf,html], "pdf", False), ([pdf,pdf], "pdf", False),
                                          ([], "html", False), ([pdf,title], "pdf", False)]:
                case = {"fixture": "fixture.md", "previewFormat": claimed}
                path.write_text(json.dumps({"AXRole": "AXWindow", "children": [title, *nodes]}))
                if valid:
                    self.assertEqual(q.verify_case_format(path, case), claimed)
                else:
                    with self.assertRaises(ValueError):
                        q.verify_case_format(path, case)

    def test_consistent_substituted_capture_bytes(self):
        def png(w, h, gray):
            def chunk(kind, data):
                return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
            return (bytes.fromhex("89504e470d0a1a0a") + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) +
                    chunk(b"IDAT", zlib.compress((b"\0" + bytes([gray]) * (3*w)) * h)) + chunk(b"IEND", b""))

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            tool = root / "replay"
            subprocess.run(["xcrun", "swiftc", "-O", "-parse-as-library", q.TOOL / "finder-pdf-viewport.swift",
                            q.TOOL / "qualification-vision.swift", "-o", tool], check=True)
            case_dir = root / "evidence/finder/app-open"
            case_dir.mkdir(parents=True)
            template = q.TOOL.parents[1] / "native/quicklook/tests/fixtures/components/components.md"
            (case_dir / "fixture.md").write_bytes(template.read_bytes())
            case = {"name": "app-open", "fixture": "sample.md", "fixtureSha256": hashlib.sha256(template.read_bytes()).hexdigest(),
                    "diagramVerification": "requires-host-accurate", "previewFormat": "pdf"}
            labels = q.verify_case_fixture(case_dir, case)
            rect = [10, 30, 300, 260]
            window = [0, 0, 400, 300]
            tree = {"AXRole": "AXWindow", "bounds": window, "children": [
                {"AXRole": "AXStaticText", "AXValue": case["fixture"]},
                {"AXRole": "AXScrollArea", "bounds": rect, "children": [
                    {"AXRole": "AXGroup", "AXSubrole": "AXSharedDocumentContainer", "bounds": rect}]}]}
            (case_dir / "accessibility.json").write_text(json.dumps(tree))
            self.assertEqual(q.verify_case_format(case_dir / "accessibility.json",case), "pdf")
            request = {"jobId": "test", "capture": "utm"}
            frame = png(400,300,255)
            proof = {"captureId": "capture", "windowBounds": window, "displayBounds": window,
                     "cropPixels": window, "frameSha256": hashlib.sha256(frame).hexdigest()}
            (root / "capture.png").write_bytes(frame)
            for window_color, pane_color in [(24,255), (255,24), (255,255)]:
                guest_window = png(400,300,window_color)
                guest_pane = png(300,260,pane_color)
                (case_dir / "preview.png").write_bytes(guest_window)
                (case_dir / "pdf-viewport.png").write_bytes(guest_pane)
                # Every supplied hash matches its file, including the substituted image.
                q.write_json(case_dir / "pdf-viewport.json", {"schemaVersion": 1, "jobId": "test", "fixture": case["fixture"],
                             "fixtureSha256": case["fixtureSha256"], "windowBounds": window, "viewportBounds": rect,
                             "cropPixels": rect, "windowSha256": hashlib.sha256(guest_window).hexdigest(),
                             "viewportSha256": hashlib.sha256(guest_pane).hexdigest()})
                if window_color != pane_color:
                    with self.assertRaisesRegex(ValueError, "different pixels"):
                        q.verify_pdf_viewport(root, request, case, proof, tool, labels)
                else:
                    # All guest pixels agree, but an all-white screenshot cannot prove the diagram.
                    with self.assertRaisesRegex(ValueError, "expected diagram caption"):
                        q.verify_pdf_viewport(root, {**request, "capture":"guest"},
                                              {**case, "diagramVerification":"verified-in-guest"}, None, tool, labels)


if __name__ == "__main__":
    unittest.main()
