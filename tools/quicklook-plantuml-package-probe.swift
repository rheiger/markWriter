// Exercise the packaged script with the native enrichment path, without registering an app.
import AppKit
import CryptoKit
import Foundation
import PDFKit

@objc(PreviewProvider)
final class PreviewProvider: NSObject {}

private struct Dependency: Equatable {
    let from: String
    let to: String
    let label: String

    var receipt: [String: String] { ["from": from, "to": to, "label": label] }
}

private struct Fixture {
    let name: String
    let markdown: String
    let images: [String]
    let fallbackCount: Int
    var dependencies: [Dependency] = []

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

        func fixture(_ name: String, images: [String], fallbackCount: Int = 0, dependencies: [Dependency] = []) throws -> Fixture {
            let url = directory.appendingPathComponent(name + ".md")
            return try Fixture(name: name, markdown: String(contentsOf: url, encoding: .utf8),
                               images: images, fallbackCount: fallbackCount, dependencies: dependencies)
        }

        let components = try fixture("components", images: ["PlantUML diagram"], dependencies: [
            Dependency(from: "Gateway", to: "Service", label: "Calls"),
            Dependency(from: "Service", to: "Storage", label: "Writes"),
        ])
        let reverse = try fixture("reverse", images: ["PlantUML diagram"], dependencies: [
            Dependency(from: "Service", to: "Gateway", label: "Returns"),
        ])
        let mixed = try fixture("mixed", images: ["PlantUML diagram", "Mermaid diagram", "DOT diagram", "DBML diagram"],
                                fallbackCount: 1)
        let fallback = try fixture("fallback", images: [], fallbackCount: 3)

        // The first two fit. The third duplicates the successfully rendered
        // PlantUML source, so its fallback isolates the shared aggregate limit.
        let padding = String(repeating: String(repeating: " ", count: 140) + "\n", count: 41)
        let padded = components.markdown.replacingOccurrences(of: "@enduml", with: padding + "@enduml")
        let paddedDot = "```dot\ndigraph { Queue -> Worker }\n" + padding + "```\n"
        let aggregate = Fixture(name: "aggregate", markdown: [paddedDot, padded, padded].joined(separator: "\n"),
                                images: ["DOT diagram", "PlantUML diagram"], fallbackCount: 1)
        let aggregateLengths = aggregate.sources.map { $0.utf8.count }
        try require(aggregateLengths.count == 3 && aggregateLengths.allSatisfy { $0 < 8192 } &&
                    aggregateLengths.prefix(2).reduce(0, +) <= 16384 && aggregateLengths.reduce(0, +) > 16384,
                    "Aggregate fixture did not exercise the intended shared boundary")
        try require(mixed.sources.count == 5 && mixed.sources.reduce(0) { $0 + $1.utf8.count } < 16384,
                    "Mixed fixture did not isolate the four shared diagram slots")

        let fifthSource = mixed.sources[4]
        let fifth = Fixture(name: "fifth-slot-control", markdown: "```plantuml\n" + fifthSource + "```\n",
                            images: ["PlantUML diagram"], fallbackCount: 0)
        _ = try verify(try await render(fifth, script: script), fixture: fifth)

