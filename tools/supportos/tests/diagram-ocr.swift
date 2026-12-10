import Foundation

@main
struct FinderDiagramOCRTests {
    private static let labels = ["Gateway", "Service", "Storage"]

    static func main() throws {
        let graph = [line("Gateway", 0.83), line("Service", 0.72), line("Storage", 0.62)]
        let caption = line("PlantUML diagram", 0.51)
        var calls: [FinderDiagramOCR.Mode] = []
        try FinderDiagramOCR.verify(labels) { mode in
            calls.append(mode)
            // The OCR framework need not return lines in reading order.
            return [caption] + graph.reversed()
        }
        precondition(calls == [.accurate])

        calls = []
        try FinderDiagramOCR.verify(labels) { mode in
            calls.append(mode)
            if mode == .accurate { throw NSError(domain: "Foundation._GenericObjCError", code: 0) }
            return graph + [caption]
        }
        precondition(calls == [.accurate, .fastCPU])

        calls = []
        do {
            try FinderDiagramOCR.verify(labels) { mode in
                calls.append(mode)
                throw NSError(domain: mode == .accurate ? "SyntheticAccurate" : "SyntheticFast", code: 1)
            }
            preconditionFailure("Both engine errors must reject the evidence")
        } catch {
            precondition(error.localizedDescription.contains("SyntheticAccurate 1"))
            precondition(error.localizedDescription.contains("SyntheticFast 1"))
        }
        precondition(calls == [.accurate, .fastCPU])

        for misread in [Array(graph.dropLast()), Array(graph.dropLast()) + [line("Storage backup", 0.62)],
                        Array(graph.dropLast()) + [line("storage", 0.62)]] {
            calls = []
            try expectRejected {
                try FinderDiagramOCR.verify(labels) { mode in
                    calls.append(mode)
                    return (mode == .accurate ? misread : graph) + [caption]
                }
            }
            precondition(calls == [.accurate], "A completed but incorrect OCR result must never retry")
        }
        let appendix = [caption, line("Diagram source", 0.42), line("Gateway", 0.31),
                        line("Service", 0.22), line("Storage", 0.12)]
        try expectRejected { try FinderDiagramOCR.verify(labels) { _ in appendix } }
        let appendixWithCaption = [line("Diagram source", 0.91)] + graph + [caption]
        try expectRejected { try FinderDiagramOCR.verify(labels) { _ in appendixWithCaption } }
        try expectRejected { try FinderDiagramOCR.verify(labels) { _ in graph } }

        let paths = Array(CommandLine.arguments.dropFirst())
        precondition(paths.isEmpty || paths.count == 3, "Expected the real preview, missing-label PNG, and appendix-only PNG")
        if paths.count == 3 {
            try FinderDiagramOCR.verify(labels, in: URL(fileURLWithPath: paths[0]))
            for (index, path) in paths.enumerated() {
                let screenshot = URL(fileURLWithPath: path)
                let check = {
                    try FinderDiagramOCR.verify(labels) { mode in
                        if mode == .accurate { throw NSError(domain: "Foundation._GenericObjCError", code: 0) }
                        let found = try FinderDiagramOCR.recognize(screenshot, mode: mode)
                        guard let caption = found.first(where: { $0.text == "PlantUML diagram" }) else {
                            preconditionFailure("The screenshot control must show the actual diagram caption")
                        }
                        if index == 1 {
                            precondition(!found.contains { $0.text == "Gateway" && $0.bounds.minY >= caption.bounds.maxY })
                            precondition(found.contains { $0.text == "Service" && $0.bounds.minY >= caption.bounds.maxY })
                        } else if index == 2 {
                            precondition(labels.allSatisfy { label in
                                found.contains { $0.text == label && $0.bounds.maxY < caption.bounds.minY }
                            }, "The control must have actual recognizable labels below the caption")
                        }
                        return found
                    }
                }
                if index == 0 {
                    try check()
                } else {
                    try expectRejected(check)
                    try expectRejected { try FinderDiagramOCR.verify(labels, in: screenshot) }
                }
            }
        }
        print("Finder diagram OCR decision and screenshot checks passed")
    }

    private static func line(_ text: String, _ y: CGFloat) -> FinderDiagramOCR.Line {
        FinderDiagramOCR.Line(text: text, bounds: CGRect(x: 0.5, y: y, width: 0.2, height: 0.03))
    }

    private static func expectRejected(_ check: () throws -> Void) throws {
        do {
            try check()
            preconditionFailure("Incorrect or appendix-only label evidence was accepted")
        } catch let error as FinderDiagramOCR.ValidationError {
            precondition(!error.localizedDescription.isEmpty)
        }
    }
}
