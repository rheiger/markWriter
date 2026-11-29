import AppKit
import CryptoKit
import Darwin
import Foundation
import Security

let supportOSID = "com.markwriter.supportos-qualification"
let supportOSShare = URL(fileURLWithPath: "/Volumes/My Shared Files/markWriter", isDirectory: true)
let supportOSSpool = supportOSShare.appendingPathComponent("release-assets/pi-2.24/supportos", isDirectory: true)
let supportOSCache = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Caches/" + supportOSID, isDirectory: true)
let supportOSRegistration = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
let supportOSPackageLimit = 128 * 1024 * 1024
let supportOSBundlePath = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Applications/MarkWriter SupportOS Qualification.app", isDirectory: true)

struct SupportOSError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

func supportOSRequire(_ condition: Bool, _ message: String) throws {
    guard condition else { throw SupportOSError(message) }
}

func supportOSJSON(_ value: Any, to path: URL) throws {
    let bytes = try JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys])
    try bytes.write(to: path, options: .atomic)
}

func supportOSHex(_ data: SHA256.Digest) -> String {
    data.map { String(format: "%02x", $0) }.joined()
}

func supportOSSHA256(_ path: URL, limit: Int = supportOSPackageLimit) throws -> String {
    let handle = try FileHandle(forReadingFrom: path)
    defer { try? handle.close() }
    var hash = SHA256()
    var total = 0
    while let chunk = try handle.read(upToCount: 64 * 1024), !chunk.isEmpty {
        total += chunk.count
        try supportOSRequire(total <= limit, "Input exceeds the supported size")
        hash.update(data: chunk)
    }
    return supportOSHex(hash.finalize())
}

func supportOSFileType(_ url: URL) -> mode_t? {
    var info = stat()
    guard lstat(url.path, &info) == 0 else { return nil }
    return info.st_mode & S_IFMT
}

func supportOSRegularInput(_ url: URL, limit: Int) throws {
    var info = stat()
    try supportOSRequire(lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFREG &&
                         info.st_size > 0 && info.st_size <= limit, "Invalid fixed input: " + url.lastPathComponent)
}

func supportOSCopyInput(_ source: URL, to destination: URL, limit: Int) throws -> String {
    let input = open(source.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
    try supportOSRequire(input >= 0, "Cannot open fixed package input")
    let reader = FileHandle(fileDescriptor: input, closeOnDealloc: true)
    defer { try? reader.close() }
    var info = stat()
    try supportOSRequire(fstat(input, &info) == 0 && info.st_mode & S_IFMT == S_IFREG &&
                         info.st_size > 0 && info.st_size <= limit, "Expected a bounded regular package")
    let output = open(destination.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, S_IRUSR | S_IWUSR)
    try supportOSRequire(output >= 0, "Cannot create guest-local package")
    let writer = FileHandle(fileDescriptor: output, closeOnDealloc: true)
    defer { try? writer.close() }
    var hash = SHA256()
    var total = 0
    while let chunk = try reader.read(upToCount: 64 * 1024), !chunk.isEmpty {
        total += chunk.count
        try supportOSRequire(total <= limit, "Package grew beyond the supported size while copying")
        hash.update(data: chunk)
        try writer.write(contentsOf: chunk)
    }
    try supportOSRequire(total > 0, "Package was empty after copying")
    return supportOSHex(hash.finalize())
}

func supportOSLocalDirectory(_ url: URL) throws {
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true,
                                            attributes: [.posixPermissions: 0o700])
    try supportOSRequire(supportOSFileType(url) == S_IFDIR && url.standardizedFileURL.path ==
                         url.resolvingSymlinksInPath().path, "Expected a private local directory")
}

// A fixed absolute executable, bounded time and output, without shell evaluation.
struct SupportOSCommandResult {
    let status: Int32
    let output: String

    // macOS route can report this error while returning exit status zero.
    var reportsNoRoute: Bool {
        output.trimmingCharacters(in: .whitespacesAndNewlines) == "route: writing to routing socket: not in table"
    }
}

