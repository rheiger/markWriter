// Parse the bytes saved by the real export dialog. Foundation parses HTML as
// data, with no WebView, script execution or external entity loading.
import Foundation

struct MacOSAppAcceptanceError: LocalizedError {
    let errorDescription: String?
    let category: String

    init(_ message: String, category: String = "assertion") {
        errorDescription = message
        self.category = category
    }
}

func macOSAppRequire(_ condition: Bool, _ message: String) throws {
    guard condition else { throw MacOSAppAcceptanceError(message) }
}

let macOSAppRejectedSource = """
@startuml
component Client
Client --> Missing: Unresolved
@enduml
"""

private extension XMLElement {
    var tag: String { (localName ?? name ?? "").lowercased() }
    var elements: [XMLElement] { (children ?? []).compactMap { $0 as? XMLElement } }
    func field(_ name: String) -> String? {
        attributes?.first { $0.name?.lowercased() == name }?.stringValue
    }

    var descendants: [XMLElement] { [self] + elements.flatMap(\.descendants) }
}

private struct MacOSAppPoint: Encodable {
    let x: Double
    let y: Double

    func distance(to other: Self) -> Double { hypot(x - other.x, y - other.y) }
}

private struct MacOSAppBox: Encodable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double

    func contains(_ point: MacOSAppPoint) -> Bool {
        point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height
    }

    func boundaryDistance(from point: MacOSAppPoint) -> Double {
        let dx = max(x - point.x, 0, point.x - x - width)
        let dy = max(y - point.y, 0, point.y - y - height)
        if dx > 0 || dy > 0 { return hypot(dx, dy) }
        return min(point.x - x, x + width - point.x, point.y - y, y + height - point.y)
    }
}

struct MacOSAppExportEvidence: Encodable {
    struct Dependency: Encodable {
        let from: String
        let to: String
        let label: String
        fileprivate let connectorStart: MacOSAppPoint
        fileprivate let connectorEnd: MacOSAppPoint
        fileprivate let arrowTip: MacOSAppPoint
    }

    let inlineSVGs: Int
    let viewport: [Double]
    fileprivate let componentBoxes: [String: MacOSAppBox]
    let dependencies: [Dependency]
    let rejectedSource: String
    let ordinaryHref: String
    let scriptAndExternalResourcesAbsent: Bool
}

