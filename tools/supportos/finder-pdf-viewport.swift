import AppKit
import Foundation
import ImageIO

// The host replays the owned geometry against the original UTM display frame.
// One accurate recognition of one native-resolution viewport decides the case.
@main
struct FinderPDFReplay {
    static func main() {
        do { try run() }
        catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }

    static func run() throws {
        let args = Array(CommandLine.arguments.dropFirst())
        guard args.count == 7, let x = Int(args[3]), let y = Int(args[4]), let w = Int(args[5]), let h = Int(args[6]),
              let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[0]) as CFURL, nil),
              CGImageSourceGetType(source) == "public.png" as CFString,
              let frame = CGImageSourceCreateImageAtIndex(source, 0, nil),
              let tree = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[1]))) as? [String: Any] else {
            throw FinderPDFViewport.Invalid("Expected original PNG, Finder AX tree, output PNG, and window pixel bounds")
        }
        let window = CGRect(x: x, y: y, width: w, height: h)
        guard w > 0, h > 0, CGRect(x: 0, y: 0, width: frame.width, height: frame.height).contains(window) else {
            throw FinderPDFViewport.Invalid("Host window is outside the original frame")
        }
        let geometry = try FinderPDFViewport(tree: tree)
        let local = try geometry.pixelCrop(imageWidth: w, imageHeight: h)
        let crop = local.offsetBy(dx: CGFloat(x), dy: CGFloat(y))
        guard let pane = frame.cropping(to: crop),
              let bytes = NSBitmapImageRep(cgImage: pane).representation(using: .png, properties: [:]) else {
            throw FinderPDFViewport.Invalid("Could not materialize the original host PDF viewport")
        }
        let output = URL(fileURLWithPath: args[2])
        try bytes.write(to: output, options: .withoutOverwriting)
        let lines = try FinderDiagramOCR.recognize(output, mode: .accurate)
        func coords(_ r: CGRect) -> [CGFloat] { [r.minX, r.minY, r.width, r.height] }
        let result: [String: Any] = ["windowBounds": coords(geometry.window), "viewportBounds": coords(geometry.viewport),
            "cropPixels": coords(local), "frameViewportPixels": coords(crop),
            "recognizedLines": lines.map { ["text": $0.text, "bounds": coords($0.bounds)] as [String: Any] }]
        // Read the source-derived expected labels on stdin. A visual mismatch
        // or framework error fails this invocation, never retries another input.
        let labels = try JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile())
        try FinderDiagramOCR.verify(labels) { _ in lines }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
    }
}