func supportOSCommand(_ binary: String, _ arguments: [String], seconds: Double = 10) throws -> SupportOSCommandResult {
    let output = supportOSCache.appendingPathComponent("command-" + UUID().uuidString)
    guard FileManager.default.createFile(atPath: output.path, contents: nil, attributes: [.posixPermissions: 0o600]) else {
        throw SupportOSError("Cannot create guest-local command log")
    }
    defer { try? FileManager.default.removeItem(at: output) }
    let handle = try FileHandle(forWritingTo: output)
    defer { try? handle.close() }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: binary)
    process.arguments = arguments
    process.standardOutput = handle
    process.standardError = handle
    process.standardInput = FileHandle.nullDevice
    try process.run()
    let deadline = ProcessInfo.processInfo.systemUptime + seconds
    while process.isRunning && ProcessInfo.processInfo.systemUptime < deadline {
        Thread.sleep(forTimeInterval: 0.02)
    }
    if process.isRunning {
        kill(process.processIdentifier, SIGKILL)
        process.waitUntilExit()
        throw SupportOSError("Timed out running " + binary)
    }
    process.waitUntilExit()
    let reader = try FileHandle(forReadingFrom: output)
    defer { try? reader.close() }
    let data = try reader.read(upToCount: 512 * 1024 + 1) ?? Data()
    try supportOSRequire(data.count <= 512 * 1024, "Excess output from " + binary)
    return SupportOSCommandResult(status: process.terminationStatus, output: String(decoding: data, as: UTF8.self))
}

@discardableResult
func supportOSRun(_ binary: String, _ arguments: [String], seconds: Double = 10) throws -> String {
    let result = try supportOSCommand(binary, arguments, seconds: seconds)
    guard result.status == 0 else {
        throw SupportOSError("\(binary) exited \(result.status): " + result.output.prefix(1500))
    }
    return result.output
}

func supportOSGuestGuard() throws {
    var virtualized: Int32 = 0
    var size = MemoryLayout<Int32>.size
    let status = sysctlbyname("kern.hv_vmm_present", &virtualized, &size, nil, 0)
    try supportOSRequire(status == 0 && virtualized == 1, "SupportOS requires an Apple virtual machine")
    var filesystem = statfs()
    let mounted = statfs(supportOSShare.path, &filesystem)
    let type = withUnsafeBytes(of: &filesystem.f_fstypename) { bytes in
        String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
    try supportOSRequire(mounted == 0 && ["AppleVirtIOFS", "virtiofs"].contains(type),
                         "The fixed writable VirtioFS share is unavailable (\(type))")
    try supportOSRequire(Bundle.main.bundleIdentifier == supportOSID &&
        Bundle.main.bundleURL.resolvingSymlinksInPath().path == supportOSBundlePath.resolvingSymlinksInPath().path,
        "Use the installed, sealed SupportOS qualification app")
}

func supportOSCodeDetails(_ bundle: URL, identifier: String) throws -> String {
    try supportOSRun("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle.path])
    let details = try supportOSRun("/usr/bin/codesign", ["-dvvv", bundle.path])
    let lines = details.components(separatedBy: .newlines)
    try supportOSRequire(lines.contains("Identifier=" + identifier) && lines.contains("Signature=adhoc"),
                         "Unexpected code identity for " + bundle.lastPathComponent)
    return details
}

func supportOSCodeHash(_ details: String) throws -> String {
    guard let line = details.components(separatedBy: .newlines).first(where: { $0.hasPrefix("CDHash=") }) else {
        throw SupportOSError("Code signature did not report a CDHash")
    }
    let hash = String(line.dropFirst(7))
    try supportOSRequire(hash.range(of: "^[a-f0-9]{40}$", options: .regularExpression) != nil, "Invalid code hash")
    return hash
}

struct SupportOSProcessIdentity: Equatable {
    let pid: pid_t
    let path: String
    let started: String

    init?(pid: pid_t) {
        guard pid > 1 else { return nil }
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
        let length = buffer.withUnsafeMutableBytes { proc_pidpath(pid, $0.baseAddress, UInt32($0.count)) }
        guard length > 0 else { return nil }
        var info = proc_bsdinfo()
        let count = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, count) == count && info.pbi_uid == getuid() else { return nil }
        self.pid = pid
        self.path = URL(fileURLWithPath: String(cString: buffer)).resolvingSymlinksInPath().path
        self.started = "\(info.pbi_start_tvsec).\(info.pbi_start_tvusec)"
    }
}

func supportOSVerifyProcess(_ process: SupportOSProcessIdentity, executable: URL, codeHash: String) throws {
    try supportOSRequire(process.path == executable.resolvingSymlinksInPath().path, "Live executable path mismatch")
    var code: SecCode?
    var requirement: SecRequirement?
    let attributes = [kSecGuestAttributePid as String: NSNumber(value: process.pid)] as CFDictionary
    let expression = ("cdhash H\"" + codeHash + "\"") as CFString
    let flags = SecCSFlags()
    guard SecCodeCopyGuestWithAttributes(nil, attributes, flags, &code) == errSecSuccess, let code,
          SecRequirementCreateWithString(expression, flags, &requirement) == errSecSuccess, let requirement,
          SecCodeCheckValidity(code, flags, requirement) == errSecSuccess,
          SupportOSProcessIdentity(pid: process.pid) == process else {
        throw SupportOSError("Live packaged-process signature or process lifetime mismatch")
    }
}

func supportOSPids(executable: URL) throws -> [pid_t] {
    let lines = try supportOSRun("/bin/ps", ["-axww", "-o", "pid=,comm="])
    let expected = executable.resolvingSymlinksInPath().path
    return lines.split(separator: "\n").compactMap { line in
        let fields = line.split(maxSplits: 1, whereSeparator: \.isWhitespace)
        guard fields.count == 2, let pid = pid_t(fields[0]),
              URL(fileURLWithPath: String(fields[1])).resolvingSymlinksInPath().path == expected else { return nil }
        return pid
    }
}

func supportOSStop(_ process: SupportOSProcessIdentity) throws {
    guard SupportOSProcessIdentity(pid: process.pid) == process else { return }
    _ = kill(process.pid, SIGTERM)
    for _ in 0..<50 {
        if SupportOSProcessIdentity(pid: process.pid) != process { return }
        Thread.sleep(forTimeInterval: 0.04)
    }
    guard SupportOSProcessIdentity(pid: process.pid) == process else { return }
    _ = kill(process.pid, SIGKILL)
    for _ in 0..<50 {
        if SupportOSProcessIdentity(pid: process.pid) != process { return }
        Thread.sleep(forTimeInterval: 0.04)
    }
    throw SupportOSError("Guest-local process did not stop: \(process.pid)")
}

func supportOSStartIndependentWatchdog(_ executable: URL, arguments: [String]) throws -> pid_t {
    var attrs: posix_spawnattr_t?
    try supportOSRequire(posix_spawnattr_init(&attrs) == 0, "Cannot configure an independent watchdog")
    defer { posix_spawnattr_destroy(&attrs) }
    try supportOSRequire(posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_SETSID)) == 0,
                         "Cannot isolate the watchdog session")
    var argv = ([executable.path] + arguments).map { strdup($0) }
    defer { argv.forEach { free($0) } }
    try supportOSRequire(argv.allSatisfy { $0 != nil }, "Cannot construct fixed watchdog arguments")
    argv.append(nil)
    var envp = [UnsafeMutablePointer<CChar>?](repeating: nil, count: 1)
    var child: pid_t = 0
    try supportOSRequire(posix_spawn(&child, executable.path, nil, &attrs, &argv, &envp) == 0 && child > 1,
                         "Cannot launch the independent resume watchdog")
    return child
}

