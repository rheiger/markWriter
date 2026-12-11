import AppKit
import Foundation

@main
struct ViewportTests {
    static func main() throws {
        let window = CGRect(x: 40, y: 20, width: 600, height: 510)
        let pane = CGRect(x: 45, y: 60, width: 465, height: 462)
        let document = node("AXGroup", "AXSharedDocumentContainer", CGRect(x: 45, y: 30, width: 465, height: 1800))
        let scroll = node("AXScrollArea", "", pane, [document])
        let thumbnails = node("AXList", "", CGRect(x: 516, y: 60, width: 120, height: 462))
        let view = try FinderPDFViewport(tree: node("AXWindow", "", window, [scroll, thumbnails]))
        precondition(view.viewport == pane)
        let pixels = try view.pixelCrop(imageWidth: 1200, imageHeight: 1020)
        precondition(pixels == CGRect(x: 10, y: 80, width: 930, height: 924))
        for children in [[thumbnails], [scroll, scroll], [scroll, document], [document],
                         [node("AXList", "", pane, [document])], [scroll, node("AXList", "", pane)],
                         [node("AXScrollArea", "", window.offsetBy(dx: 10, dy: 0), [document])]] {
            do {
                _ = try FinderPDFViewport(tree: node("AXWindow", "", window, children))
                preconditionFailure("Ambiguous, missing, overlapping or wrongly owned viewport passed")
            } catch is FinderPDFViewport.Invalid {}
        }
        if CommandLine.arguments.count == 2 {
            try verifyActualPixels(URL(fileURLWithPath: CommandLine.arguments[1]))
        }
        print("Finder PDF viewport ownership and pixel controls passed")
    }

    static func verifyActualPixels(_ replay: URL) throws {
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let window = CGRect(x: 0, y: 0, width: 1000, height: 700)
        let pane = CGRect(x: 10, y: 60, width: 660, height: 620)
        let scroll = node("AXScrollArea", "", pane, [node("AXGroup","AXSharedDocumentContainer",pane)])
        let nav = node("AXList", "", CGRect(x: 680, y: 60, width: 300, height: 620))
        let ax = scratch.appendingPathComponent("tree.json")
        try JSONSerialization.data(withJSONObject: node("AXWindow","",window,[scroll, nav])).write(to: ax)
        let labels = ["Gateway","Service","Storage"]
        for (index, main) in [labels, ["Gateway","Servic8","Storage"], ["Service","Storage"], [], labels, labels].enumerated() {
            let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1000, pixelsHigh: 700,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0)!
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
            NSColor.white.setFill()
            NSBezierPath(rect: window).fill()
            func draw(_ rows: [String], x: Int, y: Int) {
                for (i, text) in rows.enumerated() {
                    (text as NSString).draw(at: NSPoint(x: x,y: y-i*45),
                        withAttributes: [.font:NSFont.systemFont(ofSize: 26),.foregroundColor:NSColor.black])
                }
            }
            draw(main + ["PlantUML diagram","Diagram source"] + labels, x: 90, y: 540)
            draw(labels + ["PlantUML diagram","Diagram source"], x: 710, y: 570)
            NSGraphicsContext.restoreGraphicsState()
            let frame = scratch.appendingPathComponent("frame-\(index).png")
            let out = scratch.appendingPathComponent("pane-\(index).png")
            try bitmap.representation(using: .png, properties: [:])!.write(to: frame)
            let guestWindow = scratch.appendingPathComponent("guest-window-\(index).png")
            let guestPane = scratch.appendingPathComponent("guest-pane-\(index).png")
            // Substitutions retain the expected dimensions and image format.
            // The verifier must compare pixels even when the real original graph passes.
            let windowInput = index == 4 ? scratch.appendingPathComponent("frame-1.png") : frame
            let paneInput = index == 5 ? scratch.appendingPathComponent("frame-1.png") : frame
            try FileManager.default.copyItem(at: windowInput, to: guestWindow)
            let decoded = NSBitmapImageRep(data: try Data(contentsOf: paneInput))!.cgImage!
            let expectedPane = decoded.cropping(to: pane)!
            try NSBitmapImageRep(cgImage: expectedPane).representation(using: .png, properties: [:])!.write(to: guestPane)
            let input = Pipe()
            try input.fileHandleForWriting.write(contentsOf: JSONEncoder().encode(labels))
            try input.fileHandleForWriting.close()
            let run = Process()
            run.executableURL = replay
            run.arguments = [frame.path,ax.path,out.path,"0","0","1000","700",guestWindow.path,guestPane.path]
            run.standardInput = input
            run.standardOutput = FileHandle.nullDevice
            run.standardError = FileHandle.nullDevice
            try run.run()
            run.waitUntilExit()
            precondition((run.terminationStatus == 0) == (index == 0), "Host visual control \(index) failed")
            precondition(FileManager.default.fileExists(atPath: out.path) == (index < 4))
        }
    }

    static func node(_ role: String, _ subrole: String, _ bounds: CGRect, _ children: [[String: Any]] = []) -> [String: Any] {
        ["AXRole": role, "AXSubrole": subrole, "bounds": [bounds.minX,bounds.minY,bounds.width,bounds.height], "children": children]
    }
}
