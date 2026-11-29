import Foundation
import ImageIO
import Vision

guard CommandLine.arguments.count == 2 else { exit(2) }
let imageURL = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(imageURL as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(2) }

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US"]
try VNImageRequestHandler(cgImage: image).perform([request])
let centeredText = (request.results ?? []).compactMap { observation -> (String, CGRect)? in
    let bounds = observation.boundingBox
    guard (0.39...0.61).contains(bounds.midX),
          (0.44...0.79).contains(bounds.midY),
          let text = observation.topCandidates(1).first?.string.lowercased() else { return nil }
    return (text, bounds)
}.sorted { $0.1.midY > $1.1.midY }

let prompt = centeredText.map { $0.0 }.joined(separator: " ")
let shutdown = centeredText.filter { $0.0 == "shut down" }
guard prompt.contains("are you sure you want to shut down your computer now?"),
      let shutdownIndex = centeredText.firstIndex(where: { $0.0 == "shut down" }),
      shutdown.count == 1,
      centeredText.dropFirst(shutdownIndex + 1).map({ $0.0 }) == ["restart", "sleep", "cancel"],
      let button = shutdown.first?.1 else {
    FileHandle.standardError.write(Data("Expected native shutdown dialog with four buttons.\n".utf8))
    exit(3)
}
print(Int(button.midX * CGFloat(image.width)), Int((1 - button.midY) * CGFloat(image.height)))
