# PI 2.31 captured HTML to offline PDF on Apple silicon

**Decision: proceed to a separately approved macOS product slice.** The opt-in WebKit/AppKit probe printed real MarkWriter HTML into five readable A4 pages. The capture preserved the requested document and revision while edits and the active tab changed. The next slice would pair a captured render with native Save, add installed macOS acceptance, and settle the print policy for repeating table headers, long unbreakable code and font embedding. Windows WebView2 and Ubuntu 26.04 still need separate backend and installed-app evidence. [Story #266](https://github.com/rheiger/markWriter/issues/266) · [Parent #41](https://github.com/rheiger/markWriter/issues/41) · [PI 2.29 probe](pi-2.29-offline-pdf.md)

## Capture and print inputs

Ran on Apple M5 arm64, macOS 27.3 build `26C5047e`, WebKit `22626.1.17`, Xcode 27.2 build `27B52`, SDK 27.2 and Swift 6.4.2 (`swiftlang-6.4.2.1.9`). Capture used Node 24.22.3, Playwright 1.62.1 and headless Chrome `158.0.8127.88` in a fresh context against a loopback Vite server. The verify and supervisor tools were Python 3.15.0 and Poppler 26.11.0. The tested harness revision is `563eb9980d4d512b6b41f6e194a8cd40647ce628`, with research tree `48dfd7e3002a170a6c8a611adf6185e5119ce37d`; the Swift worker blob `091f6e3c046a9c0d47cccc0757cf5b03b858b2db` is carried forward. HTML export blob `d7c4c13c07e8ac4c1218f0dfedc027f1573aae77` and store blob `51aaf5a70ce3ae6a8678ec1fcbe259c5b3726e09` match v2.30.2. Frontend lockfile SHA-256 is `bab68bf0b2c58823b340422536cc7cdf9d0b2db3b04b1f8f891b57e40e1f54d1`.

The [capture harness](../../tools/research/offline-pdf/capture.mjs) called the production store's HTML export with synthetic tab `pdf-source-tab` at revision 1, syntax highlighting on and unlabeled detection off. Before rendering completed, it advanced that tab to revision 2, activated `pdf-other-tab` at revision 0 and reversed both render settings. At the mocked Tauri write boundary, the original ID and exact Markdown bytes arrived once, while the second tab was active. Both buffers and the first tab's saved baseline retained their expected bytes. The original tab remained dirty and the second tab clean. The rendered HTML included the original markers, explicit syntax highlighting, real inline Mermaid and Graphviz WASM DOT SVGs, the embedded PNG and the table. Later revision and other-tab markers were absent. Capture took 129 ms from export invocation through render and mock handoff, with zero renderer requests observed outside loopback. This establishes browser harness coverage of store and renderer behavior. The front-end store and HTML export suites passed separately, 44 tests across two files.

| Input | Bytes | SHA-256 |
| --- | ---: | --- |
| [Synthetic Markdown](../../tools/research/offline-pdf/captured-fixture.md) | 7,554 | `f83465bf0fd82c308d9a3cb96386e7ee741fd86da58f818f50384478992256ed` |
| Captured HTML | 44,992 | `b0010b4e2ca822668965050b958e06670dbf580914f968e766fd3d069a5e42a6` |
| HTML with the CSP and print CSS | 45,780 | `c0f95a4c9b7594857b79990b67a28e921c59e9bce68f80e238ae7d8ecb18b91e` |

The [probe supervisor](../../tools/research/offline-pdf/probe.py) reads a maximum of 1 MiB of captured HTML, inserts the print policy in a private copy and keeps the source capture unchanged. The WebKit worker uses an ephemeral store, disables JavaScript and authorizes only its initial top-level `about:blank` navigation. The early CSP permits inline CSS and embedded data images and denies external resources, base URIs and forms. The worker runs under a macOS sandbox that denies network access. A separate socket connection to loopback under the same rule returned `EPERM`. This checks the probe's isolation on this host.

## A4 policy and all-page inspection

Print via the asynchronous AppKit Save operation. Use portrait A4, 36-point margins, horizontal fit and automatic vertical pagination. The [print stylesheet](../../tools/research/offline-pdf/captured-print.css) removes the export body's screen padding, uses local Avenir Next and Menlo and lets the engine paginate one flowing table and one code block. The native validator requires 2–12 pages within 1 point of A4. The supervisor enforces a 12-second worker deadline and a 16 MiB output file cap. It checks the PDF header and trailer before exclusive creation of the target.

Two prints from the same byte-identical capture completed in 0.351 s and 0.303 s, with 74,928 bytes each. PDF SHA-256 values were `91cfafd918d050dab226018d220e90e2b4781b66c8c4c706f4e811cb79c1d7c1` and `9e828fe8cf6e524b189a8b8bc96f813ac695ac8948cad7058bb73ed4c0520ccc`. The PDFs have different Quartz timestamps. Extracted text, page summaries and every rendered page matched byte-for-byte. Mermaid uses a random instance ID per capture, so repeated capture may also produce different HTML digests.

| Page | Visual inspection and independent text extraction | Raster SHA-256 |
| --- | --- | --- |
| 1 | Both Unicode mu characters, accented Latin and Greek, all four colored image bars, both Mermaid arrows and lifelines, both DOT arrows and all labels, table header and rows 01–08. | `efe22f1fe9d107bd7eb7010068761d61b1f7f9b8b6653cdfdc857e91978fcecc` |
| 2 | Table rows 09–41, with all three cells readable in every row. | `6b177d56f0c06eb2548c50c8c760e6e78bf4e0df47caf30173315e46e0b6e2c9` |
| 3 | Table row 42 closes the table. The code heading and rows 01–44 are intact. | `c7260496a110dac133ff0a9fad24f6f9b4ef722896232e07c13eb509e99c369c` |
| 4 | Code rows 45–93, with legible highlighting and no clipped lines. | `1921fccb1e752ae5f7f83bd1a1e3f3a1df4f95056618b31fdfa65af578c5ba99` |
| 5 | Code rows 94–96 and the closing marker. The remainder of the page is blank. | `7862b3bee459b972f8d05b08add52a53e94f28d6ffeeaf75f49875f4b796a713` |

Poppler verified all 42 rows and all 96 code lines in order, with exact identifiers in each cell or line and no duplicates. It reported the original 192 × 72 embedded image on page 1, alongside image/mask entries from rendering Mermaid actor effects. PDFKit selected the full Unicode phrase including distinct Greek `μ` and micro sign `µ`. Poppler reported embedded subsets of Avenir Next, Trebuchet MS, Times Roman and Menlo. Review embedding rights before distributing output from this policy. The visual review found no clipped text, image or diagram, although WebKit divided table borders at the page boundaries and printed the header only on page 1 despite the table-header-group rule. The final sparse page and table continuation behavior belong in the next print-policy decision.

## Failure controls and scope

| Control | Observed result |
| --- | --- |
| 10 ms deadline with the same captured HTML | Exit 124 after 0.012 s. The worker was killed and reaped, with no draft bytes or destination. |
| Existing destination | Exit 2. A CRLF sentinel retained its exact SHA-256 `8a30e7805a51ea301ee0f2c2e26915b7dff84f0b11e643fc40ed1df4126c518b`. |
| Destination in a missing parent | Exit 2. The parent and output stayed absent. |
| Input of 1 MiB plus one byte | Exit 2 before loading the worker. The requested output stayed absent. |

All private print directories were cleaned. The earlier static four-page fixture also passed its original verifier with the updated supervisor. Positive PDFs, captured HTML, rasters and failure logs were retained as local research receipts. The positive print operations exercised native WebKit/AppKit outside the application. The study used synthetic documents and never opened a product profile. Native menus and dialogs, installed-app workflows, product cancellation, broad font fallback and worst-case resource usage remain unqualified.

## Reproduce from the repository root

Use Apple silicon macOS with local Xcode, Python 3 and Poppler (`pdfinfo`, `pdftotext`, `pdffonts`, `pdfimages`, `pdftoppm`). Set `MARKWRITER_PDF_CHROMIUM` to an existing Chrome executable or use Playwright's installed Chromium. Set `MARKWRITER_PDF_PLAYWRIGHT` to an absolute Playwright module path. Keep its install outside the project and use the pinned frontend lockfile.

```sh
stage=$(mktemp -d "${TMPDIR:-/tmp}/markwriter-captured-pdf.XXXXXX")
npm ci --prefix frontend
npm install --prefix "$stage/runner" --no-save --package-lock=false playwright@1.62.1
export MARKWRITER_PDF_PLAYWRIGHT="$stage/runner/node_modules/playwright/index.mjs"
export MARKWRITER_PDF_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
base=tools/research/offline-pdf
node "$base/capture.mjs" "$stage/capture"
capture="$stage/capture/captured.html"
for run in a b; do
  python3 "$base/probe.py" --captured-html "$capture" "$stage/$run.pdf"
  python3 "$base/verify-captured.py" "$stage/$run.pdf" "$stage/$run"
done
cmp "$stage/a/text.txt" "$stage/b/text.txt"
for raster in "$stage/a"/page-*.png; do
  cmp "$raster" "$stage/b/${raster##*/}"
done
npm --prefix frontend run test -- --maxWorkers=2 src/store/useAppStore.test.ts src/lib/htmlExport.test.ts
```

Inspect every PNG at `$stage/a/page-*.png`. Reproduce the three destination and deadline controls and compare the sentinel bytes.

```sh
printf 'Existing destination sentinel\r\n' > "$stage/existing.pdf"
cp "$stage/existing.pdf" "$stage/sentinel"
python3 "$base/probe.py" --captured-html "$capture" "$stage/existing.pdf"
test "$?" -eq 2 && cmp "$stage/existing.pdf" "$stage/sentinel"
python3 "$base/probe.py" --captured-html "$capture" "$stage/absent/output.pdf"
test "$?" -eq 2 && test ! -e "$stage/absent"
python3 "$base/probe.py" --captured-html "$capture" --seconds 0.010 "$stage/timed-out.pdf"
test "$?" -eq 124 && test ! -e "$stage/timed-out.pdf"
```
