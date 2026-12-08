import Foundation
import Darwin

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
