import Foundation
import ImageIO
import Vision

func reject(_ reason: String, code: Int32 = 3) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(code)
}

guard CommandLine.arguments.count == 2 else { reject("Expected one UTM PNG path.", code: 2) }
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      CGImageSourceGetType(source) == "public.png" as CFString,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    reject("Could not decode the UTM PNG.", code: 2)
}

// The guest's native English power alert is centered. Limit recognition to its
// region so text from windows behind it cannot be mistaken for button labels.
let width = CGFloat(image.width)
let height = CGFloat(image.height)
let center = CGRect(x: width * 0.36, y: height * 0.20, width: width * 0.28, height: height * 0.34).integral
guard let region = image.cropping(to: center) else { reject("Could not crop the UTM display.", code: 2) }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US"]
do {
    try VNImageRequestHandler(cgImage: region).perform([request])
} catch {
    reject("Shutdown dialog OCR failed: " + error.localizedDescription, code: 2)
}

let rows = (request.results ?? []).compactMap { observation -> (label: String, bounds: CGRect)? in
    guard let text = observation.topCandidates(1).first?.string else { return nil }
    let bounds = observation.boundingBox
    let global = CGRect(x: (center.minX + bounds.minX * center.width) / width,
                        y: (height - center.maxY + bounds.minY * center.height) / height,
                        width: bounds.width * center.width / width,
                        height: bounds.height * center.height / height)
    let label = text.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return (label, global)
}

let fullPrompt = "are you sure you want to shut down your computer now?"
let firstLine = "are you sure you want to shut"
let secondLine = "down your computer now?"
let prompts = rows.flatMap { row -> [CGRect] in
    guard (0.44...0.56).contains(row.bounds.midX), (0.64...0.78).contains(row.bounds.midY) else { return [] }
    if row.label == fullPrompt { return [row.bounds] }
    guard row.label == firstLine else { return [] }
    return rows.filter {
        $0.label == secondLine && abs($0.bounds.midX - row.bounds.midX) <= 0.025 &&
            (0.008...0.032).contains(row.bounds.midY - $0.bounds.midY)
    }.map { row.bounds.union($0.bounds) }
}
guard prompts.count == 1, let prompt = prompts.first else {
    reject("Expected one centered native shutdown prompt, found \(prompts.count).")
}

let labels = ["shut down", "restart", "sleep", "cancel"]
let buttons = rows.filter {
    labels.contains($0.label) && abs($0.bounds.midX - 0.5) <= 0.028 &&
        (0.025...0.23).contains(prompt.minY - $0.bounds.midY)
}.sorted { $0.bounds.midY > $1.bounds.midY }
guard buttons.map(\.label) == labels, let shutdown = buttons.first?.bounds else {
    reject("Expected four distinct centered shutdown buttons in order, found \(buttons.map(\.label)).")
}
let gaps = zip(buttons, buttons.dropFirst()).map { $0.bounds.midY - $1.bounds.midY }
guard (0.035...0.105).contains(prompt.minY - shutdown.midY),
      buttons.allSatisfy({ abs($0.bounds.midX - shutdown.midX) <= 0.012 }),
      gaps.allSatisfy({ (0.020...0.058).contains($0) }),
      let minimum = gaps.min(), let maximum = gaps.max(), maximum - minimum <= 0.012 else {
    reject("Power alert labels do not form a single centered button stack below the prompt.")
}
print(Int(shutdown.midX * width), Int((1 - shutdown.midY) * height))
