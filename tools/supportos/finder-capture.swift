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

let request = VNRecognizeTextRequest()
request.recognitionLevel = .fast
request.recognitionLanguages = ["en-US"]
request.usesLanguageCorrection = false
// Read the filename in the title bar, separate from the potentially dense
// Markdown preview. Vision uses normalized coordinates from the lower left.
// Keep the decoded original, since a cropped CGImage can stall on this host.
let imageWidth = CGFloat(image.width)
let imageHeight = CGFloat(image.height)
let titleHeight = min(crop.height, max(96, imageHeight / 16))
request.regionOfInterest = CGRect(x: crop.minX / imageWidth, y: 1 - (crop.minY + titleHeight) / imageHeight,
                                  width: crop.width / imageWidth, height: titleHeight / imageHeight)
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
    try VNImageRequestHandler(cgImage: image).perform([request])
} catch {
    let details = error as NSError
    fail("Host Finder OCR failed: \(details.domain) \(details.code), \(details.localizedDescription)")
}
func lettersAndNumbers(_ value: String) -> String {
    value.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
}
let expected = lettersAndNumbers(arguments[5])
let matches = (request.results ?? []).compactMap { observation in
    observation.topCandidates(1).first?.string
}.filter { lettersAndNumbers($0).contains(expected) }
guard matches.count == 1 else {
    fail("Expected one OCR result for Finder case \(arguments[5]); found \(matches.count).", code: 3)
}
print(matches[0])
exit(0)
