import CoreML
import Foundation
import Vision

enum FinderDiagramOCR {
    enum Mode {
        case accurate
        case fastCPU
    }

    struct Line {
        let text: String
        let bounds: CGRect
    }

    enum ValidationError: LocalizedError {
        case caption
        case labels

        var errorDescription: String? {
            switch self {
            case .caption: return "Finder screenshot does not show the expected diagram caption before the source appendix"
            case .labels: return "Finder screenshot lacks rendered component labels above the diagram caption"
            }
        }
    }

    private struct EngineError: LocalizedError {
        let accurate: NSError
        let fast: NSError

        var errorDescription: String? {
            "Finder screenshot OCR failed in accurate mode (\(accurate.domain) \(accurate.code)) " +
                "and in fast CPU mode (\(fast.domain) \(fast.code))"
        }
    }

    static func recognize(_ screenshot: URL, mode: Mode) throws -> [Line] {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = mode == .accurate ? .accurate : .fast
        request.usesLanguageCorrection = false
        if mode == .fastCPU {
            // Follow the host Finder OCR's selection of a CPU device for
            // each stage that advertises one.
            for (stage, devices) in try request.supportedComputeStageDevices {
                if let cpu = devices.first(where: { if case .cpu = $0 { return true }; return false }) {
                    request.setComputeDevice(cpu, for: stage)
                }
            }
        }
        try VNImageRequestHandler(url: screenshot).perform([request])
        return (request.results ?? []).compactMap { observation in
            observation.topCandidates(1).first.map {
                Line(text: $0.string.trimmingCharacters(in: .whitespacesAndNewlines), bounds: observation.boundingBox)
            }
        }
    }

    static func verify(_ expected: [String], in screenshot: URL) throws {
        try verify(expected) { try recognize(screenshot, mode: $0) }
    }

    static func verify(_ expected: [String], recognize: (Mode) throws -> [Line]) throws {
        let lines: [Line]
        do {
            lines = try recognize(.accurate)
        } catch let accurate {
            do {
                lines = try recognize(.fastCPU)
            } catch let fast {
                throw EngineError(accurate: accurate as NSError, fast: fast as NSError)
            }
        }
        // Validation is outside the retry. A successful but incomplete
        // recognition must still fail. Vision coordinates increase upwards.
        let inReadingOrder = lines.sorted { $0.bounds.midY > $1.bounds.midY }
        let body = inReadingOrder.prefix { $0.text.caseInsensitiveCompare("Diagram source") != .orderedSame }
        guard let caption = body.first(where: { $0.text.caseInsensitiveCompare("PlantUML diagram") == .orderedSame }) else {
            throw ValidationError.caption
        }
        let labels = Set(body.filter { $0.bounds.minY >= caption.bounds.maxY }.map(\.text))
        guard !expected.isEmpty, expected.allSatisfy(labels.contains) else { throw ValidationError.labels }
    }
}

// Bounds are Finder AX screen points, measured on the owned window. The
// document may be taller than the screen; its enclosing scroll area is the
// full visible viewport. The page thumbnail list is a separate sibling.
struct FinderPDFViewport: Equatable {
    struct Invalid: LocalizedError {
        let errorDescription: String?
        init(_ reason: String) { errorDescription = reason }
    }
    let window: CGRect
    let viewport: CGRect

    init(tree: [String: Any]) throws {
        func bounds(_ node: [String: Any]) throws -> CGRect {
            guard let xywh = node["bounds"] as? [CGFloat], xywh.count == 4, xywh.allSatisfy(\.isFinite),
                  xywh[2] > 0, xywh[3] > 0 else { throw Invalid("Missing Finder viewport geometry") }
            return CGRect(x: xywh[0], y: xywh[1], width: xywh[2], height: xywh[3])
        }
        func children(_ node: [String: Any]) -> [[String: Any]] { node["children"] as? [[String: Any]] ?? [] }
        func documentCount(_ node: [String: Any]) -> Int {
            (node["AXSubrole"] as? String == "AXSharedDocumentContainer" ? 1 : 0)
                + children(node).reduce(0) { $0 + documentCount($1) }
        }
        guard tree["AXRole"] as? String == "AXWindow", documentCount(tree) == 1 else {
            throw Invalid("Expected one main PDF document in the Finder window")
        }
        let roots = children(tree)
        let owners = roots.filter {
            $0["AXRole"] as? String == "AXScrollArea" && children($0).contains { $0["AXSubrole"] as? String == "AXSharedDocumentContainer" }
        }
        guard owners.count == 1, let owner = owners.first,
              let document = children(owner).first(where: { $0["AXSubrole"] as? String == "AXSharedDocumentContainer" }) else {
            throw Invalid("Could not isolate the main Finder PDF scroll area")
        }
        window = try bounds(tree)
        viewport = try bounds(owner)
        guard window.contains(viewport), viewport.intersects(try bounds(document)) else {
            throw Invalid("Main PDF viewport does not contain visible document content")
        }
        for sidebar in roots where sidebar["AXRole"] as? String == "AXList" {
            let overlap = viewport.intersection(try bounds(sidebar))
            guard overlap.isNull || overlap.isEmpty else { throw Invalid("Finder thumbnail navigation overlaps the main viewport") }
        }
    }

    func pixelCrop(imageWidth: Int, imageHeight: Int) throws -> CGRect {
        let sx = CGFloat(imageWidth) / window.width
        let sy = CGFloat(imageHeight) / window.height
        guard sx > 0, sy > 0, abs(sx-sy) < 0.03 else { throw Invalid("Finder window and capture aspect ratios differ") }
        // Round inward to retain only pixels entirely within the viewport.
        let left = ceil((viewport.minX - window.minX) * sx)
        let top = ceil((viewport.minY - window.minY) * sy)
        let right = floor((viewport.maxX - window.minX) * sx)
        let bottom = floor((viewport.maxY - window.minY) * sy)
        guard right > left, bottom > top else { throw Invalid("Empty Finder PDF capture") }
        return CGRect(x: left, y: top, width: right-left, height: bottom-top)
    }
}
