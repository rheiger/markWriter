# PI 2.29 Apple silicon offline PDF probe

**Decision: defer PDF product implementation.** The opt-in macOS experiment passed. Apple’s native WebKit/AppKit print operation generated a local four-page A4 PDF with selectable Unicode, a table, a continuous code block, a PNG, and two static diagrams. Keep the backend evidence in #253 and the PDF feature in open #41. A product slice needs approval and its own acceptance criteria. [PI #250](https://github.com/rheiger/markWriter/issues/250) · [Research #253](https://github.com/rheiger/markWriter/issues/253) · [PDF #41](https://github.com/rheiger/markWriter/issues/41) · [Research ledger #240](https://github.com/rheiger/markWriter/issues/240)

## Fixture and environment

The Linux receipt documents four A4 pages, accented Latin and Greek text, 66 code rows, a table, a PNG, two static SVGs, and exact results on Debian 13. Its HTML was unavailable in the issue, linked PI and PR, tracked history, or local research artifacts. The [reconstructed fixture](../../tools/research/offline-pdf/fixture.html) uses a new synthetic routing table, code and diagrams with the same coverage. It includes separate Greek mu (`μ`, U+03BC) and micro sign (`µ`, U+00B5) in the Unicode test line. Its SHA-256 is `c0f67276e29277188c902ee24b93952ef78e8f76269a6b5cb0b7a6b035ebf4db`. [Linux receipt](https://github.com/rheiger/markWriter/issues/41#issuecomment-7084773527) · [PI 2.10 closeout](https://github.com/rheiger/markWriter/issues/95)

Ran on Apple M5 arm64, macOS 27.3 build `26C5047e`, system WebKit `22626.1.17`, Xcode 27.2 build `27B52`, macOS SDK 27.2, Swift 6.4.2 (`swiftlang-6.4.2.1.9`), Python 3.15.0 and Poppler 26.11.0. The worker used an ephemeral WebKit data store, JavaScript disabled, a resource-denying CSP with inline CSS and embedded PNG allowed, no base URL and navigation limited to the initial `about:blank` load. The macOS test sandbox denied network access. A separate process under the same sandbox rule got `EPERM` on an attempted loopback socket connection.

## Native print and independent checks

`WKWebView.printOperation(with:)` uses AppKit’s Save disposition and a supplied local file URL. The asynchronous window-modal call keeps the main run loop available for WebKit pagination. The window stays hidden with both panels disabled. An earlier synchronous call exhausted its output cap. Upstream source suggests why the difference matters: the WebKit printing view waits for page rectangles on the worker thread and can return a placeholder range on the main thread while pagination is pending. That is an explanation consistent with the observation on this host. [WebKit API](https://developer.apple.com/documentation/webkit/wkwebview/printoperation%28with%3A%29) · [AppKit asynchronous API](https://developer.apple.com/documentation/appkit/nsprintoperation/runmodal%28for%3Adelegate%3Adidrun%3Acontextinfo%3A%29) · [WebKit printing view](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/mac/WKPrintingView.mm)

The supervisor sets a 12-second native deadline and a 16 MiB kernel file-size cap. It validates the result before creating the destination with an exclusive same-filesystem link. Core Graphics reads all pages and checks A4 dimensions. Poppler separately reads page sizes, text and embedded images and renders each page at 105 DPI. PDFKit selects the Unicode line as text.

| Page | Verified contents and visual inspection |
| --- | --- |
| 1 | Accented Latin, Greek, exact `δοκιμή` and `16 µm`, three table columns, two data rows and one 192 × 72 embedded PNG. The rows and all four colored bar groups are visible. |
| 2 | Heading and code rows 01–45. The last code row sits inside the printable area. |
| 3 | Code rows 46–66 continue from the same HTML block. The final row and `PDF_CODE_END.` are legible. All 66 rows matched, in order and exactly once. |
| 4 | Sequence and dependency diagrams, all seven extractable SVG labels, every arrow and `PDF_FIXTURE_END.`. Poppler reports the single raster image on page 1. |

Two runs completed in 0.411 s and 0.288 s after worker launch, at 65,552 bytes each. The outputs matched on both PDF bytes and the extracted text and page rasters. The PDF SHA-256 for this pair is `8473839ec6dd642f5e337a8d746c4fca76439fdd20e0a23d756161e8c644cccc`. Quartz writes creation and modification timestamps, so separate runs can produce different PDF digests with the same text and rasters. An earlier draft using Georgia extracted Greek mu as the micro sign in Poppler. The fixture uses local Avenir Next for that line, which preserved both distinct code points in Poppler and PDFKit on this host.

| Rendered page | SHA-256 |
| --- | --- |
| 1 | `dd0a0c3a7d1f095921e4640a0d32ec1003c96e5599cd50907f554fa67bc3e54e` |
| 2 | `bd1676462b9eaf741e7ecf1e68ed4117ddf6a6bdb90297029910d6c4580c980c` |
| 3 | `d9c18e3ac2a7732417fd1fd6a481d9c297681e27440cd93d2c3c7df3233f2e5d` |
| 4 | `5beb011a8f2ef368ddd860b599c58d87e34287e91a62ce3e71a17c30889eb592` |

## Reproduce from the repository root

Use local Xcode, Python 3, and Poppler’s `pdfinfo`, `pdftotext`, `pdfimages` and `pdftoppm` on `PATH`. The [probe](../../tools/research/offline-pdf/probe.py) compiles the Swift worker in private scratch. The [verifier](../../tools/research/offline-pdf/verify.py) retains the extracted evidence and all page PNGs for inspection.

```sh
stage=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-pdf.XXXXXX")
probe=tools/research/offline-pdf/probe.py
verify=tools/research/offline-pdf/verify.py
python3 "$probe" "$stage/positive-a.pdf"
python3 "$probe" "$stage/positive-b.pdf"
python3 "$verify" "$stage/positive-a.pdf" "$stage/a"
python3 "$verify" "$stage/positive-b.pdf" "$stage/b"
cmp "$stage/a/text.txt" "$stage/b/text.txt"
for page in 1 2 3 4; do
  cmp "$stage/a/page-$page.png" "$stage/b/page-$page.png" || break
done
shasum -a 256 tools/research/offline-pdf/fixture.html "$stage"/positive-*.pdf
```

Failure controls used the same fixture and worker. Each failed request left its destination absent or byte-identical and removed its private staging directory.

| Control | Observed result |
| --- | --- |
| `python3 "$probe" --synchronous-control "$stage/invalid-control.pdf"` | `SIGXFSZ` in 2.190 s, exit 125. The 16,777,216-byte draft lacked the PDF end marker and contained 66,630 provisional page objects. SHA-256 `a4a9842b4a5c7dd8c50fd3797491f5a2bc799c88bd1518129dcd4220efbc864e`. This reproduces the earlier failure with a bounded partial file. [Earlier Mac receipt](https://github.com/rheiger/markWriter/issues/41#issuecomment-6710853638) |
| `python3 "$probe" --seconds 0.010 "$stage/timed-out.pdf"` | The supervisor killed and reaped the worker in 0.012 s, exit 124. No draft bytes. |
| `python3 "$probe" "$stage/positive-a.pdf"` after a successful run | Exit 2 before print. A separate existing-file sentinel and a dangling destination symlink were also preserved. |
| `python3 "$probe" "$stage/absent/failed.pdf"` | Exit 2 before print. The nonexistent parent stayed absent. |
| SIGINT on asynchronous submission | Exit 130 in 0.249 s. Even though the 65,552-byte draft had passed native validation, the supervisor discarded it before linking the final destination. |

To reproduce the SIGINT case, send the signal to the probe process after reading the submission line. The print worker is supervised in its own process group. The 12-second deadline bounds the final wait.

```sh
python3 - "$stage/cancelled.pdf" <<'PY'
from pathlib import Path
import signal
import subprocess
import sys

output = Path(sys.argv[1])
command = [sys.executable, 'tools/research/offline-pdf/probe.py', str(output)]
with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as probe:
    for line in probe.stdout:
        print(line, end='')
        if 'Asynchronous print operation submitted' in line:
            probe.send_signal(signal.SIGINT)
            break
    remaining, _ = probe.communicate(timeout=14)
    print(remaining, end='')
    assert probe.returncode == 130 and not output.exists()
PY
```

## Scope for a later approval

A follow-up would test MarkWriter’s captured static HTML with actual Mermaid and DOT output, larger tables and code, a bounded resource envelope, print styles and font fallback. It would also need Save and cancellation in the installed macOS app, window/revision ownership, Ubuntu package and Windows backend evidence, and existing Markdown and HTML regression checks. This run established the one named Apple silicon host’s engine feasibility with static synthetic input. Font fallback, arbitrary input, worst-case memory and hostile-document controls require separate tests.

The worker links system AppKit, WebKit and Core Graphics. Poppler and PDFKit run as independent development verifiers. The source is under `tools/research/` and has no application entry point. The resulting PDFs contain subsets of local fonts, including Avenir Next, Georgia, Helvetica, Menlo and the system UI face. Verify the embedding permission of each selected face or adopt a font policy with reviewed embedding rights before distributing a product example. Keep the PDF and diagnostic rasters as locally retained research receipts. [Apple software licenses](https://www.apple.com/legal/sla/) · [Font Book font details](https://support.apple.com/guide/font-book/fntbk1001/mac) · [Poppler](https://poppler.freedesktop.org/) · [MarkWriter redistribution guidance](../roadmap.md#redistribution-in-release-planning)
