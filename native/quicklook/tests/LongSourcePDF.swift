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
    private static func checkSelection(_ html: String, source: String, selector: String = "pre", highlighted: Bool = false) async throws {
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
            const block = document.querySelector(selector), range = document.createRange();
            range.selectNodeContents(block);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            return block.textContent === source && selection.toString() === source &&
                !!block.querySelector('span[class^="hljs-"]') === highlighted &&
                !document.querySelector('script, iframe, img, pre :not(wbr, span, code)');
            """, arguments: ["selector": selector, "source": source, "highlighted": highlighted], in: nil, contentWorld: .defaultClient)
        require(matches as? Bool == true, "source, highlighting, markup or WebKit selection changed")
    }

    @MainActor
    private static func checkPDF(_ label: String, html: String, source: String,
                                 notice: String = "", selector: String = "pre", highlighted: Bool = false) async throws {
        try await checkSelection(html, source: source, selector: selector, highlighted: highlighted)
        let bytes = try await FinderPDF().render(html)
        guard let pdf = PDFDocument(data: bytes), let selected = pdf.selectionForEntireDocument?.string else {
            throw CocoaError(.coderInvalidValue)
        }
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
        require(collisions.isEmpty, "\(label): overlapping or clipped PDF glyphs on pages \(collisions.sorted())")
        require(pdf.pageCount > 1 && pdf.pageCount <= 128 && visible >= expected.count, "\(label): missing PDF glyphs")
        require(selected.filter { !$0.isWhitespace } == expected, "\(label): PDF selection lost notice, source or tail")
        print("\(label) passed on \(pdf.pageCount) pages with \(visible) visible glyphs")
    }

    @MainActor
    private static func checkRPMSpec(_ script: URL) async throws {
        let data = try Data(contentsOf: URL(fileURLWithPath: "native/quicklook/tests/fixtures/source/colors.spec"))
        let source = String(decoding: data, as: UTF8.self)
        guard let language = PreviewRenderer.richSourceLanguage("spec", text: source),
              let rtf = await QuickLookWebRenderer.richSource(data, language: language, scriptURL: script) else {
            require(false, "RPM fixture did not produce the early RTF reply")
            return
        }
        let styled = try NSAttributedString(data: rtf, options: [.documentType: NSAttributedString.DocumentType.rtf],
                                            documentAttributes: nil)
        require(Data(styled.string.utf8) == data, "RPM RTF lost Unicode, line endings or escapes")
        let text = styled.string as NSString
        let plain = styled.attribute(.foregroundColor, at: text.range(of: "color-demo").location, effectiveRange: nil) as? NSColor
        var colors = Set<NSColor>()
        for token in ["# RPM preview · café", "Name", "%description", "%{name}"] {
            let hit = text.range(of: token)
            var painted = NSRange()
            let color = styled.attribute(.foregroundColor, at: hit.location, effectiveRange: &painted) as? NSColor
            require(painted == hit && color != plain, "RPM RTF lost the exact colored range for \(token)")
            if let color { colors.insert(color) }
        }
        require(colors.count == 4, "RPM RTF must distinguish comment, field, section and macro")
        let scriptMacro = text.range(of: "%{name}", options: .backwards)
        let scriptColor = styled.attribute(.foregroundColor, at: scriptMacro.location, effectiveRange: nil) as? NSColor
        require(scriptColor == plain, "RPM script body must stay literal")

        let native = PreviewRenderer.render(data: data, extension: "spec")
        try await checkSelection(native, source: source)
        guard let html = await QuickLookWebRenderer.enrich(native, scriptURL: script) else { throw CocoaError(.coderInvalidValue) }
        try await checkSelection(html, source: source, highlighted: true)
        for (scope, token) in [("comment", "# RPM preview · café"), ("attr", "Name"),
                               ("keyword", "%description"), ("variable", "%{name}")] {
            require(html.contains("<span class=\"hljs-\(scope)\">\(token)</span>"), "RPM HTML lost \(scope) range")
        }

        let long = source + String(repeating: "x", count: 16_385) + "FINAL"
        let declined = await QuickLookWebRenderer.richSource(Data(long.utf8), language: language, scriptURL: script)
        require(declined == nil, "RPM long line bypassed RTF budget")
        let fallback = PreviewRenderer.render(data: Data(long.utf8), extension: "spec")
        guard let literal = await QuickLookWebRenderer.enrich(fallback, scriptURL: script) else { throw CocoaError(.coderInvalidValue) }
        require(literal.contains("Source highlighting limit exceeded"), "RPM missing fallback notice")
        try await checkSelection(literal, source: long)
        print("RPM RTF colors and ranges, HTML selection and fallback passed")
    }

    @MainActor
    static func main() async throws {
        NSApplication.shared.setActivationPolicy(.prohibited)
        // Keep this byte-identical to limits/over-color.m in source-fixtures.py.
        let header = "@interface Marker : NSObject\n- (void)show;\n@end\n" +
            "@implementation Marker\n- (void)show { NSLog(@\"Café\"); }\n@end\n"
        let source = header + String(repeating: "x", count: 128 * 1024) + "FINAL"
        let html = PreviewRenderer.render(data: Data(source.utf8), extension: "m")
        try await checkPDF("literal", html: html, source: source,
                           notice: "Source exceeds the 128 KiB highlighting limit. Showing literal text.")
        let mixed = "\r\nshort\tline\r\n" + String(repeating: "a", count: 4095) +
            "👩‍🔬e\u{301}</pre><script>&\"\r\n" + String(repeating: "界", count: 65_536) + "\rlast\n\n"
        try await checkSelection(PreviewRenderer.render(data: Data(mixed.utf8), extension: "mm"), source: mixed)

        // Below the file limit the language is recognized, but a long line can
        // still exceed the tokenizer budget. Check both with and without enrichment.
        require(CommandLine.arguments.count == 2, "expected the production quicklook-render.js")
        let script = URL(fileURLWithPath: CommandLine.arguments[1])
        try await checkRPMSpec(script)
        let run = String(repeating: "x", count: 70_000) + "FINAL"
        let recognized = header + run
        let data = Data(recognized.utf8)
        require(PreviewRenderer.richSourceLanguage("m", text: recognized) == "objectivec",
                "the fixture must exercise Objective-C detection")
        let richText = await QuickLookWebRenderer.richSource(data, language: "objectivec", scriptURL: script)
        require(richText == nil, "expected the long line to decline RTF")
        let fallback = PreviewRenderer.render(data: data, extension: "m")
        try await checkPDF("native source", html: fallback, source: recognized)
        guard let enriched = await QuickLookWebRenderer.enrich(fallback, scriptURL: script) else {
            throw CocoaError(.coderInvalidValue)
        }
        try await checkPDF("declined highlighting", html: enriched, source: recognized,
                           notice: "Source highlighting limit exceeded or tokenization failed. " +
                                   "Showing the original source without syntax color.")

        // CSS can color a line this long. Exercise the PDF route directly in
        // case a rich-text reply is unavailable and markup replaces the source.
        let css = "body { color:red; }\n/*" + run + "*/"
        let nativeCSS = PreviewRenderer.render(data: Data(css.utf8), extension: "css")
        guard let colored = await QuickLookWebRenderer.enrich(nativeCSS, scriptURL: script) else {
            throw CocoaError(.coderInvalidValue)
        }
        try await checkPDF("highlighted CSS", html: colored, source: css, highlighted: true)

        // A style transition can overlap long before WebKit splits text
        // nodes. JavaScript and TypeScript take the PDF route. A CSS form feed
        // also reaches it because the RTF path declines control bytes.
        let typed = "/*" + String(repeating: "x", count: 16_365) + "*/const final=1;\n"
        let sheet = "/*" + String(repeating: "x", count: 22_979) + "*/.tail{color:red}\u{0C}"
        for (suffix, sample) in [("js", typed), ("ts", typed), ("css", sheet)] {
            let input = Data(sample.utf8)
            if let language = PreviewRenderer.richSourceLanguage(suffix, text: sample) {
                let rich = await QuickLookWebRenderer.richSource(input, language: language, scriptURL: script)
                require(rich == nil, "\(suffix) regression must reach the PDF route")
            }
            let native = PreviewRenderer.render(data: input, extension: suffix)
            guard let styled = await QuickLookWebRenderer.enrich(native, scriptURL: script) else {
                throw CocoaError(.coderInvalidValue)
            }
            try await checkPDF("shorter highlighted \(suffix)", html: styled, source: sample, highlighted: true)
        }

        // Markdown re-renders the code from its original string and thus cannot
        // inherit the wrap opportunities from the native HTML fallback.
        let document = "~~~c\n" + run + "\n~~~\n"
        let basic = PreviewRenderer.render(data: Data(document.utf8), extension: "md")
        guard let markdown = await QuickLookWebRenderer.enrich(basic, markdown: document, scriptURL: script) else {
            throw CocoaError(.coderInvalidValue)
        }
        try await checkPDF("Markdown code", html: markdown, source: run + "\n")

        // Inline Markdown also replaces the basic preview. The page cap is
        // unchanged, so use a small heading that fits the 128-page limit.
        let bold = String(repeating: "x", count: 23_000)
        let inline = String(repeating: "x", count: 23_500)
        let link = String(repeating: "x", count: 23_750)
        let styled = "**" + bold + "**`" + inline + "`[" + link + "](safe)FINAL"
        let literalStyles = "**" + bold + "**`" + bold + "`FINAL"
        let fallbackText = PreviewRenderer.render(data: Data(literalStyles.utf8), extension: "md")
        try await checkPDF("basic Markdown", html: fallbackText, source: literalStyles,
                           notice: "Basic Markdown preview. Tables, inline formatting and diagrams appear as source.",
                           selector: "p:not(.notice)")

        for (label, selector, input, text) in [
            ("paragraph", "p", run, run),
            ("heading", "h6", "###### " + run, run),
            ("inline code", "p > code", "`" + run + "`", run),
            ("mixed styles", "p", styled, bold + inline + link + "FINAL"),
            ("shorter style change", "p", "**" + bold + "**`x`FINAL", bold + "xFINAL")
        ] {
            let native = PreviewRenderer.render(data: Data(input.utf8), extension: "md")
            guard let rich = await QuickLookWebRenderer.enrich(native, markdown: input, scriptURL: script) else {
                throw CocoaError(.coderInvalidValue)
            }
            try await checkPDF("Markdown " + label, html: rich, source: text, selector: selector)
        }
    }
}
