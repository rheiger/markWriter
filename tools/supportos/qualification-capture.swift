import AppKit
import CoreGraphics
import Foundation
import ImageIO
import Vision

enum SupportOSCaptureMode: String, Codable {
    case utm
    case guest
}

// The host serves only a fresh display frame for this job and capture UUID.
// The guest correlates it with the accessibility-verified Finder preview.
@MainActor
func supportOSUTMCapture(claimed: URL, bounds: CGRect, filename: String, to path: URL) async throws {
    let captureID = UUID().uuidString.lowercased()
    let jobID = claimed.lastPathComponent
    let request = claimed.appendingPathComponent("capture-request.json")
    let response = claimed.appendingPathComponent("capture-" + captureID + ".png")
    let screen = CGDisplayBounds(CGMainDisplayID())
    try supportOSRequire(screen.width > 0 && screen.height > 0 && screen.contains(bounds),
                         "Finder preview is outside the guest primary display")
    try supportOSRequire(supportOSFileType(request) == nil, "Previous UTM capture request is still active")
    try supportOSJSON(["schemaVersion": 1, "jobId": jobID, "captureId": captureID, "filename": filename], to: request)
    defer {
        try? FileManager.default.removeItem(at: response)
        try? FileManager.default.removeItem(at: request)
    }
    let deadline = ProcessInfo.processInfo.systemUptime + 18
    while supportOSFileType(response) == nil && ProcessInfo.processInfo.systemUptime < deadline {
        try await Task.sleep(for: .milliseconds(75))
    }
    // Preserve the whole frame in the host evidence even if guest validation fails.
    let frame = path.deletingLastPathComponent().appendingPathComponent("." + captureID + ".png")
    defer { try? FileManager.default.removeItem(at: frame) }
    let hash = try supportOSCopyInput(response, to: frame, limit: 8 * 1024 * 1024)
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(frame as CFURL, options),
          CGImageSourceGetType(source) == "public.png" as CFString,
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int,
          (320...8192).contains(width), (240...8192).contains(height), width * height <= 24_000_000,
          let image = CGImageSourceCreateImageAtIndex(source, 0, options) else {
        throw SupportOSError("UTM did not return a bounded PNG")
    }
    let sx = CGFloat(width) / screen.width
    let sy = CGFloat(height) / screen.height
    let crop = CGRect(x: (bounds.minX - screen.minX) * sx, y: (bounds.minY - screen.minY) * sy,
                      width: bounds.width * sx, height: bounds.height * sy).integral
    guard abs(sx - sy) < 0.03, let preview = image.cropping(to: crop),
          let bytes = NSBitmapImageRep(cgImage: preview).representation(using: .png, properties: [:]),
          bytes.count <= 4 * 1024 * 1024 else {
        throw SupportOSError("Could not crop the UTM frame to the verified Quick Look window")
    }
    try bytes.write(to: path, options: .atomic)
    let textRequest = VNRecognizeTextRequest()
    textRequest.recognitionLevel = .accurate
    textRequest.recognitionLanguages = ["en-US"]
    try VNImageRequestHandler(cgImage: preview).perform([textRequest])
    let observed = (textRequest.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    let token = filename.split(separator: "-", maxSplits: 3).prefix(3).joined(separator: "-")
    func lettersAndNumbers(_ value: String) -> String {
        value.lowercased().filter { $0.isASCII && ($0.isLetter || $0.isNumber) }
    }
    // The window title may be elided, so the unique case and run marker leads the filename.
    let tiedToCase = observed.contains { lettersAndNumbers($0).contains(lettersAndNumbers(token)) }
    try supportOSJSON(["source": "utm-primary-display", "jobId": jobID, "captureId": captureID,
                       "frameSha256": hash, "fixture": filename, "matchedCaseMarker": tiedToCase,
                       "cropPixels": [crop.minX, crop.minY, crop.width, crop.height], "recognizedText": observed],
                      to: path.deletingPathExtension().appendingPathExtension("capture.json"))
    try supportOSRequire(tiedToCase, "The captured Quick Look frame does not show the current case marker")
}
