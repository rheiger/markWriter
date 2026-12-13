// Exercise WebKit and the actual Finder PDF path without installing an extension.
import AppKit
import PDFKit
import WebKit

@main
struct LongSourcePDF {
    private static func require(_ condition: Bool, _ message: String) {
        if !condition {
            fputs("FAIL: \(message)\n", stderr)
            exit(1)
        }
    }

    @MainActor
    private static func checkSelection(_ html: String, source: String) async throws {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 540, height: 700), configuration: config)
        web.loadHTMLString(html, baseURL: nil)
        for _ in 0..<250 {
            if !web.isLoading { break }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        require(!web.isLoading, "WebKit did not load the literal preview")
        let matches = try await web.callAsyncJavaScript("""
            const pre = document.querySelector('pre'), range = document.createRange();
            range.selectNodeContents(pre);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            return pre.textContent === source && selection.toString() === source &&
                !document.querySelector('script, iframe, img, pre :not(wbr)');
            """, arguments: ["source": source], in: nil, contentWorld: .defaultClient)
        require(matches as? Bool == true, "literal text, markup or WebKit selection changed")
    }

    @MainActor
    static func main() async throws {
        NSApplication.shared.setActivationPolicy(.prohibited)
        // Keep this byte-identical to limits/over-color.m in source-fixtures.py.
        let header = "@interface Marker : NSObject\n- (void)show;\n@end\n" +
            "@implementation Marker\n- (void)show { NSLog(@\"Café\"); }\n@end\n"
        let source = header + String(repeating: "x", count: 128 * 1024) + "FINAL"
        let html = PreviewRenderer.render(data: Data(source.utf8), extension: "m")
        try await checkSelection(html, source: source)
        let mixed = "\r\nshort\tline\r\n" + String(repeating: "a", count: 4095) +
            "👩‍🔬e\u{301}</pre><script>&\"\r\n" + String(repeating: "界", count: 65_536) + "\rlast\n\n"
        try await checkSelection(PreviewRenderer.render(data: Data(mixed.utf8), extension: "mm"), source: mixed)

        let bytes = try await FinderPDF().render(html)
        guard let pdf = PDFDocument(data: bytes), let selected = pdf.selectionForEntireDocument?.string else {
            throw CocoaError(.coderInvalidValue)
        }
        let notice = "Source exceeds the 128 KiB highlighting limit. Showing literal text."
        // PDF selection includes visual line wraps. Exact source selection is checked above.
        let expected = (notice + source).filter { !$0.isWhitespace }
        var collisions = Set<Int>()
        var visible = 0
        for index in 0..<pdf.pageCount {
            guard let page = pdf.page(at: index) else { throw CocoaError(.coderInvalidValue) }
            let box = page.bounds(for: .mediaBox)
            var previous = CGRect.zero
            for i in 0..<page.numberOfCharacters {
                let glyph = page.characterBounds(at: i)
                if glyph.isEmpty { continue } // PDFKit also counts virtual line breaks.
                visible += 1
                if glyph.size.width <= 0 || !box.contains(glyph) ||
                    (abs(glyph.minY - previous.minY) < 0.5 && glyph.minX < previous.maxX - 0.5) {
                    collisions.insert(index + 1)
                }
                previous = glyph
            }
        }
        require(collisions.isEmpty, "overlapping or clipped PDF glyphs on pages \(collisions.sorted())")
        require(pdf.pageCount > 1 && pdf.pageCount <= 128 && visible >= expected.count, "missing PDF glyphs")
        require(selected.filter { !$0.isWhitespace } == expected, "PDF selection lost notice, source or tail")
        print("Long literal preview passed on \(pdf.pageCount) pages with \(visible) visible glyphs")
    }
}
