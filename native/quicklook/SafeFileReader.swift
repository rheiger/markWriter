import Foundation
import Darwin
import UniformTypeIdentifiers

enum FinderFileRoute {
    static let exactNames: Set<String> = ["Dockerfile", ".gitignore", ".dockerignore"]

    static func accepts(_ type: UTType?, filename: String, declarations: [String]) -> Bool {
        guard let type else { return false }
        if type == .data { return exactNames.contains(filename) }
        // public.data is present solely to receive extensionless names. Its many
        // subtypes are eligible only through a separately supported declaration.
        return declarations.lazy.filter { $0 != UTType.data.identifier }.contains {
            UTType($0).map { type.conforms(to: $0) } ?? false
        }
    }

    static func accepts(_ url: URL) throws -> Bool {
        let info = Bundle.main.object(forInfoDictionaryKey: "NSExtension") as? [String: Any]
        let attributes = info?["NSExtensionAttributes"] as? [String: Any]
        let supported = attributes?["QLSupportedContentTypes"] as? [String] ?? []
        let type = try url.resourceValues(forKeys: [.contentTypeKey]).contentType
        return accepts(type, filename: url.lastPathComponent, declarations: supported)
    }
}

enum SafeFileReader {
    static func read(_ url: URL) throws -> Data {
        let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { _ = close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        guard (info.st_mode & S_IFMT) == S_IFREG else { throw POSIXError(.EINVAL) }
        var result = Data()
        var buffer = [UInt8](repeating: 0, count: 16_384)
        while result.count <= PreviewRenderer.limit {
            let remaining = PreviewRenderer.limit + 1 - result.count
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