        let scriptBytes = try Data(contentsOf: script)
        let scratch = FileManager.default.temporaryDirectory
            .appendingPathComponent("markwriter-quicklook-probe-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let observedScript = scratch.appendingPathComponent("quicklook-geometry-probe.js")
        try (scriptBytes + Data(geometryObserver.utf8)).write(to: observedScript)

        var cases: [[String: Any]] = []
        for fixture in [components, reverse, mixed, fallback, aggregate] {
            let started = ProcessInfo.processInfo.systemUptime
            let enriched = try await render(fixture, script: script)
            let elapsedMs = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
            let images = try verify(enriched, fixture: fixture)
            var result: [String: Any] = [
                "name": fixture.name,
                "passed": true,
                "renderMs": elapsedMs,
                "images": fixture.images,
                "sourceBlockBytes": fixture.sources.map { $0.utf8.count },
                "visibleFallbackCount": fixture.fallbackCount,
                "exactSourcePreserved": true,
            ]
            if !fixture.dependencies.isEmpty {
                let observed = try await render(fixture, script: observedScript)
                let observedImages = try verify(observed, fixture: fixture)
                try require(images == observedImages, "\(fixture.name): instrumented raster differs from unmodified package output")
                let dependencies = try verifyDependencies(observed, fixture: fixture)
                result["dependencies"] = dependencies.map(\.receipt)
                result["geometryRasterMatchedPackagedOutput"] = true
            }
            if fixture.name == "fallback" {
                // Exercise all three fences in the installed Finder gate's numbered layout.
                let numbered = try await render(fixture, script: script, lineNumbers: true)
                let pdf = try await FinderPDF().render(numbered)
                guard let document = PDFDocument(data: pdf) else {
                    throw failure("Missing fallback document")
                }
                guard document.pageCount == 1, let page = document.page(at: 0) else {
                    throw failure("Expected one numbered PDF fallback page")
                }
                // The qualified macOS 26/27 fixture is 651 pt high. An extra
                // seam changes Finder's fit-to-window scale and its copy order.
                let pageHeight = page.bounds(for: .mediaBox).height
                try require(abs(pageHeight - 651) <= 2, "Unexpected numbered fallback page height: " + String(describing: pageHeight))
                result["numberedPDFPageHeight"] = pageHeight
                // The hosted Finder Space window for this fixture is 590 by 720.
                let view = PDFView(frame: CGRect(x: 0, y: 0, width: 590, height: 720))
                view.autoScales = true
                view.document = document
                view.selectAll(nil)
                let selected = view.currentSelection?.string ?? ""
                let expected = fixture.sources.map { $0.trimmingCharacters(in: .newlines) }
                let lines = selected.components(separatedBy: "\n")
                let starts = lines.indices.filter { lines[$0] == "@startuml" }
                try require(starts.count == expected.count, "Expected all fallback fences in PDF selection")
                for (start, source) in zip(starts, expected) {
                    var index = start
                    for authored in source.components(separatedBy: "\n") {
                        // PDFKit can add a line break inside a long URL. Consume
                        // only consecutive prefixes of this single authored line.
                        try require(index < lines.count, "Missing fallback source line: " + authored)
                        var line = lines[index]
                        index += 1
                        while line != authored && authored.hasPrefix(line) && index < lines.count {
                            line += lines[index]
                            index += 1
                        }
                        try require(line == authored, "Fallback source line changed: " + line)
                    }
                }
                // Different PDFKit builds either group numbers as one column or
                // interleave them with source. A full-width selection spanning the
                // third block must never pick up the decorative numbers 18–22.
                let sourceStarts = document.findString("@startuml", withOptions: [])
                let ends = document.findString("@enduml", withOptions: [])
                try require(sourceStarts.count == 3 && ends.count == 3, "Expected all fallback fence boundaries")
                let block = sourceStarts[2].bounds(for: page).union(ends[2].bounds(for: page))
                let width = page.bounds(for: .mediaBox).width
                let region = CGRect(x: 0, y: block.minY, width: width, height: block.height)
                let selectedBlock = page.selection(for: region)?.string ?? ""
                try require(selectedBlock == expected[2], "Gutter interleaved in selected third fallback block: " + selectedBlock)
                result["verifiedPDFSourceBlocks"] = expected.count
                result["numberedPDFSelectionSha256"] = SHA256.hash(data: Data(selected.utf8)).map { String(format: "%02x", $0) }.joined()
            }
            if fixture.name == "mixed" {
                result["sharedDiagramSlots"] = 4
                result["fifthSourceRendersAlone"] = true
            }
            if fixture.name == "aggregate" { result["sharedAggregateSourceLimit"] = 16384 }
            cases.append(result)
        }

        let report: [String: Any] = [
            "schemaVersion": 1,
            "surface": "direct-packaged-webkit",
            "rendererSha256": SHA256.hash(data: scriptBytes).map { String(format: "%02x", $0) }.joined(),
            "cases": cases,
            "scope": "Native WebKit with the exact unmodified packaged script and production isolation. Dependency geometry from a second probe run must rasterize to the same packaged PNG.",
            "passed": true,
        ]
        let json = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: json, as: UTF8.self))
    }

    @MainActor private static func render(_ fixture: Fixture, script: URL, lineNumbers: Bool = false) async throws -> String {
        let bytes = Data(fixture.markdown.utf8)
        let fallback = PreviewRenderer.render(data: bytes, extension: "md", filename: fixture.name + ".md", lineNumbers: lineNumbers)
        guard let enriched = await QuickLookWebRenderer.enrich(fallback, markdown: fixture.markdown, scriptURL: script) else {
            throw failure("\(fixture.name): script did not complete native enrichment")
        }
        return enriched
    }

    private static func parse(_ html: String) throws -> XMLDocument {
        // Foundation's HTML tidy parser drops HTML5 details elements. Mark
        // closed disclosures with an HTML4 container before parsing.
        let inspectableHtml = html.replacingOccurrences(of: "<details>", with: "<div data-diagram-source=\"yes\">")
                                 .replacingOccurrences(of: "</details>", with: "</div>")
        return try XMLDocument(xmlString: inspectableHtml, options: [.documentTidyHTML, .nodeLoadExternalEntitiesNever])
    }

    private static func verify(_ html: String, fixture: Fixture) throws -> [Data] {
        let document = try parse(html)
        let images = try document.nodes(forXPath: "//img")
        let alt = images.compactMap { ($0 as? XMLElement)?.attribute(forName: "alt")?.stringValue }
        try require(alt == fixture.images, "\(fixture.name): unexpected diagrams \(alt)")
        let rasters = try images.map { image in
            let prefix = "data:image/png;base64,"
            guard let src = (image as? XMLElement)?.attribute(forName: "src")?.stringValue,
                  src.hasPrefix(prefix), let png = Data(base64Encoded: String(src.dropFirst(prefix.count))),
                  let bitmap = NSBitmapImageRep(data: png), bitmap.pixelsWide > 0, bitmap.pixelsHigh > 0 else {
                throw failure("\(fixture.name): output image is not a readable inline PNG")
            }
            return png
        }

        let emittedSources = try document.nodes(forXPath: "//pre/code").compactMap(\.stringValue)
        let expectedSources = fixture.sources
        try require(emittedSources == expectedSources, "\(fixture.name): emitted fence source changed")
        let visibleSources = try document.nodes(forXPath: "//pre[not(ancestor::div[@data-diagram-source='yes'])]/code").compactMap(\.stringValue)
        try require(visibleSources == Array(expectedSources.suffix(fixture.fallbackCount)),
                    "\(fixture.name): unexpected readable source fallbacks")
        let active = try document.nodes(forXPath: "//script | //iframe | //object | //embed | //a[@href]")
        try require(active.isEmpty, "\(fixture.name): active content in preview HTML")
        return rasters
    }

    // The packaged function rasterizes only the sanitized SVG. Observe its
    // input Blob during a second disposable WebKit run, without altering the
    // SVG, canvas, native isolation or production bundle.
    private static let geometryObserver = #"""
    ;{
        const render = globalThis.markwriterQuickLookRender;
        globalThis.markwriterQuickLookRender = async (...input) => {
            const createObjectURL = URL.createObjectURL;
            const svg = [];
            URL.createObjectURL = function (blob) {
                if (blob.type === 'image/svg+xml') svg.push(blob.text());
                return createObjectURL.call(this, blob);
            };
            try {
                const html = await render(...input);
                const evidence = document.createElement('div');
                evidence.id = 'mw-geometry-observation';
                evidence.textContent = JSON.stringify(await Promise.all(svg));
                return html.replace('</body>', evidence.outerHTML + '</body>');
            } finally {
                URL.createObjectURL = createObjectURL;
            }
        };
    }
    """#

    private static func verifyDependencies(_ html: String, fixture: Fixture) throws -> [Dependency] {
        let document = try parse(html)
        let observations = try document.nodes(forXPath: "//div[@id='mw-geometry-observation']")
        guard observations.count == 1, let raw = observations.first?.stringValue else {
            throw failure("\(fixture.name): missing sanitized SVG observation")
        }
        let svgs = try JSONDecoder().decode([String].self, from: Data(raw.utf8))
        try require(svgs.count == 1, "\(fixture.name): expected one SVG handed to rasterization")
        let svg = try XMLDocument(xmlString: svgs[0], options: [.nodeLoadExternalEntitiesNever])
        guard let root = svg.rootElement(), root.localName == "svg",
              let drawing = root.elements(forName: "g").first else {
            throw failure("\(fixture.name): missing SVG drawing")
        }

        let groups = drawing.elements(forName: "g")
        var entities: [String: CGRect] = [:]
        for group in groups where group.elements(forName: "rect").count == 4 {
            guard let name = group.elements(forName: "text").first?.stringValue, entities[name] == nil,
                  let outline = group.elements(forName: "rect").first else {
                throw failure("\(fixture.name): invalid component glyph")
            }
            let values = try ["x", "y", "width", "height"].map { try number(outline.attribute(forName: $0)?.stringValue) }
            try require(values[2] > 0 && values[3] > 0, "\(fixture.name): invalid component bounds")
            entities[name] = CGRect(x: values[0], y: values[1], width: values[2], height: values[3])
        }
        let expectedEntities = Set(fixture.dependencies.flatMap { [$0.from, $0.to] })
        try require(Set(entities.keys) == expectedEntities, "\(fixture.name): wrong component names")

        let edges = groups.filter { !$0.elements(forName: "path").isEmpty || !$0.elements(forName: "polygon").isEmpty }
        let dependencies = try edges.map { edge in
            let labels = edge.elements(forName: "text"), arrows = edge.elements(forName: "polygon")
            let connectors = edge.elements(forName: "path")
            guard labels.count == 1, let label = labels.first?.stringValue,
                  connectors.count == 1, let path = connectors.first?.attribute(forName: "d")?.stringValue,
                  arrows.count == 1, let polygon = arrows.first?.attribute(forName: "points")?.stringValue else {
                throw failure("\(fixture.name): incomplete dependency drawing")
            }
            let connector = try coordinates(path, separators: " ,MCL\n\t")
            let arrow = try coordinates(polygon, separators: " ,\n\t")
            try require(path.hasPrefix("M") && connector.count >= 2 && arrow.count == 5,
                        "\(fixture.name): invalid dependency coordinates")
            let tip = arrow[0], notch = arrow[2]
            let from = try entity(at: connector[0], entities: entities)
            let to = try entity(at: tip, entities: entities)
            let end = connector[connector.count - 1]
            let drawnLength = hypot(tip.x - notch.x, tip.y - notch.y)
            try require(from != to && drawnLength > 4 && drawnLength < 6 &&
                        hypot(end.x - notch.x, end.y - notch.y) < 0.2 &&
                        hypot(tip.x - arrow[4].x, tip.y - arrow[4].y) < 0.2 &&
                        abs((arrow[1].x - tip.x) * (arrow[3].y - tip.y) - (arrow[1].y - tip.y) * (arrow[3].x - tip.x)) > 1 &&
                        !(entities[to]?.contains(notch) ?? true),
                        "\(fixture.name): detached or reversed arrowhead")
            return Dependency(from: from, to: to, label: label)
        }
        try require(dependencies == fixture.dependencies, "\(fixture.name): wrong rendered edge, direction or exact label")
        return dependencies
    }

    private static func number(_ text: String?) throws -> Double {
        guard let text, let value = Double(text), value.isFinite, abs(value) < 100_000 else {
            throw failure("Invalid SVG geometry number")
        }
        return value
    }

    private static func coordinates(_ text: String, separators: String) throws -> [CGPoint] {
        let values = try text.split(whereSeparator: { separators.contains($0) }).map { try number(String($0)) }
        try require(values.count.isMultiple(of: 2), "Incomplete SVG coordinates")
        return stride(from: 0, to: values.count, by: 2).map { CGPoint(x: values[$0], y: values[$0 + 1]) }
    }

    private static func entity(at point: CGPoint, entities: [String: CGRect]) throws -> String {
        let owners = entities.filter { _, box in
            box.insetBy(dx: -2, dy: -2).contains(point) && !box.insetBy(dx: 2, dy: 2).contains(point)
        }
        guard owners.count == 1, let name = owners.keys.first else {
            throw failure("Dependency endpoint does not touch one component boundary")
        }
        return name
    }

    private static func failure(_ message: String) -> NSError {
        NSError(domain: "Quick Look packaged PlantUML probe", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private static func require(_ condition: Bool, _ message: String) throws {
        guard condition else { throw failure(message) }
    }
}