func verifyMacOSAppExport(_ file: URL, edited: Bool = true) throws -> MacOSAppExportEvidence {
    let bytes = try Data(contentsOf: file)
    try macOSAppRequire(!bytes.isEmpty && bytes.count <= 1_048_576, "Export size must be within 1 MiB")
    // The export serializes a fixed HTML head and an XML-compatible body
    // for this fixture. Close its two HTML void elements before XML parsing.
    // Foundation's HTML tidy mode strips foreign SVG elements.
    let html = String(decoding: bytes, as: UTF8.self)
    let declaration = "<!DOCTYPE html>"
    try macOSAppRequire(html.hasPrefix(declaration), "Missing standard HTML declaration")
    var xml = String(html.dropFirst(declaration.count))
    for meta in ["<meta charset=\"utf-8\">", "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"] {
        xml = xml.replacingOccurrences(of: meta, with: meta.dropLast() + "/>")
    }
    try macOSAppRequire(!xml.localizedCaseInsensitiveContains("<!doctype") && !xml.contains("<?"),
                        "Unexpected document declaration or processing instruction")
    let document = try XMLDocument(xmlString: xml, options: [.nodeLoadExternalEntitiesNever])
    guard let root = document.rootElement() else { throw MacOSAppAcceptanceError("Export HTML has no root element") }
    let elements = root.descendants
    let forbidden: Set = ["script", "link", "img", "image", "iframe", "frame", "object", "embed", "video", "audio",
                          "source", "track", "form", "input", "foreignobject", "base"]
    for element in elements {
        try macOSAppRequire(!forbidden.contains(element.tag), "Active or external element in export: \(element.tag)")
        try macOSAppRequire(element.field("hidden") == nil, "Hidden content in export")
        if element.tag == "style" { try verifyMacOSAppExportStyle(element.stringValue ?? "") }
        for attr in element.attributes ?? [] {
            let name = (attr.name ?? "").lowercased()
            let value = attr.stringValue ?? ""
            try macOSAppRequire(!name.hasPrefix("on") && !["src", "srcset", "poster", "action", "formaction", "http-equiv", "xml:base"].contains(name),
                                "Active or external attribute in export: \(name)")
            if name == "href" || name.hasSuffix(":href") {
                try macOSAppRequire(name == "href" && element.tag == "a", "Non-navigation href in export")
            }
            if name == "style" {
                try macOSAppRequire(element.tag == "text" && value == "white-space: pre", "Unexpected inline style in export")
            }
            try macOSAppRequire(value.range(of: #"(?i)url\s*\("#, options: .regularExpression) == nil,
                                "External reference in export attribute")
        }
    }
    let anchors = elements.filter { $0.tag == "a" }
    let href = "https://example.invalid/ordinary"
    try macOSAppRequire(anchors.count == 1 && anchors[0].stringValue == "Ordinary link" && anchors[0].field("href") == href,
                        "Expected original ordinary hyperlink")

    let blocks = elements.filter { $0.field("data-type") == "plantuml" }
    let images = elements.filter { $0.tag == "svg" }
    try macOSAppRequire(blocks.count == 2 && images.count == 1 && blocks[0].elements.map(\.tag) == ["svg"],
                        "Expected one inline SVG in the first of two PlantUML blocks")
    let fallback = blocks[1].elements
    let source = macOSAppRejectedSource + "\n"
    try macOSAppRequire(fallback.count == 2 && fallback[0].tag == "p" &&
                        fallback[0].stringValue?.hasPrefix("PlantUML unavailable:") == true &&
                        fallback[1].tag == "pre" && fallback[1].stringValue == source,
                        "Rejected PlantUML fallback is incomplete or changed")

    let svg = images[0]
    let svgFields: [String: Set<String>] = [
        "svg": ["viewbox", "width", "height"],
        "g": [],
        "rect": ["x", "y", "width", "height", "rx", "ry", "fill", "stroke", "stroke-width"],
        "text": ["x", "y", "font-size", "fill", "xml:space", "style", "font-family"],
        "polygon": ["points", "fill", "stroke", "stroke-width"],
        "path": ["d", "fill", "stroke", "stroke-width"],
    ]
    for element in svg.descendants {
        let fields = Set((element.attributes ?? []).compactMap { $0.name?.lowercased() })
        try macOSAppRequire(svgFields[element.tag]?.isSuperset(of: fields) == true,
                            "Unexpected SVG element or attribute in component export: \(element.tag)")
        for field in ["fill", "stroke"] {
            if let paint = element.field(field) {
                try macOSAppRequire(paint.range(of: #"^(?:none|#[0-9a-fA-F]{6})$"#, options: .regularExpression) != nil,
                                    "Unexpected SVG paint in component export")
            }
        }
    }
    let viewport = try macOSAppNumbers(svg.field("viewbox"))
    try macOSAppRequire(viewport.count == 4 && viewport[2] > 0 && viewport[3] > 0 &&
                        viewport[2] <= 8192 && viewport[3] <= 8192, "Invalid SVG viewport")
    let labels = svg.descendants.filter { $0.tag == "text" }
    let nodeNames = ["Client", "Gateway", "Store"]
    let changed = edited ? ("Gateway", "Client", "Returns") : ("Client", "Gateway", "Calls")
    let edges = [changed, ("Gateway", "Store", "Writes")]
    let expectedLabels = nodeNames + edges.map { $0.2 }
    try macOSAppRequire(labels.compactMap(\.stringValue).sorted() == expectedLabels.sorted(),
                        "Unexpected exported component or dependency labels")

    func geometry(_ label: String) throws -> [XMLElement] {
        guard let parent = labels.first(where: { $0.stringValue == label })?.parent as? XMLElement, parent.tag == "g" else {
            throw MacOSAppAcceptanceError("Missing SVG group for \(label)")
        }
        return parent.elements
    }

    func box(_ rect: XMLElement) throws -> MacOSAppBox {
        let dimensions = ["x", "y", "width", "height"].compactMap { rect.field($0).flatMap(Double.init) }
        try macOSAppRequire(dimensions.count == 4 && dimensions.allSatisfy(\.isFinite) &&
                            dimensions[2] > 0 && dimensions[3] > 0, "Invalid SVG component box")
        return MacOSAppBox(x: dimensions[0], y: dimensions[1], width: dimensions[2], height: dimensions[3])
    }

    var boxes: [String: MacOSAppBox] = [:]
    for name in nodeNames {
        let group = try geometry(name)
        try macOSAppRequire(group.map(\.tag) == ["rect", "rect", "rect", "rect", "text"], "Missing component glyph for \(name)")
        let outline = try box(group[0])
        let glyph = try group[1..<4].map(box)
        let expected = [(20.0, 5.0, 15.0, 10.0), (22.0, 7.0, 4.0, 2.0), (22.0, 11.0, 4.0, 2.0)]
        for (rect, (right, top, width, height)) in zip(glyph, expected) {
            try macOSAppRequire(abs(rect.x - (outline.x + outline.width - right)) < 0.15 &&
                                abs(rect.y - (outline.y + top)) < 0.15 && rect.width == width && rect.height == height,
                                "Invalid component glyph for \(name)")
        }
        boxes[name] = outline
    }

    let dependencies = try edges.map { from, to, label in
        let group = try geometry(label)
        try macOSAppRequire(group.map(\.tag) == ["polygon", "path", "text"], "Missing directed connector for \(label)")
        let arrow = try macOSAppNumbers(group[0].field("points"))
        try macOSAppRequire(arrow.count == 10, "Invalid arrow polygon for \(label)")
        let tip = MacOSAppPoint(x: arrow[0], y: arrow[1])
        let notch = MacOSAppPoint(x: arrow[4], y: arrow[5])
        let (start, end) = try macOSAppConnectorEndpoints(group[1].field("d") ?? "")
        guard let origin = boxes[from], let target = boxes[to] else {
            throw MacOSAppAcceptanceError("Missing component box for \(label)")
        }
        let closing = MacOSAppPoint(x: arrow[8], y: arrow[9])
        let wingArea = (arrow[2] - tip.x) * (arrow[7] - tip.y) - (arrow[3] - tip.y) * (arrow[6] - tip.x)
        let beyondTip = MacOSAppPoint(x: tip.x + 0.6 * (tip.x - notch.x), y: tip.y + 0.6 * (tip.y - notch.y))
        try macOSAppRequire(origin.boundaryDistance(from: start) <= 2 && target.boundaryDistance(from: tip) <= 2 &&
                            origin.boundaryDistance(from: tip) > 2 && end.distance(to: notch) <= 0.15 &&
                            abs(tip.distance(to: notch) - 5) <= 0.15 && tip.distance(to: closing) <= 0.15 &&
                            abs(wingArea) > 1 && target.contains(beyondTip),
                            "Dependency \(label) does not connect \(from) to \(to)")
        return MacOSAppExportEvidence.Dependency(from: from, to: to, label: label, connectorStart: start,
                                                 connectorEnd: end, arrowTip: tip)
    }
    return MacOSAppExportEvidence(inlineSVGs: images.count, viewport: viewport, componentBoxes: boxes,
                                 dependencies: dependencies, rejectedSource: source, ordinaryHref: href,
                                 scriptAndExternalResourcesAbsent: true)
}

private func verifyMacOSAppExportStyle(_ value: String) throws {
    // This fixture has one static stylesheet, with no resource-valued
    // functions. Reject CSS escapes and functions outside that vocabulary,
    // including image-set(), which can use bare URL strings.
    let css = value.replacingOccurrences(of: #"(?s)/\*.*?\*/"#, with: "", options: .regularExpression).lowercased()
    let unsafe = #"\\|@(?!media\b)|(?:^|[;{])\s*(?:visibility|opacity|content-visibility|clip(?:-path)?)\s*:|display\s*:(?!\s*block\b)"#
    try macOSAppRequire(css.range(of: unsafe, options: .regularExpression) == nil, "External, active or hidden CSS in export")
    let calls = try NSRegularExpression(pattern: #"([a-z_][a-z0-9_-]*)\s*\("#)
    let range = NSRange(css.startIndex..<css.endIndex, in: css)
    let allowed = Set(["media", "not", "var", "attr"])
    for match in calls.matches(in: css, range: range) {
        guard let name = Range(match.range(at: 1), in: css), allowed.contains(String(css[name])) else {
            throw MacOSAppAcceptanceError("Unexpected CSS function in export")
        }
    }
}

private func macOSAppNumbers(_ value: String?) throws -> [Double] {
    guard let value else { throw MacOSAppAcceptanceError("Missing SVG coordinates") }
    let parts = value.split { $0.isWhitespace || $0 == "," }
    let numbers = parts.compactMap { Double($0) }
    try macOSAppRequire(numbers.count == parts.count && numbers.allSatisfy(\.isFinite), "Invalid SVG coordinates")
    return numbers
}

private func macOSAppConnectorEndpoints(_ path: String) throws -> (MacOSAppPoint, MacOSAppPoint) {
    let number = #"-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)"#
    let move = "M\(number)[, ]+\(number)"
    let cubic = "C(?:\(number)[, ]+){5}\(number)"
    try macOSAppRequire(path.range(of: "^\(move)(?: +\(cubic))+$", options: .regularExpression) != nil,
                        "Expected a cubic PlantUML dependency path")
    let coordinates = try macOSAppNumbers(path.replacingOccurrences(of: "[MC]", with: " ", options: .regularExpression))
    return (MacOSAppPoint(x: coordinates[0], y: coordinates[1]),
            MacOSAppPoint(x: coordinates[coordinates.count - 2], y: coordinates[coordinates.count - 1]))
}
