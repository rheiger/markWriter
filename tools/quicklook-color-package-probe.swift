// Controlled rendering with the package's exact script, independent of Finder selection.
import AppKit
import CryptoKit
import Foundation
import PDFKit
import UniformTypeIdentifiers
import WebKit

private struct Fixture: Decodable {
    let filename: String
    let language: String?
    let digest: String
    let tokens: [[String]]
    let fallback: String?
    let nativeMarkers: [String]?
}

private struct Manifest: Decodable {
    let visual: [Fixture]
    let limits: [Fixture]
}

// Use the source palette contract for RTF. HTML may flatten the same token
// classes, so its computed color is an independent HTML/PDF control.
private func richSourceColor(_ selector: String) -> [Int]? {
    switch selector {
    case ".hljs-keyword", ".hljs-type": [123, 37, 133]
    case ".hljs-string": [33, 97, 39]
    case ".hljs-number", ".hljs-built_in": [21, 91, 155]
    case ".hljs-comment": [98, 106, 114]
    case ".hljs-name", ".hljs-attr", ".hljs-selector-class": [140, 59, 13]
    case ".hljs-meta", ".hljs-variable": [108, 66, 18]
    default: nil
    }
}

private func digest(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}

private func elapsed(_ start: TimeInterval) -> Int {
    Int((ProcessInfo.processInfo.systemUptime - start) * 1_000)
}

@MainActor
private final class Inspection: NSObject, WKNavigationDelegate {
    private let view: WKWebView
    private var navigation: CheckedContinuation<Bool, Never>?

    init(dark: Bool) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 540, height: 700), configuration: config)
        view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        super.init()
        view.navigationDelegate = self
    }

    func inspect(_ html: String, source: String?, tokens: [[String]]) async throws -> [String: Any] {
        let loaded = await withCheckedContinuation { pending in
            navigation = pending
            view.loadHTMLString(html, baseURL: nil)
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.finish(false) }
        }
        guard loaded else { throw CocoaError(.fileReadUnknown) }
        let observed = try await view.callAsyncJavaScript(Self.script, arguments: [
            "expectedSource": source as Any? ?? NSNull(), "tokens": tokens,
        ], in: nil, contentWorld: .defaultClient)
        guard let value = observed as? [String: Any] else { throw CocoaError(.coderInvalidValue) }
        return value
    }

    private func finish(_ loaded: Bool) {
        guard let pending = navigation else { return }
        navigation = nil
        pending.resume(returning: loaded)
    }

    func webView(_ webView: WKWebView, didFinish: WKNavigation!) { finish(true) }
    func webView(_ webView: WKWebView, didFail: WKNavigation!, withError: Error) { finish(false) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation: WKNavigation!, withError: Error) { finish(false) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(false) }

    private static let script = """
        const pre = document.querySelector('pre');
        const foreground = pre ? getComputedStyle(pre).color : getComputedStyle(document.body).color;
        const rgb = text => text.match(/[\\d.]+/g).map(Number);
        const preStyle = getComputedStyle(pre ?? document.body);
        const cssBackground = rgb(preStyle.backgroundColor);
        const pageBackground = rgb(getComputedStyle(document.body).backgroundColor);
        const alpha = cssBackground.length > 3 ? cssBackground[3] : 1;
        const background = pageBackground.slice(0, 3).map((v, i) => v * (1 - alpha) + cssBackground[i] * alpha);
        const luminance = channels => channels.slice(0, 3).map(v => {
          v /= 255;
          return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
        }).reduce((sum, value, i) => sum + value * [.2126,.7152,.0722][i], 0);
        const seen = tokens.map(([selector, value]) => {
          const match = Array.from(document.querySelectorAll(selector)).find(el => el.textContent === value);
          const color = match ? getComputedStyle(match).color : null;
          const lum = color ? [luminance(rgb(color)), luminance(background)].sort((a,b) => a-b) : null;
          return {selector, value, color, contrast: lum ? (lum[1] + .05) / (lum[0] + .05) : null};
        });
        return {exactText: expectedSource === null ? null : pre?.textContent === expectedSource,
          tokens: seen, foreground, colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
          colors: [...new Set(seen.map(row => row.color).filter(Boolean))],
          notices: Array.from(document.querySelectorAll('p.notice'), node => node.textContent),
          spans: document.querySelectorAll('pre span[class^="hljs-"]').length,
          liveImport: !!document.querySelector('link, script, iframe') ||
            Array.from(document.querySelectorAll('style')).some(node => /@import\\b/i.test(node.textContent))
        };
        """
}

