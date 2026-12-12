import Foundation
import Darwin
import UniformTypeIdentifiers

enum FinderFileRoute {
    static let exactNames: Set<String> = ["Dockerfile", ".gitignore", ".dockerignore"]

    static func accepts(_ type: UTType?, filename: String, declarations: [String]) -> Bool {
        guard let type else { return false }
        if type == .data { return exactNames.contains(filename) }
        let suffix = (filename as NSString).pathExtension.lowercased()
        // Do not match a competing type for an ambiguous suffix (or an
        // unrelated extension that another application maps to these UTIs).
        if suffix == "m" || suffix == "mm" || type.conforms(to: .objectiveCSource) || type.conforms(to: .objectiveCPlusPlusSource) {
            return declarations.contains(type.identifier) &&
                ((suffix == "m" && type == .objectiveCSource) || (suffix == "mm" && type == .objectiveCPlusPlusSource))
        }
        // public.data is present solely to receive extensionless names. Its many
        // subtypes are eligible only through a separately supported declaration.
        return declarations.lazy.filter { $0 != UTType.data.identifier }.contains {
            // Restrict only the new generic declaration so existing XML
            // declarations still match their previously supported subtypes.
            if $0 == UTType.propertyList.identifier, suffix != "plist" {
                return false
            }
            return UTType($0).map { type.conforms(to: $0) } ?? false
        }
    }

    static func usesNativeMediaFallback(_ type: UTType, extension suffix: String) -> Bool {
        // Another app may make TypeScript the preferred UTI for .ts. Still
        // check the bytes before handing a possible movie to the text renderer.
        suffix.lowercased() == "ts" || type.conforms(to: .mpeg2TransportStream)
    }

    // A binary transport stream and TypeScript source can have the same suffix and
    // system type. Let Finder open genuine media with its native interactive player.
    static func isTransportSource(_ bytes: Data) -> Bool {
        guard bytes.count <= PreviewRenderer.limit,
              !bytes.contains(where: { $0 < 32 && ![9, 10, 13].contains($0) || $0 == 127 }),
              String(data: bytes, encoding: .utf8) != nil else { return false }
        // MPEG-TS, M2TS and broadcast packets use fixed sync-byte spacing.
        for (offset, stride) in [(0, 188), (4, 192), (0, 204)] where bytes.count > offset + 2 * stride {
            if (0..<3).allSatisfy({ bytes[offset + $0 * stride] == 0x47 }) { return false }
        }
        return true
    }

    // nil tells Quick Look to present the original media URL. Reject unrelated
    // generic entries before opening their contents.
    static func previewData(_ url: URL) throws -> Data? {
        let info = Bundle.main.object(forInfoDictionaryKey: "NSExtension") as? [String: Any]
        let attributes = info?["NSExtensionAttributes"] as? [String: Any]
        let supported = attributes?["QLSupportedContentTypes"] as? [String] ?? []
        let metadata = try url.resourceValues(forKeys: [.contentTypeKey, .fileSizeKey])
        guard let type = metadata.contentType, accepts(type, filename: url.lastPathComponent, declarations: supported),
              !PreviewRenderer.declinesExtension(url.pathExtension) else { throw CocoaError(.featureUnsupported) }
        let isTransport = usesNativeMediaFallback(type, extension: url.pathExtension)
        if isTransport && (url.pathExtension.lowercased() != "ts" || (metadata.fileSize ?? 0) > PreviewRenderer.limit) {
            return nil
        }
        let bytes = try SafeFileReader.read(url)
        if isTransport && !isTransportSource(bytes) { return nil }
        return bytes
    }
}

enum SafeFileReader {
    static func read(_ url: URL, limit: Int = PreviewRenderer.limit) throws -> Data {
        let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { _ = close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        guard (info.st_mode & S_IFMT) == S_IFREG else { throw POSIXError(.EINVAL) }
        var result = Data()
        var buffer = [UInt8](repeating: 0, count: 16_384)
        while result.count <= limit {
            let remaining = limit + 1 - result.count
            let count = Darwin.read(fd, &buffer, min(remaining, buffer.count))
            if count < 0 {
                if errno == EINTR { continue }
                throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
            }
            if count == 0 { break }
            result.append(contentsOf: buffer.prefix(count))
        }
        return result
    }
}

// The host stores versioned JSON in Application Support, outside the extension's
// sandbox home. Read only this file, at request time, including after rollback.
enum FinderPreferences {
    static func lineNumbers() -> Bool {
        var entry = passwd()
        var result: UnsafeMutablePointer<passwd>?
        var buffer = [CChar](repeating: 0, count: Int(max(16384, sysconf(_SC_GETPW_R_SIZE_MAX))))
        return buffer.withUnsafeMutableBufferPointer { bytes in
            guard getpwuid_r(getuid(), &entry, bytes.baseAddress, bytes.count, &result) == 0,
                  result != nil, let directory = entry.pw_dir else { return true }
            let file = URL(fileURLWithPath: String(cString: directory), isDirectory: true)
                .appendingPathComponent("Library/Application Support/com.markwriter.app/preferences.json")
            return lineNumbers(at: file)
        }
    }

    static func lineNumbers(at file: URL) -> Bool {
        // A malformed, missing, oversized or newer record gets the new-profile default.
        // Decode a real JSON boolean; NSNumber bridging would also accept 0 and 1.
        struct Record: Decodable {
            struct Config: Decodable { let defaultLineNumbers: Bool? }
            let version: Int
            let config: Config
        }
        let limit = 1_048_576
        guard let data = try? SafeFileReader.read(file, limit: limit), data.count <= limit,
              let record = try? JSONDecoder().decode(Record.self, from: data),
              record.version == 1 else { return true }
        return record.config.defaultLineNumbers ?? true
    }
}
