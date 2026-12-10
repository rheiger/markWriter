import CryptoKit
import CoreML
import Foundation
import ImageIO
import Vision

func fail(_ reason: String, code: Int32 = 2) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(code)
}

let arguments = Array(CommandLine.arguments.dropFirst())
guard arguments.count == 6, let x = Int(arguments[1]), let y = Int(arguments[2]),
      let width = Int(arguments[3]), let height = Int(arguments[4]),
      x >= 0, y >= 0, width > 0, height > 0,
      arguments[5].range(of: "^mw-[1-8]-[a-f0-9]{8}$", options: .regularExpression) != nil else {
    fail("Expected a Finder PNG, pixel crop and exact case marker.")
}
let file = URL(fileURLWithPath: arguments[0])
let crop = CGRect(x: x, y: y, width: width, height: height)
guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      CGImageSourceGetType(source) == "public.png" as CFString,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      CGRect(x: 0, y: 0, width: image.width, height: image.height).contains(crop) else {
    fail("Could not validate the UTM frame and its Finder window crop.")
}

// Materialize the original title strip. A Vision ROI on the large display
// image still processes unrelated document pixels and can miss the deadline.
let strip = CGRect(x: crop.minX, y: crop.minY, width: crop.width, height: min(crop.height, 96))
let bytes = NSMutableData()
guard let pixels = image.cropping(to: strip),
      let destination = CGImageDestinationCreateWithData(bytes, "public.png" as CFString, 1, nil) else {
    fail("Could not crop the original Finder title strip.")
}
CGImageDestinationAddImage(destination, pixels, nil)
guard CGImageDestinationFinalize(destination) else { fail("Could not encode the original Finder title strip.") }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US"]
request.usesLanguageCorrection = false
do {
    // Recognizing a short ASCII marker does not require GPU acceleration.
    for (stage, devices) in try request.supportedComputeStageDevices {
        let cpu = devices.first { device in
            if case .cpu = device { return true }
            return false
        }
        if let cpu {
            request.setComputeDevice(cpu, for: stage)
        }
    }
    try VNImageRequestHandler(data: bytes as Data).perform([request])
} catch {
    let details = error as NSError
    fail("Host Finder OCR failed: \(details.domain) \(details.code), \(details.localizedDescription)")
}
// Finder AX separately verifies the complete filename before and after
// capture. The original title pixels must show its literal case/job token.
let marker = NSRegularExpression.escapedPattern(for: arguments[5])
let pattern = try! NSRegularExpression(pattern: "(?<![A-Za-z0-9-])" + marker + "(?=-)")
let titles = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
let matches = titles.flatMap { title in
    pattern.matches(in: title, range: NSRange(title.startIndex..., in: title)).map { _ in title }
}
guard matches.count == 1 else {
    fail("Expected one exact Finder case marker; found \(matches.count).", code: 3)
}
let proof: [String: Any] = ["recognizedText": matches[0], "titleCropPixels": [x,y,Int(strip.width),Int(strip.height)],
                            "titleCropSha256": SHA256.hash(data: bytes as Data).map { String(format: "%02x", $0) }.joined()]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: proof))
