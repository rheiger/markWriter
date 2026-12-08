// Exercise the same installed script, native fallback and thumbnail snapshot as Finder.
import AppKit
import CryptoKit
import WebKit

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

        let size = CGSize(width: 446, height: 446)
        func thumbnailHash(_ numbered: Bool) async throws -> String {
            let html = try await render(source, numbered: numbered)
            try require(html.contains("data-ql-line=\"19\"") == numbered, "numbering after the diagram")
            let image = try await ThumbnailSnapshot().render(html: html, size: size, scale: 1)
            let bitmap = NSBitmapImageRep(cgImage: image)
            guard let png = bitmap.representation(using: .png, properties: [:]) else {
                throw Mismatch(expectation: "thumbnail PNG")
            }
            try require(image.width >= 446 && image.height >= 446 && png.count > 4000, "nonblank reading-size thumbnail")
            return SHA256.hash(data: png).map { String(format: "%02x", $0) }.joined()
        }
        let on = try await thumbnailHash(true)
        let off = try await thumbnailHash(false)
        try require(on != off, "distinct numbered and unnumbered thumbnail pixels")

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
        let receipt: [String: Any] = ["passed": true, "rendererSha256": hash, "thumbnailOnSha256": on, "thumbnailOffSha256": off,
                                      "technicalWritingMath": 4, "technicalWritingWideFallback": 1, "softWrapGeometry": true]
        print(String(decoding: try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]), as: UTF8.self))
    }
}
