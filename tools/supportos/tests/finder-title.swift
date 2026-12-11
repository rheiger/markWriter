// Run with swift finder-title.swift /absolute/path/to/the/compiled/finder-capture.
import AppKit
import Foundation

let helper = URL(fileURLWithPath: CommandLine.arguments[1])
let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: scratch) }
let marker = "mw-1-deadbeef"
let title = marker + "-closed-cold.md"
for (index, example) in [
    ([title], true), (["mw-1-deadbeef0-closed-cold.md"], false), (["mw-2-deadbeef-closed-cold.md"], false),
    (["mw-1-deadbeef-closed-cold.md", title], false), (["mw-1-dead beef-closed-cold.md"], false),
    (["Another window"], false)
].enumerated() {
    let (titles, expected) = example
    let size = NSSize(width: 1500, height: 320)
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height),
                                  bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                  bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSColor.white.setFill()
    NSBezierPath(rect: NSRect(origin: .zero, size: size)).fill()
    let style: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 28), .foregroundColor: NSColor.black]
    for (i, value) in titles.enumerated() {
        (value as NSString).draw(at: NSPoint(x: 60 + 700 * i, y: 245), withAttributes: style)
    }
    // A perfect match in the document below the title must never qualify a window.
    (title as NSString).draw(at: NSPoint(x: 100, y: 65), withAttributes: style)
    NSGraphicsContext.restoreGraphicsState()
    let file = scratch.appendingPathComponent("control-\(index).png")
    try bitmap.representation(using: .png, properties: [:])!.write(to: file)
    let run = Process()
    run.executableURL = helper
    run.arguments = [file.path, "0", "0", "1500", "320", marker]
    run.standardOutput = FileHandle.nullDevice
    run.standardError = FileHandle.nullDevice
    try run.run()
    run.waitUntilExit()
    precondition(run.terminationStatus == (expected ? 0 : 3), "Title control \(index) returned \(run.terminationStatus)")
}
print("Finder title identity, document-only, wrong and duplicate controls passed")