@MainActor
private func pdfEvidence(_ bytes: Data, fixture: Fixture, output: URL) -> [String: Any] {
    guard let document = PDFDocument(data: bytes) else { return [:] }
    var locations: [String: [[String: Any]]] = [:]
    for index in 0..<document.pageCount {
        guard let page = document.page(at: index), let text = page.attributedString else { continue }
        for token in fixture.tokens.map({ $0[1] }) {
            let pageText = text.string as NSString
            var next = 0
            while next < pageText.length {
                let remaining = NSRange(location: next, length: pageText.length - next)
                let range = pageText.range(of: token, range: remaining)
                guard range.location != NSNotFound else { break }
                next = NSMaxRange(range)
                let color = (text.attribute(.foregroundColor, at: range.location, effectiveRange: nil) as? NSColor)?.usingColorSpace(.sRGB)
                let rgb = color.map { [$0.redComponent, $0.greenComponent, $0.blueComponent].map { Int(($0 * 255).rounded()) } }
                let rect = page.selection(for: range)?.bounds(for: page) ?? .zero
                locations[token, default: []].append([
                    "page": index + 1,
                    "color": rgb as Any? ?? NSNull(),
                    "bounds": ["x": rect.minX, "y": rect.minY, "width": rect.width, "height": rect.height],
                ])
            }
        }
    }
    try? document.string?.write(to: output, atomically: true, encoding: .utf8)
    return ["bytes": bytes.count, "pages": document.pageCount, "tokenLocations": locations]
}

@MainActor
private func textViewEvidence(_ richText: Data, source: Data, tokens: [[String]]) throws -> [String: Any] {
    let rendered = try NSAttributedString(data: richText, options: [
        .documentType: NSAttributedString.DocumentType.rtf,
    ], documentAttributes: nil)
    let view = NSTextView(frame: CGRect(x: 0, y: 0, width: 540, height: 700))
    view.textStorage?.setAttributedString(rendered)
    view.setSelectedRange(NSRange(location: 0, length: rendered.length))
    let pasteboard = NSPasteboard(name: NSPasteboard.Name("com.markwriter.finder-color-probe." + UUID().uuidString))
    defer { pasteboard.releaseGlobally() }
    let copied = view.writeSelection(to: pasteboard, types: view.writablePasteboardTypes)
    let selection = pasteboard.string(forType: .string).map { Data($0.utf8) }
    var colors: [String: [[Int]]] = [:]
    var italicTokens = Set<String>()
    for token in tokens.map({ $0[1] }) {
        let text = rendered.string as NSString
        var next = 0
        while next < text.length {
            let hit = text.range(of: token, range: NSRange(location: next, length: text.length - next))
            guard hit.location != NSNotFound else { break }
            next = NSMaxRange(hit)
            var painted = NSRange()
            if let color = (rendered.attribute(.foregroundColor, at: hit.location, effectiveRange: &painted) as? NSColor)?.usingColorSpace(.sRGB),
               NSMaxRange(painted) >= NSMaxRange(hit) {
                colors[token, default: []].append([color.redComponent, color.greenComponent, color.blueComponent]
                    .map { Int(($0 * 255).rounded()) })
            }
            var styled = NSRange()
            if let font = rendered.attribute(.font, at: hit.location, effectiveRange: &styled) as? NSFont,
               NSMaxRange(styled) >= NSMaxRange(hit), NSFontManager.shared.traits(of: font).contains(.italicFontMask) {
                italicTokens.insert(token)
            }
        }
    }
    return ["exactText": Data(rendered.string.utf8) == source, "exactSelection": copied && selection == source,
            "bytes": richText.count, "tokenColors": colors, "italicTokens": italicTokens.sorted()]
}