func supportOSArm64ImageUUID(_ executable: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: executable)
    defer { try? handle.close() }
    guard let header = try handle.read(upToCount: 32), header.count == 32 else {
        throw SupportOSError("Invalid Mach-O header")
    }
    func value(_ bytes: Data, _ offset: Int) -> UInt32 {
        bytes.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset, as: UInt32.self) }.littleEndian
    }
    let commandCount = Int(value(header, 16))
    let commandLength = Int(value(header, 20))
    try supportOSRequire(value(header, 0) == 0xfeedfacf && value(header, 4) == 0x0100000c &&
                         commandCount > 0 && commandLength >= 8 && commandLength <= 1024 * 1024,
                         "Expected a bounded arm64 Mach-O image")
    guard let commands = try handle.read(upToCount: commandLength), commands.count == commandLength else {
        throw SupportOSError("Incomplete Mach-O load commands")
    }
    var offset = 0
    for _ in 0..<commandCount {
        try supportOSRequire(offset + 8 <= commands.count, "Truncated Mach-O command")
        let length = Int(value(commands, offset + 4))
        try supportOSRequire(length >= 8 && length <= commands.count - offset, "Invalid Mach-O command")
        if value(commands, offset) == 0x1b && length == 24 {
            let bytes = [UInt8](commands[(offset + 8)..<(offset + 24)])
            return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                               bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15])).uuidString.lowercased()
        }
        offset += length
    }
    throw SupportOSError("Arm64 image lacks an LC_UUID")
}
