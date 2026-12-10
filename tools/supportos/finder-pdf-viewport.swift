import AppKit
import CryptoKit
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

    static func png(_ path: String) throws -> CGImage {
        guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
              CGImageSourceGetType(source) == "public.png" as CFString,
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = info[kCGImagePropertyPixelWidth] as? Int, let h = info[kCGImagePropertyPixelHeight] as? Int,
              (1...8192).contains(w), (1...8192).contains(h), w * h <= 24_000_000,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw FinderPDFViewport.Invalid("Invalid bounded Finder PNG")
        }
        return image
    }

    static func windowCrop(_ args: ArraySlice<String>, in image: CGImage) throws -> CGRect {
        let pixels = args.compactMap(Int.init)
        guard args.count == 4, pixels.count == 4, pixels[2] > 0, pixels[3] > 0 else {
            throw FinderPDFViewport.Invalid("Invalid Finder window pixel bounds")
        }
        let crop = CGRect(x: pixels[0], y: pixels[1], width: pixels[2], height: pixels[3])
        guard CGRect(x: 0, y: 0, width: image.width, height: image.height).contains(crop) else {
            throw FinderPDFViewport.Invalid("Host window is outside the original frame")
        }
        return crop
    }

    // Compare the actual decoded pixels, independent of PNG filtering, ancillary
    // chunks, channel layout or color-space labels. Draw at exactly native size.
    static func pixelDigest(_ image: CGImage) throws -> SHA256.Digest {
        let width = image.width, height = image.height
        guard let color = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                  bytesPerRow: width * 4, space: color,
                  bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue) else {
            throw FinderPDFViewport.Invalid("Could not allocate bounded pixel comparison")
        }
        context.setBlendMode(.copy)
        context.interpolationQuality = .none
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let pixels = context.data else { throw FinderPDFViewport.Invalid("Missing decoded pixels") }
        return withExtendedLifetime(context) {
            SHA256.hash(data: Data(bytesNoCopy: pixels, count: width * height * 4, deallocator: .none))
        }
    }

    static func compare(_ original: CGImage, _ crop: CGRect, _ path: String) throws -> String {
        let retained = try png(path)
        guard retained.width == Int(crop.width), retained.height == Int(crop.height),
              let expected = original.cropping(to: crop) else {
            throw FinderPDFViewport.Invalid("Retained Finder crop has different dimensions")
        }
        let computed = try pixelDigest(expected)
        guard try pixelDigest(retained) == computed else { throw FinderPDFViewport.Invalid("Retained Finder crop has different pixels") }
        return computed.map { String(format: "%02x", $0) }.joined()
    }

    static func run() throws {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.count == 7 && args[0] == "--window-only" {
            let frame = try png(args[1])
            let window = try windowCrop(args[3...6], in: frame)
            let hash = try compare(frame, window, args[2])
            FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: ["windowPixelsSha256": hash]))
            return
        }
        guard args.count == 9,
              let tree = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: args[1]))) as? [String: Any] else {
            throw FinderPDFViewport.Invalid("Expected original PNG, AX tree, output PNG, window bounds, retained window and viewport")
        }
        let frame = try png(args[0])
        let window = try windowCrop(args[3...6], in: frame)
        let windowHash = try compare(frame, window, args[7])
        let geometry = try FinderPDFViewport(tree: tree)
        let local = try geometry.pixelCrop(imageWidth: Int(window.width), imageHeight: Int(window.height))
        let crop = local.offsetBy(dx: window.minX, dy: window.minY)
        let paneHash = try compare(frame, crop, args[8])
        guard let pane = frame.cropping(to: crop),
              let bytes = NSBitmapImageRep(cgImage: pane).representation(using: .png, properties: [:]) else {
            throw FinderPDFViewport.Invalid("Could not materialize the original host PDF viewport")
        }
        let output = URL(fileURLWithPath: args[2])
        try bytes.write(to: output, options: .withoutOverwriting)
        let lines = try FinderDiagramOCR.recognize(output, mode: .accurate)
        func coords(_ r: CGRect) -> [CGFloat] { [r.minX, r.minY, r.width, r.height] }
        let result: [String: Any] = ["windowBounds": coords(geometry.window), "viewportBounds": coords(geometry.viewport),
            "windowPixelsSha256": windowHash, "viewportPixelsSha256": paneHash,
            "cropPixels": coords(local), "frameViewportPixels": coords(crop),
            "recognizedLines": lines.map { ["text": $0.text, "bounds": coords($0.bounds)] as [String: Any] }]
        // Read the source-derived expected labels on stdin. A visual mismatch
        // or framework error fails this invocation, never retries another input.
        let labels = try JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile())
        try FinderDiagramOCR.verify(labels) { _ in lines }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
    }
}
