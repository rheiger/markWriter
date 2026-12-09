// Exercise the same installed script, native fallback and selectable PDF as Finder.
import AppKit
import CryptoKit
import WebKit
import PDFKit

@main
struct FinderGutterPackageProbe {
    struct Mismatch: Error { let expectation: String }
    static func require(_ condition: Bool, _ expectation: String) throws {
        if !condition { throw Mismatch(expectation: expectation) }
    }

    @MainActor static func main() async throws {
        _ = NSApplication.shared
        let args = CommandLine.arguments
        try require(args.count == 3, "expected packaged script and shared fixture directory")
        let script = URL(fileURLWithPath: args[1])
        let fixtures = URL(fileURLWithPath: args[2])
        func render(_ source: String, numbered: Bool = true) async throws -> String {
            let fallback = PreviewRenderer.render(data: Data(source.utf8), extension: "md", lineNumbers: numbered)
            guard let html = await QuickLookWebRenderer.enrich(fallback, markdown: source, scriptURL: script) else {
                throw Mismatch(expectation: "completed bundled WebKit enrichment")
            }
            return html
        }
        let source = try String(contentsOf: fixtures.appendingPathComponent("editor-gutters.md"), encoding: .utf8)
        let technical = try String(contentsOf: fixtures.appendingPathComponent("technical-writing.md"), encoding: .utf8)
        let page = try await render(technical)
        try require(page.components(separatedBy: "<math ").count - 1 == 4 && page.contains("Equation is wider"),
                    "four offline MathML blocks and a readable wide equation")
        try require(page.contains("Mermaid diagram") && page.contains("DOT diagram"), "both technical-writing diagrams")

        // Fits the 800-point HTML reply but crosses the actual numbered PDF content width.
        let mediumFormula = #"\text{"# + String(repeating: "m", count: 44) + "}"
        let medium = try await render(["```math", mediumFormula, "```"].joined(separator: "\n"))
        try require(medium.contains("<math ") && medium.contains("data-ql-equation-source"),
                    "intermediate equation fits the HTML reply")
        let narrowData = try await FinderPDF().render(medium)
        let narrowText = PDFDocument(data: narrowData)?.string ?? ""
        try require(narrowText.contains("Equation is wider") && narrowText.replacingOccurrences(of: "\n", with: "").contains(mediumFormula)
                    && narrowText.components(separatedBy: .newlines).contains("2"), "wrapped intermediate equation and source gutter on PDF")

        func verifyPDF(_ numbered: Bool) async throws -> Int {
            let html = try await render(source, numbered: numbered)
            let data = try await FinderPDF().render(html)
            guard let pdf = PDFDocument(data: data), let text = pdf.string else {
                throw Mismatch(expectation: "selectable PDF")
            }
            try require(pdf.pageCount > 1 && text.contains("Editor gutter sample") && text.contains("The final text follows"),
                        "complete multi-page Markdown")
            try require(text.contains("Diagram source") && text.contains("Draft --> Review"), "visible diagram source appendix")
            try require(text.components(separatedBy: .newlines).contains("19") == numbered, "saved preference in PDF text")
            for index in 0..<pdf.pageCount {
                let bounds = pdf.page(at: index)!.bounds(for: .mediaBox)
                try require(bounds.width == 540 && bounds.height > 0 && bounds.height <= 701, "bounded PDF page")
            }
            return pdf.pageCount
        }
        let on = try await verifyPDF(true)
        let off = try await verifyPDF(false)

        // Let WebKit find both a shared visual row and a new row after a soft
        // break. Neither Finder surface executes script in the returned HTML.
        let list = "- A reasonable stretch of prose before this word\n  severalcharacterswithoutspaces here."
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600))
        web.loadHTMLString(try await render(list), baseURL: nil)
        let timeout = Date().addingTimeInterval(4)
        while web.isLoading && Date() < timeout { try await Task.sleep(nanoseconds: 10_000_000) }
        let geometry = try await web.callAsyncJavaScript("""
            const marker = document.querySelector('[data-ql-line="2"]'), end = document.querySelector('.ql-line-end');
            const rows = new Set();
            for (let w=190; w<=700; w+=5) {
              document.body.style.width = w + 'px';
              const glyph = document.createRange();
              glyph.selectNodeContents(marker.previousSibling);
              const label = marker.getBoundingClientRect(), first = glyph.getBoundingClientRect();
              if (Math.abs(label.top - first.top) > 6) return false;
              const same = Math.abs(label.top - end.getBoundingClientRect().top) < 1;
              if (same && Number(end.style.zIndex) <= Number(marker.style.zIndex)) return false;
              rows.add(same);
            }
            return rows.size === 2;
            """, arguments: [:], in: nil, contentWorld: .defaultClient)
        try require(geometry as? Bool == true, "same-row suppression and newly wrapped continuation")
        let hash = SHA256.hash(data: try Data(contentsOf: script)).map { String(format: "%02x", $0) }.joined()
        let receipt: [String: Any] = ["passed": true, "rendererSha256": hash, "numberedPDFPages": on, "unnumberedPDFPages": off,
                                      "technicalWritingMath": 4, "technicalWritingWideFallback": 1, "softWrapGeometry": true]
        print(String(decoding: try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]), as: UTF8.self))
    }
}