@main
private struct Probe {
    @MainActor static func main() async throws {
        let arguments = Array(CommandLine.arguments.dropFirst())
        guard arguments.count == 3 || arguments.count == 4 && arguments[3] == "--observe" else {
            fputs("Usage: probe QUICKLOOK_RENDER_JS FIXTURES NEW_OUTPUT [--observe]\n", stderr)
            exit(2)
        }
        let script = URL(fileURLWithPath: arguments[0])
        let root = URL(fileURLWithPath: arguments[1], isDirectory: true)
        let output = URL(fileURLWithPath: arguments[2], isDirectory: true)
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: false)
        let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: root.appendingPathComponent("manifest.json")))
        var results: [[String: Any]] = []
        var failures: [String] = []
        for (group, fixtures) in [("visual", manifest.visual), ("limits", manifest.limits)] {
            for fixture in fixtures {
                let file = root.appendingPathComponent(group).appendingPathComponent(fixture.filename)
                let data = try SafeFileReader.read(file)
                guard digest(data) == fixture.digest else { throw CocoaError(.fileReadCorruptFile) }
                let properties = try file.resourceValues(forKeys: [.contentTypeKey])
                let prefix = output.appendingPathComponent(fixture.filename)
                let markdown = fixture.language == "markdown"
                let source = PreviewRenderer.sourceText(data, extension: file.pathExtension)
                let native = PreviewRenderer.render(data: data, extension: file.pathExtension,
                                                    filename: fixture.filename, lineNumbers: markdown)
                for marker in fixture.nativeMarkers ?? [] where !native.contains(marker) {
                    failures.append("\(fixture.filename) native preview lost expected data: \(marker)")
                }
                let start = ProcessInfo.processInfo.systemUptime
                let enriched = await QuickLookWebRenderer.enrich(native, markdown: markdown ? source : nil, scriptURL: script)
                let elapsedEnrichment = elapsed(start)
                let html = enriched ?? native
                try html.write(to: prefix.appendingPathExtension("html"), atomically: true, encoding: .utf8)
                var row: [String: Any] = [
                    "file": fixture.filename, "sha256": fixture.digest, "inputBytes": data.count,
                    "actualUTType": properties.contentType?.identifier ?? "", "nativeHTMLBytes": native.utf8.count,
                    "enriched": enriched != nil, "htmlBytes": html.utf8.count, "enrichmentMilliseconds": elapsedEnrichment,
                ]
                let literalSpec = file.pathExtension == "spec" && fixture.language == nil
                if fixture.language != nil || literalSpec {
                    let original = markdown ? nil : source
                    for dark in [false, true] {
                        let theme = dark ? "dark" : "light"
                        let inspection = try await Inspection(dark: dark).inspect(html, source: original, tokens: fixture.tokens)
                        row[theme] = inspection
                        if literalSpec && inspection["spans"] as? Int != 0 {
                            failures.append("\(fixture.filename) ambiguous spec received token styles")
                        }
                        if !markdown && inspection["exactText"] as? Bool != true || inspection["liveImport"] as? Bool != false ||
                            (inspection["colors"] as? [String] ?? []).count < (fixture.tokens.isEmpty ? 0 : 2) {
                            failures.append("\(fixture.filename) \(theme) source, tokens, or offline validation failed")
                        }
                        let colors = inspection["tokens"] as? [[String: Any]] ?? []
                        if colors.contains(where: { ($0["contrast"] as? Double ?? 0) < 4.5 }) {
                            failures.append("\(fixture.filename) \(theme) token missing or below 4.5:1")
                        }
                        if let expected = fixture.fallback,
                           !((inspection["notices"] as? [String] ?? []).contains { $0.hasPrefix(expected) }) {
                            failures.append("\(fixture.filename) missing the expected fallback")
                        }
                    }
                }
                let richLanguage = source.flatMap { PreviewRenderer.richSourceLanguage(file.pathExtension, text: $0) }
                if file.pathExtension == "spec" {
                    // Finder asks for RTF before using the HTML fallback. A missing
                    // route must fail even if the separate HTML check succeeded.
                    if richLanguage != fixture.language {
                        failures.append("\(fixture.filename) unexpected RPM rich source route")
                    }
                }
                if let richLanguage {
                    row["richLanguage"] = richLanguage
                    let started = ProcessInfo.processInfo.systemUptime
                    if let richText = await QuickLookWebRenderer.richSource(data, language: richLanguage, scriptURL: script) {
                        try richText.write(to: prefix.appendingPathExtension("rtf"))
                        // Check the attribute name and the declaration's unstyled
                        // prefix too. Both "1.0" strings have their own nested scope.
                        let xmlControls = fixture.filename == "xml.plist" ? [
                            [".hljs-attr", "version"],
                            [".hljs-meta", "<?xml version="],
                        ] : []
                        let richTokens = fixture.tokens + xmlControls
                        var evidence = try textViewEvidence(richText, source: data, tokens: richTokens)
                        if evidence["exactText"] as? Bool != true || evidence["exactSelection"] as? Bool != true {
                            failures.append("\(fixture.filename) TextKit lost original text or selection")
                        }
                        let tokenColors = evidence["tokenColors"] as? [String: [[Int]]] ?? [:]
                        var expectedColors: [String: [Int]] = [:]
                        for wanted in richTokens {
                            guard wanted.count == 2, let rgb = richSourceColor(wanted[0]) else {
                                failures.append("\(fixture.filename) has no RTF palette expectation for \(wanted)")
                                continue
                            }
                            let (selector, token) = (wanted[0], wanted[1])
                            expectedColors[token] = rgb
                            let observed = tokenColors[token] ?? []
                            let bothXMLQuotes = fixture.filename == "xml.plist" && selector == ".hljs-string" && token == "\"1.0\""
                            if bothXMLQuotes ? observed != [rgb, rgb] : !observed.contains(rgb) {
                                failures.append("\(fixture.filename) RTF token \(token) lacks \(selector) color \(rgb)")
                            }
                        }
                        evidence["expectedTokenColors"] = expectedColors
                        row["richSource"] = evidence
                    } else if fixture.fallback == nil {
                        failures.append("\(fixture.filename) missing rich source reply")
                    }
                    row["richSourceMilliseconds"] = elapsed(started)
                }
                let pdfStart = ProcessInfo.processInfo.systemUptime
                do {
                    let pdf = try await FinderPDF().render(html)
                    row["pdfMilliseconds"] = elapsed(pdfStart)
                    try pdf.write(to: prefix.appendingPathExtension("pdf"))
                    let evidence = pdfEvidence(pdf, fixture: fixture, output: prefix.appendingPathExtension("pdf.txt"))
                    row["pdf"] = evidence
                    let locations = evidence["tokenLocations"] as? [String: [[String: Any]]] ?? [:]
                    let light = row["light"] as? [String: Any] ?? [:]
                    let wantedTokens = light["tokens"] as? [[String: Any]] ?? []
                    for wanted in wantedTokens {
                        let token = wanted["value"] as? String ?? ""
                        let rgb = (wanted["color"] as? String ?? "")
                            .components(separatedBy: CharacterSet.decimalDigits.inverted).compactMap(Int.init)
                        let colors = (locations[token] ?? []).compactMap { $0["color"] as? [Int] }
                        if rgb.count != 3 || !colors.contains(where: { $0 == rgb }) {
                            failures.append("\(fixture.filename) PDF lost the WebKit token color: \(token)")
                        }
                    }
                } catch {
                    if !fixture.tokens.isEmpty { failures.append("\(fixture.filename) did not generate a selectable PDF") }
                    row["pdfFallback"] = error.localizedDescription
                    row["pdfMilliseconds"] = elapsed(pdfStart)
                }
                guard digest(try SafeFileReader.read(file)) == fixture.digest else { throw CocoaError(.fileReadCorruptFile) }
                results.append(row)
                print("\(fixture.filename) html=\(html.utf8.count) enrichment=\(elapsedEnrichment)ms pdf=\(row["pdfMilliseconds"] ?? "?")ms")
            }
        }
        let comment = Data("/* FIXME: note */\n".utf8)
        var inheritance: [String: Any] = [:]
        if let rich = await QuickLookWebRenderer.richSource(comment, language: "c", scriptURL: script) {
            inheritance = try textViewEvidence(rich, source: comment, tokens: [[".hljs-doctag", "FIXME:"]])
        }
        let inheritedColors = inheritance["tokenColors"] as? [String: [[Int]]] ?? [:]
        if inheritance["exactText"] as? Bool != true || inheritance["exactSelection"] as? Bool != true ||
            !(inheritedColors["FIXME:"] ?? []).contains([108, 66, 18]) ||
            !(inheritance["italicTokens"] as? [String] ?? []).contains("FIXME:") {
            failures.append("RTF nested C doctag lost its own color or inherited italic")
        }
        let summary: [String: Any] = ["rendererSHA256": digest(try Data(contentsOf: script)),
                                     "results": results, "inheritanceControl": inheritance, "assertionFailures": failures]
        try JSONSerialization.data(withJSONObject: summary, options: [.prettyPrinted, .sortedKeys])
            .write(to: output.appendingPathComponent("results.json"))
        if !failures.isEmpty && arguments.count == 3 {
            fputs(failures.joined(separator: "\n") + "\n", stderr)
            exit(1)
        }
    }
}
