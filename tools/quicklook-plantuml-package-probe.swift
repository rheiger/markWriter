// Exercise the packaged script with the native enrichment path, without registering an app.
import AppKit
import Foundation

@objc(PreviewProvider)
final class PreviewProvider: NSObject {}

private struct Fixture {
    let name: String
    let markdown: String
    let images: [String]
    let fallbackCount: Int

    var sources: [String] {
        markdown.components(separatedBy: "```").enumerated().compactMap { index, chunk in
            guard index % 2 == 1, let line = chunk.firstIndex(of: "\n") else { return nil }
            return String(chunk[chunk.index(after: line)...])
        }
    }
}

@main
struct QuickLookPlantUmlPackageProbe {
    @MainActor static func main() async {
        do {
            try await run()
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }

    @MainActor private static func run() async throws {
        _ = NSApplication.shared
        let arguments = Array(CommandLine.arguments.dropFirst())
        try require(arguments.count == 2, "Expected bundled quicklook-render.js and fixture directory")
        let script = URL(fileURLWithPath: arguments[0])
        let directory = URL(fileURLWithPath: arguments[1], isDirectory: true)

        func fixture(_ name: String, images: [String], fallbackCount: Int = 0) throws -> Fixture {
            let url = directory.appendingPathComponent(name + ".md")
            return try Fixture(name: name, markdown: String(contentsOf: url, encoding: .utf8),
                               images: images, fallbackCount: fallbackCount)
        }

        let components = try fixture("components", images: ["PlantUML diagram"])
        let reverse = try fixture("reverse", images: ["PlantUML diagram"])
        let mixed = try fixture("mixed", images: ["PlantUML diagram", "Mermaid diagram", "DOT diagram", "DBML diagram"],
                                fallbackCount: 1)
        let fallback = try fixture("fallback", images: [], fallbackCount: 3)

        // Three valid diagrams below 8 KiB individually, but above 16 KiB combined.
        let padding = String(repeating: String(repeating: " ", count: 140) + "\n", count: 41)
        let padded = components.markdown.replacingOccurrences(of: "@enduml", with: padding + "@enduml")
        let aggregate = Fixture(name: "aggregate", markdown: Array(repeating: padded, count: 3).joined(separator: "\n"),
                                images: ["PlantUML diagram", "PlantUML diagram"], fallbackCount: 1)
        try require(aggregate.sources.allSatisfy { $0.utf8.count < 8192 } &&
                    aggregate.sources.reduce(0) { $0 + $1.utf8.count } > 16384,
                    "Aggregate fixture did not exercise the intended boundary")

        var timings: [String: Int] = [:]
        for fixture in [components, reverse, mixed, fallback, aggregate] {
            let bytes = Data(fixture.markdown.utf8)
            let fallback = PreviewRenderer.render(data: bytes, extension: "md", filename: fixture.name + ".md")
            let started = ProcessInfo.processInfo.systemUptime
            guard let enriched = await QuickLookWebRenderer.enrich(fallback, markdown: fixture.markdown, scriptURL: script) else {
                throw failure("\(fixture.name): packaged script did not complete native enrichment")
            }
            timings[fixture.name] = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
            try verify(enriched, fixture: fixture)
        }

        let report: [String: Any] = [
            "cases": timings,
            "scope": "Direct native WebKit with exact packaged script and production isolation",
            "passed": true,
        ]
        let json = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: json, as: UTF8.self))
    }

    private static func verify(_ html: String, fixture: Fixture) throws {
        // Foundation's HTML tidy parser drops HTML5 details elements. Mark
        // closed disclosures with an HTML4 container before parsing.
        let inspectableHtml = html.replacingOccurrences(of: "<details>", with: "<div data-diagram-source=\"yes\">")
                                 .replacingOccurrences(of: "</details>", with: "</div>")
        let document = try XMLDocument(xmlString: inspectableHtml, options: [.documentTidyHTML, .nodeLoadExternalEntitiesNever])
        let images = try document.nodes(forXPath: "//img")
        let alt = images.compactMap { ($0 as? XMLElement)?.attribute(forName: "alt")?.stringValue }
        try require(alt == fixture.images, "\(fixture.name): unexpected diagrams \(alt)")
        for image in images {
            let prefix = "data:image/png;base64,"
            guard let src = (image as? XMLElement)?.attribute(forName: "src")?.stringValue,
                  src.hasPrefix(prefix), let png = Data(base64Encoded: String(src.dropFirst(prefix.count))),
                  let bitmap = NSBitmapImageRep(data: png), bitmap.pixelsWide > 0, bitmap.pixelsHigh > 0 else {
                throw failure("\(fixture.name): output image is not a readable inline PNG")
            }
        }

        let emittedSources = try document.nodes(forXPath: "//pre/code").compactMap(\.stringValue)
        let expectedSources = fixture.sources
        try require(emittedSources == expectedSources, "\(fixture.name): emitted fence source changed")
        let visibleSources = try document.nodes(forXPath: "//pre[not(ancestor::div[@data-diagram-source='yes'])]/code").compactMap(\.stringValue)
        try require(visibleSources == Array(expectedSources.suffix(fixture.fallbackCount)),
                    "\(fixture.name): unexpected readable source fallbacks")
        let active = try document.nodes(forXPath: "//script | //iframe | //object | //embed | //a[@href]")
        try require(active.isEmpty, "\(fixture.name): active content in preview HTML")
    }

    private static func failure(_ message: String) -> NSError {
        NSError(domain: "Quick Look packaged PlantUML probe", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private static func require(_ condition: Bool, _ message: String) throws {
        guard condition else { throw failure(message) }
    }
}
