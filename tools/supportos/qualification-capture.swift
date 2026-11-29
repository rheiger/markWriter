import AppKit
import CoreGraphics
import Foundation
import ImageIO

enum SupportOSCaptureMode: String, Codable {
    case utm
    case guest
}

// The host returns a fresh display frame only after recognizing the case
// marker in the accessibility-verified window crop.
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
    func coordinates(_ rectangle: CGRect) -> [CGFloat] {
        [rectangle.minX, rectangle.minY, rectangle.width, rectangle.height]
    }
    try supportOSJSON(["schemaVersion": 1, "jobId": jobID, "captureId": captureID, "filename": filename,
                       "windowBounds": coordinates(bounds), "displayBounds": coordinates(screen)], to: request)
    defer {
        try? FileManager.default.removeItem(at: response)
        try? FileManager.default.removeItem(at: request)
    }
    let deadline = ProcessInfo.processInfo.systemUptime + 18
    while supportOSFileType(response) == nil && ProcessInfo.processInfo.systemUptime < deadline {
        try await Task.sleep(for: .milliseconds(75))
    }
    try supportOSRequire(supportOSFileType(response) != nil, "Host did not return a verified Finder frame before the capture deadline")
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
    try supportOSJSON(["source": "utm-primary-display", "jobId": jobID, "captureId": captureID,
                       "frameSha256": hash, "fixture": filename, "cropPixels": coordinates(crop)],
                      to: path.deletingPathExtension().appendingPathExtension("capture.json"))
}
