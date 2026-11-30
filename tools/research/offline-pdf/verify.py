#!/usr/bin/env python3
"""Independently inspect the synthetic PDF with Poppler and PDFKit."""

import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess

UNICODE = "café, naïve, Zürich, Ελληνικά, δοκιμή. Units: 16 µm."
TABLE = (
    "Route Owner Status",
    "TableRouteNorth TableOwnerMira TableStatusReady",
    "TableRouteSouth TableOwnerTheo TableStatusWaiting",
)
DIAGRAM_LABELS = (
    "SequenceClient", "SequenceWorker", "SequenceRequest", "SequenceResponse",
    "GraphSource", "GraphTransform", "GraphResult", "PDF_FIXTURE_END.",
)


def read_command(command):
    return subprocess.run(
        command, check=True, capture_output=True, encoding="utf-8", timeout=15, env={**os.environ, "LC_ALL": "C"}
    ).stdout


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("evidence_dir", type=Path, help="new directory for text, image summary and page rasters")
    args = parser.parse_args()
    pdf = args.pdf.resolve(strict=True)
    metrics = read_command(["pdfinfo", "-f", "1", "-l", "4", "-box", pdf])
    require(re.search(r"^Pages:\s+4$", metrics, re.MULTILINE), "expected four PDF pages")
    page_sizes = re.findall(r"^Page\s+\d+ size:\s+(\d+) x (\d+) pts \(A4\)$", metrics, re.MULTILINE)
    require(page_sizes == [("595", "842")] * 4, "expected all pages to be A4")

    contents = read_command(["pdftotext", "-enc", "UTF-8", "-layout", pdf, "-"])
    *pages, final = contents.split("\f")
    require(len(pages) == 4 and final == "", "expected four extracted text pages")
    require(UNICODE in pages[0], "Unicode code points changed during PDF extraction")
    page_one_lines = [" ".join(line.split()) for line in pages[0].splitlines()]
    require(all(row in page_one_lines for row in TABLE), "expected all table rows on page 1")
    code_rows = []
    for page in pages[1:3]:
        rows = re.findall(r'^\s*row_(\d{2}) = encode\("batch-(\d{2})"\)\s+# PDF_ROW_(\d{2})$', page, re.MULTILINE)
        require(rows, "expected the continuous code block to span pages 2 and 3")
        code_rows.extend(rows)
    expected_rows = [(f"{i:02d}",) * 3 for i in range(1, 67)]
    require(code_rows == expected_rows and "PDF_CODE_END." in pages[2], "code rows changed, repeated or vanished")
    require(all(label in pages[3] for label in DIAGRAM_LABELS), "missing SVG label or final marker on page 4")

    images = read_command(["pdfimages", "-list", pdf])
    image_rows = [entry.split()[:5] for entry in images.splitlines()[2:]]
    require(image_rows == [["1", "0", "image", "192", "72"]], "expected one embedded PNG on page 1")
    selection_script = Path(__file__).with_name("VerifySelection.swift")
    selection = read_command(["/usr/bin/xcrun", "swift", selection_script, pdf])

    args.evidence_dir.mkdir()
    for name, data in {"pdfinfo.txt": metrics, "text.txt": contents, "images.txt": images, "selection.txt": selection}.items():
        (args.evidence_dir / name).write_text(data, encoding="utf-8")
    prefix = args.evidence_dir / "page"
    subprocess.run(["pdftoppm", "-r", "105", "-png", pdf, prefix], check=True, timeout=15)
    hashes = [f"{digest(pdf)}  {args.pdf.name}"]
    for index in range(1, 5):
        page = args.evidence_dir / f"page-{index}.png"
        hashes.append(f"{digest(page)}  {page.name}")
    (args.evidence_dir / "SHA256SUMS").write_text("\n".join(hashes) + "\n", encoding="utf-8")
    print(selection.strip())
    print("Verified four A4 pages, 66 code rows, both table rows, seven SVG labels and the embedded image")


if __name__ == "__main__":
    main()
