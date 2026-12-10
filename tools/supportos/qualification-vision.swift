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
