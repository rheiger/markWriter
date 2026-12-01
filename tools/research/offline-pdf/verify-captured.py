#!/usr/bin/env python3
"""Verify the captured Markdown's PDF with Poppler and PDFKit."""

import argparse
import json
from pathlib import Path
import re
import subprocess

from verify import digest, read_command, require

UNICODE = "Café, naïve, Zürich, Ελληνικά, δοκιμή. Greek μ and micro µ. Units: 16 µm."
DIAGRAM_LABELS = (
    "CaptureClient", "RenderWorker", "ExportRequest", "ExportResponse",
    "CaptureSource", "TransformNode", "PrintTarget",
)
TABLE_ROW = re.compile(r"TableRoute(\d{2}) TableOwner(\d{2}) TableReady(\d{2})")
CODE_ROW = re.compile(r'row_(\d{2}) = encode\("batch-(\d{2})"\) # CapturedCode(\d{2})')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    parser.add_argument("evidence_dir", type=Path, help="new directory for extraction, fonts, images and page rasters")
    args = parser.parse_args()
    pdf = args.pdf.resolve(strict=True)
    evidence = args.evidence_dir
    evidence.mkdir()
    contents = read_command(["pdftotext", "-enc", "UTF-8", "-layout", pdf, "-"])
    *pages, final = contents.split("\f")
    require(2 <= len(pages) <= 12 and not final, "expected a bounded multipage extraction")
    metrics = read_command(["pdfinfo", "-f", "1", "-l", str(len(pages)), "-box", pdf])
    images = read_command(["pdfimages", "-list", pdf])
    fonts = read_command(["pdffonts", pdf])
    for name, data in {"pdfinfo": metrics, "text": contents, "images": images, "fonts": fonts}.items():
        (evidence / f"{name}.txt").write_text(data, encoding="utf-8")
    subprocess.run(["pdftoppm", "-r", "105", "-png", pdf, evidence / "page"], check=True, timeout=15)
    raster_names = sorted(evidence.glob("page-*.png"))
    require(len(raster_names) == len(pages), "all pages must be rasterized for visual review")
    hashes = [f"{digest(pdf)}  {pdf.name}"]
    hashes.extend(f"{digest(path)}  {path.name}" for path in raster_names)
    (evidence / "SHA256SUMS").write_text("\n".join(hashes) + "\n", encoding="utf-8")

    sizes = re.findall(r"^Page\s+\d+ size:\s+(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?) pts", metrics, re.MULTILINE)
    require(len(sizes) == len(pages) and all(abs(float(w) - 595.28) < 1 and abs(float(h) - 841.89) < 1
                                            for w, h in sizes), "expected every page to be A4")
    require("CaptureOriginalMarker. " + UNICODE in pages[0], "captured Unicode changed or vanished")
    require(contents.count("CaptureOriginalMarker.") == 1 and contents.count("CaptureOriginalEnd.") == 1
            and "CaptureOriginalEnd." in pages[-1], "original capture markers changed, repeated or vanished")
    require("CaptureNewerMarker" not in contents and "CaptureOtherTabMarker" not in contents,
            "newer text or the active tab leaked into the output")
    require(all(label in pages[0] for label in DIAGRAM_LABELS), "missing diagram labels")
    raster_images = [line.split()[:5] for line in images.splitlines()[2:]]
    require(raster_images.count(["1", "0", "image", "192", "72"]) == 1, "missing original embedded image")

    table_rows, code_rows, page_receipt = [], [], []
    for index, page in enumerate(pages, 1):
        lines = [" ".join(line.split()) for line in page.splitlines()]
        table = [match.groups() for line in lines if (match := TABLE_ROW.fullmatch(line))]
        code = [match.groups() for line in lines if (match := CODE_ROW.fullmatch(line))]
        table_rows.extend(table)
        code_rows.extend(code)
        page_receipt.append({
            "page": index,
            "tableRows": [row[0] for row in table],
            "codeRows": [row[0] for row in code],
            "tableHeader": "Route Owner State" in lines,
        })
    require(table_rows == [(f"{i:02}",) * 3 for i in range(1, 43)], "table rows changed, repeated or vanished")
    require(code_rows == [(f"{i:02}",) * 3 for i in range(1, 97)], "code rows changed, repeated or vanished")
    require(page_receipt[0]["tableHeader"], "missing table headers")
    require(sum(bool(page["tableRows"]) for page in page_receipt) > 1, "expected the table to span multiple pages")
    require(sum(bool(page["codeRows"]) for page in page_receipt) > 1, "expected code to span multiple pages")
    selection = read_command(["/usr/bin/xcrun", "swift", Path(__file__).with_name("VerifySelection.swift"), pdf, UNICODE])
    (evidence / "selection.txt").write_text(selection, encoding="utf-8")
    (evidence / "pages.json").write_text(json.dumps(page_receipt, indent=2) + "\n", encoding="utf-8")
    print(selection.strip())
    print(f"Verified {len(pages)} A4 pages, all 42 table and 96 code rows, diagram text and the embedded image")


if __name__ == "__main__":
    main()
