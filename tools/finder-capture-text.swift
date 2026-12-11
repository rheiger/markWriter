// OCR is supplementary evidence; retain the screenshot for visual review.
import AppKit
import Foundation
import Vision

func fail(_ message: String) -> Never {
    fputs("\(message)\n", stderr)
    exit(1)
}

struct Line {
    let text: String
    let bounds: CGRect // Pixels in the input image, with the origin at the top left.
}

func recognize(_ image: CGImage) throws -> [Line] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(cgImage: image).perform([request])
    let width = CGFloat(image.width), height = CGFloat(image.height)
    return (request.results ?? []).compactMap { observation in
        guard let text = observation.topCandidates(1).first?.string else { return nil }
        let box = observation.boundingBox
        return Line(text: text, bounds: CGRect(x: box.minX * width, y: (1 - box.maxY) * height,
                                                width: box.width * width, height: box.height * height))
    }
}

func verifyDBMLTail(_ image: CGImage, lines: [Line]) throws {
    // Locate the source column and row pitch from the visible padding, independently of the marker.
    let titles = lines.filter { $0.text.split(separator: " ").last == "oversized.md" }
    let padding = ["// padding 0897", "// padding 0898", "// padding 0899"]
    let rows = padding.map { label -> CGRect in
        let matches = lines.filter { $0.text == label }
        guard matches.count == 1 else { fail("Expected one visible \(label)") }
        return matches[0].bounds
    }
    let pitch = rows[2].midY - rows[1].midY
    guard titles.count == 1, let title = titles.first?.bounds,
          !lines.contains(where: { $0.bounds.maxY < title.minY }),
          rows[0].minY > title.maxY,
          pitch > rows[2].height * 0.8, pitch < rows[2].height * 2.5,
          abs(rows[1].midY - rows[0].midY - pitch) < pitch / 3,
          rows.allSatisfy({ abs($0.minX - rows[2].minX) < pitch / 3 }) else {
        fail("Last three padding rows must align below the Finder title in the top text row")
    }
    let nextRowBoundary = rows[2].midY + 1.5 * pitch
    guard !lines.contains(where: { line in
        line.bounds.midY > nextRowBoundary &&
        line.bounds.maxX > rows[2].minX && line.bounds.minX < rows[2].maxX
    }) else { fail("Visible source column continues below the expected final row") }

    // Enlarge the last two padding rows and their immediate successor together. The gutter,
    // other columns and the toolbar cannot supply a marker for this check.
    let crop = CGRect(x: rows[2].minX - pitch / 3, y: rows[1].midY - pitch * 0.6,
                      width: rows[2].width * 1.4, height: 3.2 * pitch).integral
    let frame = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    let scale = 3
    guard frame.contains(crop), let pixels = image.cropping(to: crop),
          let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: pixels.width * scale, height: pixels.height * scale,
                                  bitsPerComponent: 8, bytesPerRow: 0, space: colorSpace,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
        fail("Final DBML rows do not fit inside the captured window")
    }
    context.interpolationQuality = .high
    context.draw(pixels, in: CGRect(x: 0, y: 0, width: context.width, height: context.height))
    guard let enlarged = context.makeImage() else { fail("Cannot enlarge DBML screenshot crop") }
    let observed = try recognize(enlarged).sorted { $0.bounds.midY < $1.bounds.midY }
    print("Original pixel crop \(crop), scale \(scale)x")
    for line in observed { print(line.text) }
    let expected = [padding[1], padding[2], "// FINAL-SENTINEL"]
    guard observed.map(\.text) == expected else { fail("Expected the exact final three visible DBML lines") }
    for (index, line) in observed.enumerated() {
        let x = crop.minX + line.bounds.minX / CGFloat(scale)
        let y = crop.minY + line.bounds.midY / CGFloat(scale)
        guard abs(x - rows[2].minX) < pitch / 3,
              abs(y - (rows[1].midY + CGFloat(index) * pitch)) < pitch / 3 else {
            fail("DBML text falls outside its source column or row")
        }
    }
}

let args = CommandLine.arguments
guard args.count == 2 || (args.count == 3 && args[2] == "--dbml-tail"),
      let image = NSImage(contentsOfFile: args[1]),
      let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fail("Expected a screenshot path and optional --dbml-tail")
}
let lines = try recognize(cgImage)
if args.count == 3 {
    try verifyDBMLTail(cgImage, lines: lines)
} else {
    for line in lines { print(line.text) }
}
