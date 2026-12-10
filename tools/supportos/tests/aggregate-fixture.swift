// Exercise the actual SupportOS fixture with native WebKit and an unmodified
// quicklook-render.js extracted from a verified MarkWriter package.
import AppKit
import CryptoKit
import Foundation

@objc(PreviewProvider)
final class PreviewProvider: NSObject {}

@main
struct AggregateFixtureTests {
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
        let args = Array(CommandLine.arguments.dropFirst())
        try require(args.count == 2, "Pass the bundled quicklook-render.js and components.md")
        let script = URL(fileURLWithPath: args[0])
        let component = try String(contentsOfFile: args[1], encoding: .utf8)
        let original = fences(component)
        try require(original.map { $0.utf8.count } == [127], "Unexpected unchanged component fence")

        let oldPadding = String(repeating: " ", count: 8192 - component.utf8.count)
        let legacy = component.replacingOccurrences(of: "@enduml", with: oldPadding + "@enduml")
        let legacySources = fences(legacy)
        try require(legacySources.map { $0.utf8.count } == [8154], "Legacy negative exceeds a different byte limit")
        var report: [[String: Any]] = [
            try await verify("legacy-long-line", legacy, script: script, imageCount: 0, visible: legacySources),
            try await verify("short-alone", component, script: script, imageCount: 1, visible: []),
        ]

        guard let aggregate = supportOSAggregateFixture(component) else {
            throw failure("Could not build the aggregate fixture")
        }
        let sources = fences(aggregate)
        let bytes = sources.map { $0.utf8.count }
        try require(bytes == [8154, 8154, 127] && sources[0] == sources[1] && Array(sources.suffix(1)) == original,
                    "Aggregate changed fence sizes or the unchanged third source")
        let pair = sources.prefix(2).map { "```plantuml\n" + $0 + "```\n" }.joined(separator: "\n")
        report.append(try await verify("padded-pair", pair, script: script, imageCount: 2, visible: []))
        report.append(try await verify("aggregate-limit", aggregate, script: script, imageCount: 2, visible: original))
        let slots = Array(repeating: component, count: 5).joined(separator: "\n")
        report.append(try await verify("diagram-count-control", slots, script: script, imageCount: 4, visible: original))
        try require(sources.allSatisfy { source in
            let lines = source.components(separatedBy: "\n")
            return lines.count <= 200 && lines.allSatisfy { $0.utf8.count <= 139 } && lines.contains("@enduml")
        }, "Aggregate padding exceeded its line bounds or displaced @enduml")
        let scriptBytes = try Data(contentsOf: script)
        let result: [String: Any] = [
            "passed": true, "surface": "direct-packaged-webkit", "cases": report,
            "rendererSHA256": sha256(scriptBytes),
        ]
        let json = try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: json, as: UTF8.self))
    }

    @MainActor private static func verify(_ name: String, _ markdown: String, script: URL,
                                          imageCount: Int, visible: [String]) async throws -> [String: Any] {
        let fallback = PreviewRenderer.render(data: Data(markdown.utf8), extension: "md",
                                              filename: name + ".md", lineNumbers: false)
        guard let enriched = await QuickLookWebRenderer.enrich(fallback, markdown: markdown, scriptURL: script) else {
            throw failure("\(name): native WebKit did not complete enrichment")
        }
        let inspectable = enriched.replacingOccurrences(of: "<details>", with: "<div data-diagram-source=\"yes\">")
                                  .replacingOccurrences(of: "</details>", with: "</div>")
        let document = try XMLDocument(xmlString: inspectable, options: [.documentTidyHTML, .nodeLoadExternalEntitiesNever])
        let images = try document.nodes(forXPath: "//img")
        try require(images.count == imageCount, "\(name): expected \(imageCount) diagrams, found \(images.count)")
        let pngPrefix = "data:image/png;base64,"
        for image in images {
            guard let element = image as? XMLElement, element.attribute(forName: "alt")?.stringValue == "PlantUML diagram",
                  let src = element.attribute(forName: "src")?.stringValue, src.hasPrefix(pngPrefix),
                  let png = Data(base64Encoded: String(src.dropFirst(pngPrefix.count))),
                  let bitmap = NSBitmapImageRep(data: png), bitmap.pixelsWide > 0, bitmap.pixelsHigh > 0 else {
                throw failure("\(name): expected a readable inline PlantUML PNG")
            }
        }
        let sources = fences(markdown)
        let emitted = try document.nodes(forXPath: "//pre/code").compactMap(\.stringValue)
        let fallbacks = try document.nodes(forXPath: "//pre[not(ancestor::div[@data-diagram-source='yes'])]/code")
                                    .compactMap(\.stringValue)
        try require(emitted.map { Data($0.utf8) } == sources.map { Data($0.utf8) }, "\(name): changed diagram source bytes")
        try require(fallbacks.map { Data($0.utf8) } == visible.map { Data($0.utf8) }, "\(name): unexpected visible fallback source")
        let lines = sources.map { $0.components(separatedBy: "\n") }
        return ["name": name, "images": images.count, "fenceBytes": sources.map { $0.utf8.count },
                "fenceLines": lines.map(\.count),
                "longestLinesInBytes": lines.map { $0.map { $0.utf8.count }.max() ?? 0 },
                "visibleFallbackSHA256": fallbacks.map { sha256(Data($0.utf8)) }, "exactSourceBytes": true]
    }

    private static func fences(_ markdown: String) -> [String] {
        markdown.components(separatedBy: "```").enumerated().compactMap { index, part in
            guard index % 2 == 1, let newline = part.firstIndex(of: "\n") else { return nil }
            return String(part[part.index(after: newline)...])
        }
    }

    private static func require(_ condition: Bool, _ message: String) throws {
        if !condition { throw failure(message) }
    }

    private static func sha256(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    private static func failure(_ message: String) -> NSError {
        NSError(domain: "SupportOSAggregateFixtureTest", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
