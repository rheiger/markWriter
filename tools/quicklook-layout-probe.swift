// Render synthetic Markdown through the production pipeline, with no extension
// registration. Save selectable PDFs and their pre-pagination HTML for review.
import AppKit
import Foundation

@main
struct FinderLayoutProbe {
    @MainActor static func main() async throws {
        _ = NSApplication.shared
        let args = Array(CommandLine.arguments.dropFirst())
        guard args.count >= 3 else {
            throw NSError(domain: "Expected renderer.js output-directory fixture.md ...", code: 1)
        }
        let script = URL(fileURLWithPath: args[0])
        let directory = URL(fileURLWithPath: args[1])
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        for path in args.dropFirst(2) {
            let file = URL(fileURLWithPath: path)
            let source = try String(contentsOf: file, encoding: .utf8)
            for numbered in [true, false] {
                let stem = file.deletingPathExtension().lastPathComponent + (numbered ? "-numbered" : "-plain")
                let fallback = PreviewRenderer.render(data: Data(source.utf8), extension: "md", lineNumbers: numbered)
                guard let html = await QuickLookWebRenderer.enrich(fallback, markdown: source, scriptURL: script) else {
                    throw NSError(domain: "Offline enrichment failed for " + stem, code: 2)
                }
                try html.write(to: directory.appendingPathComponent(stem + ".html"), atomically: true, encoding: .utf8)
                let data = try await FinderPDF().render(html)
                try data.write(to: directory.appendingPathComponent(stem + ".pdf"), options: .atomic)
            }
        }
    }
}
