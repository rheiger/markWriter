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

    // Rasterize the gutter and, for headings, the first line of type. PDFKit selection
    // measures the body, while actual ink proves that its label still prints.
    static func printedLabel(_ digits: Int, beside text: String, in document: PDFDocument,
                             gutterDigits: Int? = nil, heading: Bool = false) throws -> ClosedRange<CGFloat> {
        guard let anchor = document.findString(text, withOptions: []).first, let page = anchor.pages.first,
              let ref = page.pageRef else { throw Mismatch(expectation: "label anchor: " + text) }
        let row = anchor.bounds(for: page).insetBy(dx: 0, dy: -3)
        let scale = 3, gutterWidth = (24 + 8 * (gutterDigits ?? digits)) * scale, height = Int(ceil(row.height)) * scale
        let width = heading ? Int(ceil(row.maxX)) * scale : gutterWidth
        var gray = [UInt8](repeating: 255, count: width * height)
        try gray.withUnsafeMutableBytes { bytes in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height,
                                          bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.none.rawValue) else {
                throw Mismatch(expectation: "gutter raster context")
            }
            context.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
            context.translateBy(x: 0, y: -row.minY)
            context.drawPDFPage(ref)
        }
        if heading {
            func inkCenter(_ columns: Range<Int>) throws -> CGFloat {
                let rows = (0..<height).filter { y in columns.contains { gray[y * width + $0] < 175 } }
                guard let first = rows.first, let last = rows.last else {
                    throw Mismatch(expectation: "printed ink beside " + text)
                }
                return CGFloat(first + last) / (2 * CGFloat(scale))
            }
            let label = try inkCenter(0..<gutterWidth)
            let title = try inkCenter(Int(row.minX) * scale..<width)
            try require(abs(label - title) <= 3.5, "heading label centered on the first line of " + text)
        }
        // Exclude isolated antialiasing and the one-point dashed underline.
        let ink = (0..<gutterWidth).filter { x in
            (0..<height).lazy.filter { gray[$0 * width + x] < 175 }.prefix(6).count == 6
        }
        guard let left = ink.first, let right = ink.last else { throw Mismatch(expectation: "visible code label") }
        let bounds = CGFloat(left) / CGFloat(scale)...CGFloat(right) / CGFloat(scale)
        try require(bounds.lowerBound >= 20 && right - left >= ((digits - 1) * 7 + 3) * scale &&
                    anchor.bounds(for: page).minX - bounds.upperBound >= 8,
                    "inset, complete glyph width and clear body gap beside " + text)
        return bounds
    }

    @MainActor static func main() async throws {
        _ = NSApplication.shared
        let args = CommandLine.arguments
        try require(args.count == 5, "expected packaged script, shared fixtures, layout fixtures and sample README")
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
        try require(page.components(separatedBy: "data-ql-equation-source").count - 1 == 5 &&
                    page.contains("∑") && !page.contains("Equation is wider"),
                    "all five equations, including the typeset long sum")
        let technicalPDF = try await FinderPDF().render(page)
        let technicalText = PDFDocument(data: technicalPDF)?.string ?? ""
        try require(technicalText.contains("∑") && !technicalText.contains("Equation is wider"),
                    "long sum fits the narrower PDF in notation")
        try require(page.contains("Mermaid diagram") && page.contains("DOT diagram"), "both technical-writing diagrams")

        let sum = technicalText.components(separatedBy: "∑").last?.components(separatedBy: "Ordinary dollars").first ?? ""
        try require(sum.components(separatedBy: "𝑥𝑖").count - 1 == 140 && sum.filter({ $0 == "+" }).count == 139,
                    "every term and addition remains selectable in the PDF")

        let layoutFixtures = URL(fileURLWithPath: args[3])
        func fixturePDF(_ name: String, numbered: Bool) async throws -> PDFDocument {
            let input = try String(contentsOf: layoutFixtures.appendingPathComponent(name + ".md"), encoding: .utf8)
            let data = try await FinderPDF().render(try await render(input, numbered: numbered))
            guard let pdf = PDFDocument(data: data) else { throw Mismatch(expectation: "readable " + name) }
            return pdf
        }
        let readme = try String(contentsOfFile: args[4], encoding: .utf8)
        let controlRows = readme.components(separatedBy: "| Control |").count - 1
        try require(controlRows > 0, "the archive README includes inventory controls")
        // In a 280-point Finder pane the card can mask 6 points of a 266-point
        // page image, or just over 12 points of the 540-point PDF. Check the
        // printed glyphs, including some clearance for rounding at small scales.
        var minimumGutterInset = CGFloat.greatestFiniteMagnitude
        for line in [1, 10, 100, 1000] {
            let sample = String(repeating: "\n", count: line - 1) + "Gutter width control"
            let data = try await FinderPDF().render(try await render(sample))
            guard let document = PDFDocument(data: data), document.pageCount == 1 else {
                throw Mismatch(expectation: "one-page gutter width control")
            }
            try require(document.string == "Gutter width control", "only the authored prose is selectable")
            let ink = try printedLabel(String(line).count, beside: "Gutter width control", in: document)
            minimumGutterInset = min(minimumGutterInset, ink.lowerBound)
        }
        let transitions = String(repeating: "\n", count: 8) + "# First boundary\n# Second boundary\n" +
            String(repeating: "\n", count: 88) + "# Third boundary\n# Fourth boundary"
        let transitionsPDF = try await FinderPDF().render(try await render(transitions))
        guard let transitionPage = PDFDocument(data: transitionsPDF), transitionPage.pageCount == 1 else {
            throw Mismatch(expectation: "single-page comparison across both digit boundaries")
        }
        try require(transitionPage.string == "First boundary\nSecond boundary\nThird boundary\nFourth boundary",
                    "all four authored anchors remain selectable in order")
        let transitionalLabels = try [(1, "First boundary"), (2, "Second boundary"),
                                      (2, "Third boundary"), (3, "Fourth boundary")].map { digits, anchor in
            try printedLabel(digits, beside: anchor, in: transitionPage, gutterDigits: 3, heading: true)
        }
        let rightEdges = transitionalLabels.map(\.upperBound)
        try require(rightEdges.max()! - rightEdges.min()! <= 2,
                    "printed gutter stays right-aligned across 9 → 10 and 99 → 100")
        let wrappedHeadings = (1...6).map { level in
            String(repeating: "#", count: level) + " Header\(level)" +
                String(repeating: " continuing", count: 14) + " End\(level)"
        }.joined(separator: "\n")
        let wrappedData = try await FinderPDF().render(try await render(wrappedHeadings))
        guard let wrapped = PDFDocument(data: wrappedData) else { throw Mismatch(expectation: "wrapped headings PDF") }
        for level in 1...6 {
            let title = "Header\(level)"
            guard let first = wrapped.findString(title, withOptions: []).first, let page = first.pages.first,
                  let last = wrapped.findString("End\(level)", withOptions: []).first,
                  last.pages.first !== page || last.bounds(for: page).midY < first.bounds(for: page).midY - 8 else {
                throw Mismatch(expectation: "wrapped heading at level \(level)")
            }
            _ = try printedLabel(1, beside: title, in: wrapped, heading: true)
        }
        for line in [2, 10, 100, 1000] {
            let sample = String(repeating: "\n", count: line - 2) + "```plantuml\n19\n```"
            let data = try await FinderPDF().render(try await render(sample))
            guard let document = PDFDocument(data: data) else { throw Mismatch(expectation: "code gutter PDF") }
            try require(document.string == "19", "authored numeric source survives without a decorative code number")
            _ = try printedLabel(String(line).count, beside: "19", in: document)
        }
        for language in ["text", "plantuml"] {
            let lines = (0..<400).map { "Step " + String($0) }
            let fenced = (["```" + language] + lines + ["```"]).joined(separator: "\n")
            let data = try await FinderPDF().render(try await render(fenced))
            guard let document = PDFDocument(data: data), document.pageCount > 1 else {
                throw Mismatch(expectation: "paginated " + language + " source")
            }
            let copied = (0..<document.pageCount).compactMap { document.page(at: $0)?.string }
                .flatMap { $0.components(separatedBy: .newlines) }.filter { !$0.isEmpty }
            try require(copied == lines, "every authored line once and in order across " + language + " page boundaries")
        }
        for numbered in [true, false] {
            let inventory = try await FinderPDF().render(try await render(readme, numbered: numbered))
            let roles = PDFDocument(data: inventory)?.findString("Control", withOptions: []) ?? []
            try require(roles.count >= controlRows && roles.allSatisfy {
                guard let page = $0.pages.first else { return false }
                let bounds = $0.bounds(for: page)
                return bounds.width > bounds.height
            }, "short inventory roles fit on one physical line in the released README")

            let table = try await fixturePDF("worksheets", numbered: numbered)
            if numbered {
                for anchor in ["Worksheet details", "Section", "Handover", "Inventory"] {
                    let ink = try printedLabel(2, beside: anchor, in: table)
                    minimumGutterInset = min(minimumGutterInset, ink.lowerBound)
                }
            }
            let first = table.page(at: 0)!
            let heads = ["Worksheet", "Pages", "Source"].compactMap {
                table.findString($0, withOptions: []).first(where: { $0.bounds(for: first).width > 0 })?.bounds(for: first).midX
            }
            try require(heads.count == 3 && heads[1] - heads[0] > 2 * (heads[2] - heads[1]),
                        "wide labels and compact count and source columns")

            let wide = try await fixturePDF("wide-numeric", numbered: numbered)
            let wideText = (wide.string ?? "").filter { !$0.isWhitespace }
            try require(wide.pageCount == 1 && wideText.contains("RowIdentifierWithNoNaturalBreakAcrossTheEntirePrintedPage") &&
                        wideText.contains("9"), "ten columns with a long identifier and compact numeric cells")

            let licensing = try await fixturePDF("licensing", numbered: numbered)
            func pagesContaining(_ word: String) -> [Int] {
                licensing.findString(word, withOptions: []).compactMap { $0.pages.first }.map(licensing.index(for:))
            }
            try require(licensing.pageCount > 1 && pagesContaining("Library").count == 2 &&
                        pagesContaining("Library") == pagesContaining("operator."),
                        "ordinary rows stay on a single page")

            let tall = try await fixturePDF("tall-row", numbered: numbered)
            let text = tall.string ?? ""
            let pattern = try NSRegularExpression(pattern: "Log[0-9]{3}")
            let labels = pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).map {
                (text as NSString).substring(with: $0.range)
            }
            try require(tall.pageCount > 1 && labels == (1...300).map { String(format: "Log%03d", $0) },
                        "all 300 oversized-row entries remain selectable in order")
        }

        // Fits the 800-point HTML reply but crosses the actual numbered PDF content width.
        let mediumFormula = #"\text{"# + String(repeating: "m", count: 44) + "}"
        let medium = try await render(["```math", mediumFormula, "```"].joined(separator: "\n"))
        try require(medium.contains("<math ") && medium.contains("data-ql-equation-source"),
                    "intermediate equation fits the HTML reply")
        let narrowData = try await FinderPDF().render(medium)
        guard let narrowDocument = PDFDocument(data: narrowData) else { throw Mismatch(expectation: "equation fallback PDF") }
        let narrowText = narrowDocument.string ?? ""
        try require(narrowText.contains("Equation is wider") && narrowText.replacingOccurrences(of: "\n", with: "").contains(mediumFormula),
                    "wrapped intermediate equation source on PDF")
        _ = try printedLabel(1, beside: #"\text{"#, in: narrowDocument)

        func verifyPDF(_ numbered: Bool) async throws -> Int {
            let html = try await render(source, numbered: numbered)
            let data = try await FinderPDF().render(html)
            guard let pdf = PDFDocument(data: data), let text = pdf.string else {
                throw Mismatch(expectation: "selectable PDF")
            }
            try require(pdf.pageCount > 1 && text.contains("Editor gutter sample") && text.contains("The final text follows"),
                        "complete multi-page Markdown")
            try require(text.contains("Diagram source") && text.contains("Draft --> Review"), "visible diagram source appendix")
            try require(pdf.findString("19", withOptions: []).isEmpty, "the decorative heading number is excluded from copy")
            guard let heading = pdf.findString("After the diagram", withOptions: []).first, let page = heading.pages.first else {
                throw Mismatch(expectation: "heading after the diagram")
            }
            if numbered { _ = try printedLabel(2, beside: "After the diagram", in: pdf) }
            else { try require(heading.bounds(for: page).minX < 20, "disabled gutter restores the left body margin") }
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
                                      "minimumGutterInsetPt": minimumGutterInset, "technicalWritingMath": 5,
                                      "technicalWritingWideFallback": 0, "softWrapGeometry": true,
                                      "transitionGutterRightEdgesPt": rightEdges]
        print(String(decoding: try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]), as: UTF8.self))
    }
}
