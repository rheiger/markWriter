import AppKit
import ApplicationServices
import CoreGraphics
import Darwin
import Foundation

private let fm = FileManager.default
private let schemaVersion = 1
private let identifier = "com.markwriter.app"
private let extensionIdentifier = "com.markwriter.app.quicklook"
private let previewPoint = "com.apple.quicklook.preview"
private let receiptLimit = 64 * 1024

private enum JobMode: String, Decodable {
    case qualify
    case timeoutAfterInstall = "timeout-after-install"
}

private enum FidelityVariant: String, Decodable {
    case lf
    case crlf
}

private struct Job: Decodable {
    let schemaVersion: Int
    let jobId: String
    let packageSha256: String
    let mode: JobMode
    let source: String
    let packageVersion: String
    let appExecutableSha256: String
    let capture: SupportOSCaptureMode
    let fidelityVariant: FidelityVariant

    init(_ path: URL, expectedID: String) throws {
        let fd = open(path.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        try supportOSRequire(fd >= 0, "Cannot open fixed request")
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        try supportOSRequire(fstat(fd, &info) == 0 && info.st_mode & S_IFMT == S_IFREG &&
            info.st_size > 0 && info.st_size <= 4096, "Invalid fixed request file")
        let bytes = try handle.read(upToCount: 4097) ?? Data()
        try supportOSRequire(bytes.count <= 4096, "Request exceeds the supported size")
        let fields = try JSONSerialization.jsonObject(with: bytes) as? [String: Any]
        try supportOSRequire(Set(fields?.keys.map { $0 } ?? []) ==
            ["schemaVersion", "jobId", "packageSha256", "mode", "source", "packageVersion",
             "appExecutableSha256", "capture", "fidelityVariant"], "Unexpected request fields")
        self = try JSONDecoder().decode(Job.self, from: bytes)
        try supportOSRequire(schemaVersion == 2 && jobId == expectedID &&
            [packageSha256, appExecutableSha256].allSatisfy {
                $0.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
            } && source.range(of: "^[0-9a-f]{40}$", options: .regularExpression) != nil &&
            packageVersion.range(of: "^[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3}$",
                                 options: .regularExpression) != nil, "Invalid request values")
    }
}

struct SupportOSInstall {
    let root: URL
    private let appName = "MarkWriter.app"
    private static let extensionPath = "Contents/PlugIns/MarkWriterQuickLook.appex"
    private let executablePath = "Contents/MacOS/markwriter"
    private let ownerName = ".supportos-install-owner"
    private var applications: URL { supportOSBundlePath.deletingLastPathComponent() }
    private var installationDirectory: URL {
        applications.appendingPathComponent("MarkWriter SupportOS Job " + root.lastPathComponent, isDirectory: true)
    }
    private var retired: URL { root.appendingPathComponent("retired-installation", isDirectory: true) }
    private var retiredApp: URL { retired.appendingPathComponent(appName, isDirectory: true) }
    private static var recheckDirectory: URL {
        fm.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/" + supportOSID, isDirectory: true)
            .appendingPathComponent("registration-rechecks", isDirectory: true)
    }

    var app: URL { installationDirectory.appendingPathComponent(appName, isDirectory: true) }
    var appExecutable: URL { app.appendingPathComponent(executablePath) }
    var extensionBundle: URL { app.appendingPathComponent(Self.extensionPath) }
    var extensionExecutable: URL { extensionBundle.appendingPathComponent("Contents/MacOS/QuickLookPrototype") }
    var renderer: URL { extensionBundle.appendingPathComponent("Contents/Resources/quicklook-render.js") }
    var mounted: URL { root.appendingPathComponent("mount", isDirectory: true) }
    var package: URL { root.appendingPathComponent("package.dmg") }

    private func requireLocalDirectory(_ directory: URL) throws {
        try supportOSRequire(supportOSFileType(directory) == S_IFDIR &&
                             directory.standardizedFileURL.path == directory.resolvingSymlinksInPath().path,
                             "Expected a real directory at " + directory.path)
    }

    private func readOwner(_ path: URL) throws -> Data {
        let fd = open(path.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        try supportOSRequire(fd >= 0, "Could not read private installation ownership")
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        try supportOSRequire(fstat(fd, &info) == 0 && info.st_mode & S_IFMT == S_IFREG && info.st_size == 36,
                             "Invalid private installation ownership file")
        let token = try handle.read(upToCount: 37) ?? Data()
        try supportOSRequire(token.count == 36 && UUID(uuidString: String(decoding: token, as: UTF8.self)) != nil,
                             "Invalid private installation ownership token")
        return token
    }

    private func requireOwnedInstallation(at directory: URL) throws {
        try requireLocalDirectory(root)
        try requireLocalDirectory(applications)
        try requireLocalDirectory(directory)
        let expected = try readOwner(root.appendingPathComponent(ownerName))
        let found = try readOwner(directory.appendingPathComponent(ownerName))
        try supportOSRequire(expected == found, "Applications directory ownership does not match this job")
        let entries = try fm.contentsOfDirectory(atPath: directory.path)
        try supportOSRequire(Set(entries).isSubset(of: [ownerName, appName]),
                             "Applications directory contains files outside this job")
        let bundle = directory.appendingPathComponent(appName, isDirectory: true)
        if supportOSFileType(bundle) != nil { try requireLocalDirectory(bundle) }
    }

    private func moveOwnedDirectory(from source: URL, to destination: URL) throws {
        guard renamex_np(source.path, destination.path, UInt32(RENAME_EXCL)) == 0 else {
            let status = errno
            throw SupportOSError("Could not move the owned installation to " + destination.path + ": " +
                                 String(cString: strerror(status)))
        }
    }

    func install(into evidence: URL, expectedVersion: String, expectedExecutable: String) throws -> [String: Any] {
        try requireLocalDirectory(root)
        try requireLocalDirectory(applications)
        try supportOSRequire(supportOSFileType(installationDirectory) == nil, "The job Applications directory already exists")
        let stage = root.appendingPathComponent("staged-installation", isDirectory: true)
        let stagedApp = stage.appendingPathComponent(appName, isDirectory: true)
        let stagedExtension = stagedApp.appendingPathComponent(Self.extensionPath, isDirectory: true)
        try fm.createDirectory(at: stage, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let token = Data(UUID().uuidString.utf8)
        try token.write(to: root.appendingPathComponent(ownerName), options: .withoutOverwriting)
        try token.write(to: stage.appendingPathComponent(ownerName), options: .withoutOverwriting)
        _ = try supportOSRun("/usr/bin/hdiutil", ["verify", package.path], seconds: 60)
        try supportOSLocalDirectory(mounted)
        _ = try supportOSRun("/usr/bin/hdiutil", ["attach", package.path, "-readonly", "-nobrowse",
                                                "-mountpoint", mounted.path], seconds: 45)
        let mountedApp = mounted.appendingPathComponent("MarkWriter.app", isDirectory: true)
        try supportOSRequire(supportOSFileType(mountedApp) == S_IFDIR, "DMG does not contain a regular MarkWriter app bundle")
        _ = try supportOSRun("/usr/bin/ditto", [mountedApp.path, stagedApp.path], seconds: 30)
        _ = try supportOSRun("/usr/bin/hdiutil", ["detach", mounted.path], seconds: 25)
        try requireLocalDirectory(stagedApp)
        try requireLocalDirectory(stagedExtension)
        let appCode = try supportOSCodeDetails(stagedApp, identifier: identifier)
        let extensionCode = try supportOSCodeDetails(stagedExtension, identifier: extensionIdentifier)
        guard let version = Bundle(url: stagedApp)?.infoDictionary?["CFBundleShortVersionString"] as? String,
            version == Bundle(url: stagedExtension)?.infoDictionary?["CFBundleShortVersionString"] as? String else {
            throw SupportOSError("App and extension bundle versions differ")
        }
        let appExecutableHash = try supportOSSHA256(stagedApp.appendingPathComponent(executablePath))
        try supportOSRequire(version == expectedVersion && appExecutableHash == expectedExecutable,
                             "Installed app version or executable does not match the reviewed hosted manifest")
        try appCode.write(to: evidence.appendingPathComponent("app-signature.txt"), atomically: true, encoding: .utf8)
        try extensionCode.write(to: evidence.appendingPathComponent("provider-signature.txt"), atomically: true, encoding: .utf8)
        // The ownership token arrives with the sealed bundle in one move. An
        // interrupted job can recover it without adopting a pre-existing folder.
        try moveOwnedDirectory(from: stage, to: installationDirectory)
        try registerApplication()
        return [
            "version": version,
            "applicationPath": app.path,
            "appCDHash": try supportOSCodeHash(appCode),
            "appExecutableSha256": appExecutableHash,
            "appImageUUID": try supportOSArm64ImageUUID(appExecutable),
            "providerCDHash": try supportOSCodeHash(extensionCode),
            "providerPath": extensionExecutable.path,
            "providerExecutableSha256": try supportOSSHA256(extensionExecutable),
            "providerImageUUID": try supportOSArm64ImageUUID(extensionExecutable),
            "rendererSha256": try supportOSSHA256(renderer),
        ]
    }

    func registerApplication() throws {
        try requireOwnedInstallation(at: installationDirectory)
        _ = try supportOSRun(supportOSRegistration, ["-f", app.path], seconds: 20)
    }

    @MainActor
    func waitForDiscoverableProvider(in evidence: URL, phase: String) async throws -> Bool {
        try requireOwnedInstallation(at: installationDirectory)
        let expected = extensionBundle.resolvingSymlinksInPath().path
        let trace = evidence.appendingPathComponent("quicklook-discovery-" + phase + ".txt")
        let deadline = ProcessInfo.processInfo.systemUptime + 8
        // An expanded registry query can include entries omitted by ordinary
        // Quick Look discovery. Use the default protocol-wide query here.
        while ProcessInfo.processInfo.systemUptime < deadline {
            let query = try supportOSCommand("/usr/bin/pluginkit", ["-m", "-vv", "-p", previewPoint], seconds: 2)
            try query.output.write(to: trace, atomically: true, encoding: .utf8)
            if query.status == 0 && query.output.components(separatedBy: .newlines).contains(where: { row in
                let property = row.trimmingCharacters(in: .whitespaces)
                guard property.hasPrefix("Path = ") else { return false }
                return URL(fileURLWithPath: String(property.dropFirst(7))).resolvingSymlinksInPath().path == expected
            }) {
                return true
            }
            try await Task.sleep(for: .milliseconds(250))
        }
        return false
    }

    func launch(profile: URL, document: URL? = nil) throws -> SupportOSProcessIdentity {
        try supportOSLocalDirectory(profile)
        let result = try supportOSRun("/usr/bin/open",
            ["-n", "-a", app.path, "--env", "MARKWRITER_PROFILE_DIR=" + profile.path] + (document.map { [$0.path] } ?? []),
            seconds: 15)
        let deadline = ProcessInfo.processInfo.systemUptime + 12
        while ProcessInfo.processInfo.systemUptime < deadline {
            let pids = try supportOSPids(executable: appExecutable)
            if pids.count == 1, let process = SupportOSProcessIdentity(pid: pids[0]) { return process }
            Thread.sleep(forTimeInterval: 0.1)
        }
        throw SupportOSError("Installed app launch was not observed: " + result)
    }

    func cleanup(boot: String) -> [String: Any] {
        var errors: [String] = []
        func check(_ label: String, _ action: () throws -> Void) {
            do { try action() } catch { errors.append(label + ": " + error.localizedDescription) }
        }
        let resume = root.appendingPathComponent("resume-watchdog")
        if supportOSFileType(resume.appendingPathComponent("armed")) == S_IFREG {
            let deadline = ProcessInfo.processInfo.systemUptime + 10
            while supportOSFileType(resume.appendingPathComponent("resumed")) == nil &&
                    ProcessInfo.processInfo.systemUptime < deadline {
                Thread.sleep(forTimeInterval: 0.1)
            }
        }
        var ownsApplicationDirectory = false
        var applicationDirectoryRemoved = false
        var retiredRegistrationRemoved: Bool?
        check("Applications directory ownership") {
            try requireLocalDirectory(applications)
            applicationDirectoryRemoved = supportOSFileType(installationDirectory) == nil
            if !applicationDirectoryRemoved {
                try requireOwnedInstallation(at: installationDirectory)
                ownsApplicationDirectory = true
            }
        }
        if ownsApplicationDirectory {
            check("application termination") {
                for pid in try supportOSPids(executable: appExecutable) {
                    if let process = SupportOSProcessIdentity(pid: pid), process.path == appExecutable.path {
                        try supportOSStop(process)
                    }
                }
                try supportOSRequire(tryPidsAreEmpty(appExecutable), "Application process remains")
            }
            check("provider termination") {
                for pid in try supportOSPids(executable: extensionExecutable) {
                    if let process = SupportOSProcessIdentity(pid: pid), process.path == extensionExecutable.path {
                        try supportOSStop(process)
                    }
                }
                try supportOSRequire(tryPidsAreEmpty(extensionExecutable), "Provider process remains")
            }
            if errors.isEmpty {
                check("Applications directory removal") {
                    try requireOwnedInstallation(at: installationDirectory)
                    // Retire atomically so interrupted deletion cannot remove
                    // the ownership marker while the bundle remains installed.
                    try moveOwnedDirectory(from: installationDirectory, to: retired)
                    applicationDirectoryRemoved = supportOSFileType(installationDirectory) == nil
                }
            }
        }
        if errors.isEmpty && applicationDirectoryRemoved && supportOSFileType(retired) != nil {
            retiredRegistrationRemoved = false
            check("retired application registration") {
                try requireOwnedInstallation(at: retired)
                if supportOSFileType(retiredApp) != nil { try fm.removeItem(at: retiredApp) }
                // Registering services can still see the old bundle if it exists
                // during unregister. Remove the bundle first and keep its owner
                // token so an interrupted cleanup can retry these exact paths.
                try scheduleRegistrationRecheck(boot: boot)
                try Self.removeRegistrations(of: [self])
                // Recursive scratch removal can lose either owner token first.
                // Advance atomically so an interrupted reap never restarts verification.
                let verified = root.appendingPathComponent("verified-retirement", isDirectory: true)
                try moveOwnedDirectory(from: retired, to: verified)
                retiredRegistrationRemoved = true
            }
        }
        var info = statfs()
        let mountActive = statfs(mounted.path, &info) == 0 && withUnsafeBytes(of: &info.f_mntonname) { bytes in
            String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self) == mounted.path
        }
        if mountActive {
            check("DMG detach") { _ = try supportOSRun("/usr/bin/hdiutil", ["detach", mounted.path], seconds: 25) }
        }
        if errors.isEmpty && supportOSFileType(root) != nil {
            check("guest-local scratch removal") {
                try requireLocalDirectory(root)
                try fm.removeItem(at: root)
            }
        }
        var result: [String: Any] = [
            "passed": errors.isEmpty && supportOSFileType(root) == nil && applicationDirectoryRemoved,
            "applicationDirectoryRemoved": applicationDirectoryRemoved, "errors": errors,
        ]
        if let retiredRegistrationRemoved { result["retiredRegistrationRemoved"] = retiredRegistrationRemoved }
        return result
    }

    private func scheduleRegistrationRecheck(boot: String) throws {
        try supportOSLocalDirectory(Self.recheckDirectory)
        let record = Self.recheckDirectory.appendingPathComponent(root.lastPathComponent)
        if supportOSFileType(record) == nil {
            try Data(boot.utf8).write(to: record, options: .atomic)
        }
        _ = try readOwner(record)
    }

    static func reconcileRegistrations(afterBoot boot: String) throws {
        try supportOSLocalDirectory(recheckDirectory)
        let entries = try fm.contentsOfDirectory(at: recheckDirectory, includingPropertiesForKeys: nil,
                                                 options: [.skipsHiddenFiles])
        try supportOSRequire(entries.count <= 16, "Too many pending registration rechecks")
        var overdue: [(SupportOSInstall, URL)] = []
        for record in entries {
            let id = record.lastPathComponent
            try supportOSRequire(UUID(uuidString: id)?.uuidString.lowercased() == id,
                                 "Unexpected registration recheck identity")
            let jobs = supportOSCache.appendingPathComponent("jobs", isDirectory: true)
            let install = SupportOSInstall(root: jobs.appendingPathComponent(id, isDirectory: true))
            let recordedBoot = String(decoding: try install.readOwner(record), as: UTF8.self)
            if UUID(uuidString: recordedBoot) != UUID(uuidString: boot) { overdue.append((install, record)) }
        }
        if overdue.isEmpty { return }
        try removeRegistrations(of: overdue.map { $0.0 })
        for (_, record) in overdue {
            try fm.removeItem(at: record)
            FileHandle.standardError.write(Data(("Rechecked retired registration after boot: " + record.lastPathComponent + "\n").utf8))
        }
    }

    private static func removeRegistrations(of installations: [SupportOSInstall]) throws {
        let bundles = try installations.flatMap { install in
            try install.requireLocalDirectory(install.applications)
            if supportOSFileType(install.root) != nil { try install.requireLocalDirectory(install.root) }
            if supportOSFileType(install.retired) != nil { try install.requireLocalDirectory(install.retired) }
            try install.requireAbsent(install.installationDirectory)
            try install.requireAbsent(install.retiredApp)
            return [install.app, install.retiredApp]
        }
        for bundle in bundles {
            let removal = try supportOSCommand(supportOSRegistration, ["-u", bundle.path], seconds: 5)
            // A private path may never have had a record. Verify both registries regardless.
            let noRecord = "failed to scan \(bundle.path): -10814"
            try supportOSRequire(removal.status == 0 ||
                                 (removal.status == 1 && removal.output.split(separator: "\n")
                                     .contains(where: { $0 == noRecord })),
                                 "Could not unregister \(bundle.path): " + removal.output.prefix(500))
        }
        _ = try supportOSRun(supportOSRegistration, ["-gc"], seconds: 12)
        try verifyRemovedRegistration(of: bundles)
    }

    private func requireAbsent(_ url: URL) throws {
        var info = stat()
        let result = lstat(url.path, &info)
        let error = errno
        try supportOSRequire(result == -1 && error == ENOENT, "Retired path is not absent: " + url.path)
    }

    private static func verifyRemovedRegistration(of applications: [URL]) throws {
        let bundlePaths = Set(applications.flatMap { bundle in
            [bundle.path, bundle.appendingPathComponent(extensionPath).path]
        })
        let registry = try supportOSCommand(supportOSRegistration, ["-dump"], seconds: 30,
                                            outputLimit: 64 * 1024 * 1024)
        try supportOSRequire(registry.status == 0 && registry.output.contains("bundle id:"),
                             "Could not read the Launch Services bundle records")
        let persistedPaths = registry.output.split(separator: "\n").lazy
            .filter { $0.hasPrefix("path:") }
            .compactMap { line -> String? in
                guard let recordID = line.range(of: " (0x", options: .backwards) else { return nil }
                return line[line.index(line.startIndex, offsetBy: 5)..<recordID.lowerBound]
                    .trimmingCharacters(in: .whitespaces)
            }
        try supportOSRequire(!persistedPaths.isEmpty, "Launch Services bundle paths were not readable")
        try supportOSRequire(!persistedPaths.contains(where: bundlePaths.contains),
                             "Launch Services still reports a retired app or provider")
        let plugins = try supportOSRun("/usr/bin/pluginkit", ["-m", "-ADvv", "-i", extensionIdentifier], seconds: 15)
        try supportOSRequire(!bundlePaths.contains(where: plugins.contains),
                             "PlugInKit still reports a retired app or provider")
    }

    private func tryPidsAreEmpty(_ executable: URL) -> Bool {
        (try? supportOSPids(executable: executable).isEmpty) == true
    }
}

private func offlineEvidence(_ target: URL) throws -> [String: Any] {
    var observations: [[String: Any]] = []
    for (family, routeFlags, address, url) in [
        ("IPv4", [String](), "1.1.1.1", "https://1.1.1.1/"),
        ("IPv6", ["-inet6"], "2606:4700:4700::1111", "https://[2606:4700:4700::1111]/"),
    ] {
        let defaultRoute = try supportOSCommand("/sbin/route", ["-n", "get"] + routeFlags + ["default"])
        let publicRoute = try supportOSCommand("/sbin/route", ["-n", "get"] + routeFlags + [address])
        let probe = try supportOSCommand("/usr/bin/curl",
            ["-q", "--globoff", "--noproxy", "*", "--silent", "--show-error", "--output", "/dev/null",
             "--connect-timeout", "3", "--max-time", "4", url], seconds: 6)
        let probeFailed = [7, 28].contains(probe.status)
        observations.append([
            "family": family,
            "defaultRouteExit": defaultRoute.status,
            "defaultRoute": defaultRoute.output,
            "defaultRouteAbsent": defaultRoute.reportsNoRoute,
            "publicRouteExit": publicRoute.status,
            "publicRoute": publicRoute.output,
            "publicRouteAbsent": publicRoute.reportsNoRoute,
            "publicProbeExit": probe.status,
            "publicProbe": probe.output,
            "publicProbeFailed": probeFailed,
            "passed": defaultRoute.reportsNoRoute && publicRoute.reportsNoRoute && probeFailed,
        ])
    }
    let result: [String: Any] = ["observations": observations, "passed": observations.allSatisfy { $0["passed"] as? Bool == true }]
    try supportOSJSON(result, to: target)
    try supportOSRequire(result["passed"] as? Bool == true, "Guest has a usable route or public probe did not establish isolation")
    return result
}

@main
struct SupportOSQualification {
    @MainActor static func main() async {
        do {
            try supportOSGuestGuard()
            try supportOSLocalDirectory(supportOSCache)
            // Only launchd and the recovery watchdog invoke the installed app.
            if CommandLine.arguments.dropFirst().first == "--resume-watchdog" {
                try supportOSResumeWatchdog(Array(CommandLine.arguments.dropFirst(2)))
                return
            }
            try supportOSRequire(CommandLine.arguments.count == 1, "Unexpected qualification helper argument")
            // Recover on the next LaunchAgent invocation if an OS UI service wedges.
            alarm(600)
            let lock = open(supportOSCache.appendingPathComponent("qualification.lock").path,
                            O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, S_IRUSR | S_IWUSR)
            try supportOSRequire(lock >= 0, "Cannot open guest helper lock")
            defer { close(lock) }
            guard flock(lock, LOCK_EX | LOCK_NB) == 0 else { return }
            let seal = try supportOSCodeDetails(Bundle.main.bundleURL, identifier: supportOSID)
            let helperHash = try supportOSCodeHash(seal)
            let boot = try supportOSRun("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"]).trimmingCharacters(in: .whitespacesAndNewlines)
            try supportOSRequire(UUID(uuidString: boot) != nil, "Could not identify the guest boot session")
            let incoming = try spoolDirectory("incoming")
            let running = try spoolDirectory("running")
            let completed = try spoolDirectory("completed")
            let access = AXIsProcessTrusted()
            let post = CGPreflightPostEventAccess()
            let screen = CGPreflightScreenCaptureAccess()
            guard let resources = Bundle.main.resourceURL else { throw SupportOSError("Missing sealed resources") }
            let revision = try String(contentsOf: resources.appendingPathComponent("source-revision.txt"),
                                      encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
            try supportOSRequire(revision.range(of: "^[a-f0-9]{40}$", options: .regularExpression) != nil,
                                 "Missing sealed helper source revision")
            let interrupted = try jobDirectories(running)
            let pending = try jobDirectories(incoming)
            try supportOSRequire(interrupted.count <= 1 && pending.count <= 1, "SupportOS accepts one active and one queued job")
            for orphan in interrupted {
                do {
                    try abandoned(orphan, completed: completed, helperHash: helperHash, boot: boot, revision: revision)
                } catch {
                    recordPublishError(error, claimed: orphan)
                }
            }
            try supportOSRequire(try jobDirectories(running).isEmpty, "Interrupted job is not cleaned up")
            try SupportOSInstall.reconcileRegistrations(afterBoot: boot)
            try supportOSJSON(["schemaVersion": schemaVersion, "helperCDHash": helperHash, "bootSession": boot,
                               "accessibility": access, "eventPosting": post, "screenRecording": screen,
                               "helperSourceRevision": revision,
                               "guestOS": ProcessInfo.processInfo.operatingSystemVersionString,
                               "guestShare": "VirtioFS", "pid": getpid(), "updatedAt": ISO8601DateFormatter().string(from: Date())],
                              to: supportOSSpool.appendingPathComponent("preflight.json"))
            guard let next = pending.first, try jobDirectories(running).isEmpty else { return }
            let claimed = running.appendingPathComponent(next.lastPathComponent)
            try fm.moveItem(at: next, to: claimed)
            await qualify(claimed, completed: completed, helperHash: helperHash, boot: boot, revision: revision,
                          access: access && post, screen: screen)
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }

    private static func spoolDirectory(_ name: String) throws -> URL {
        let directory = supportOSSpool.appendingPathComponent(name, isDirectory: true)
        try supportOSRequire(directory.path == directory.resolvingSymlinksInPath().path, "Unexpected spool directory path")
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        try supportOSRequire(directory.path == directory.resolvingSymlinksInPath().path &&
                             supportOSFileType(directory) == S_IFDIR, "Unexpected spool directory type")
        return directory
    }

    private static func jobDirectories(_ directory: URL) throws -> [URL] {
        try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
            .filter { canonicalID($0.lastPathComponent) && supportOSFileType($0) == S_IFDIR }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }

    private static func canonicalID(_ id: String) -> Bool {
        UUID(uuidString: id)?.uuidString.lowercased() == id
    }

    private static func guestRoot(_ id: String) -> URL {
        supportOSCache.appendingPathComponent("jobs", isDirectory: true).appendingPathComponent(id, isDirectory: true)
    }

    private static func baseReceipt(_ id: String, helperHash: String, boot: String, revision: String) -> [String: Any] {
        ["schemaVersion": schemaVersion, "jobId": id, "surface": "offline-supportos", "passed": false,
         "bootSession": boot, "helperCDHash": helperHash, "helperSourceRevision": revision,
         "guestOS": ProcessInfo.processInfo.operatingSystemVersionString, "cases": [String]()]
    }

    private static func abandoned(_ claimed: URL, completed: URL, helperHash: String, boot: String, revision: String) throws {
        let id = claimed.lastPathComponent
        let published = completed.appendingPathComponent(id)
        if let publishedType = supportOSFileType(published) {
            try supportOSRequire(publishedType == S_IFDIR, "Completed job path is not a directory")
            _ = try readPublishedReceipt(published, id: id)
            let cleanup = SupportOSInstall(root: guestRoot(id)).cleanup(boot: boot)
            try supportOSRequire(cleanup["passed"] as? Bool == true, "Published job still needs guest-local cleanup")
            try fm.removeItem(at: claimed)
            return
        }
        // A failed publication preserves the original decision's diagnostics and
        // evidence. A later agent invocation must not qualify that job again.
        if supportOSFileType(claimed.appendingPathComponent("publish-error.json")) != nil { return }
        var receipt = baseReceipt(id, helperHash: helperHash, boot: boot, revision: revision)
        if let job = try? Job(claimed.appendingPathComponent("request.json"), expectedID: id) {
            receipt["expectedPackageSha256"] = job.packageSha256
            receipt["mode"] = job.mode.rawValue
            receipt["source"] = job.source
            receipt["packageVersion"] = job.packageVersion
            receipt["captureMode"] = job.capture.rawValue
            receipt["fidelityVariant"] = job.fidelityVariant.rawValue
        }
        receipt["failureStage"] = "interrupted"
        receipt["failureReason"] = "The previous guest helper invocation ended before publishing a receipt"
        receipt["cleanup"] = SupportOSInstall(root: guestRoot(id)).cleanup(boot: boot)
        let evidence = supportOSCache.appendingPathComponent("evidence-" + id, isDirectory: true)
        try publish(receipt, evidence: supportOSFileType(evidence) == S_IFDIR ? evidence : nil,
                    claimed: claimed, completed: completed)
    }

    @MainActor private static func qualify(_ claimed: URL, completed: URL, helperHash: String, boot: String, revision: String,
                                           access: Bool, screen: Bool) async {
        let id = claimed.lastPathComponent
        let installed = SupportOSInstall(root: guestRoot(id))
        let evidence = supportOSCache.appendingPathComponent("evidence-" + id, isDirectory: true)
        var report = baseReceipt(id, helperHash: helperHash, boot: boot, revision: revision)
        var stage = "request"
        var cases: [[String: Any]] = []

        do {
            let job = try Job(claimed.appendingPathComponent("request.json"), expectedID: id)
            report["mode"] = job.mode.rawValue
            report["source"] = job.source
            report["packageVersion"] = job.packageVersion
            report["captureMode"] = job.capture.rawValue
            report["fidelityVariant"] = job.fidelityVariant.rawValue
            report["expectedPackageSha256"] = job.packageSha256
            try supportOSLocalDirectory(evidence)
            try supportOSLocalDirectory(installed.root)
            stage = "digest"
            let source = claimed.appendingPathComponent("package.dmg")
            let sha = try supportOSCopyInput(source, to: installed.package, limit: supportOSPackageLimit)
            report["packageSha256"] = sha
            try supportOSRequire(sha == job.packageSha256, "Staged DMG digest does not match the reviewed digest")
            cases.append(["name": "verified-local-package", "passed": true])
            stage = "offline-before"
            report["offlineBefore"] = try offlineEvidence(evidence.appendingPathComponent("offline-before.json"))
            stage = "gui-permission"
            try supportOSRequire(access && (job.capture == .utm || screen),
                                 "Installed helper lacks Accessibility, event posting or the chosen capture grant")
            _ = NSApplication.shared
            try supportOSRequire(NSRunningApplication.runningApplications(withBundleIdentifier: identifier).isEmpty,
                                 "Close other MarkWriter instances in the disposable guest before qualification")
            stage = "fixture"
            let fidelity = try loadFidelityFixture(from: claimed, into: installed.root, variant: job.fidelityVariant)
            stage = "install"
            let identity = try installed.install(into: evidence, expectedVersion: job.packageVersion,
                                                 expectedExecutable: job.appExecutableSha256)
            report["provider"] = identity
            cases.append(["name": "sealed-arm64-install", "passed": true])
            guard let appHash = identity["appCDHash"] as? String, let providerHash = identity["providerCDHash"] as? String,
                  let imageUUID = identity["providerImageUUID"] as? String, let fixtures = Bundle.main.resourceURL else {
                throw SupportOSError("Missing sealed qualification identity")
            }
            if job.mode == .timeoutAfterInstall {
                stage = "timeout-setup"
                let process = try installed.launch(profile: installed.root.appendingPathComponent("failure-profile"))
                try supportOSVerifyProcess(process, executable: installed.appExecutable, codeHash: appHash)
                cases.append(["name": "app-running-before-timeout", "passed": true, "pid": process.pid])
                do {
                    _ = try supportOSCommand("/bin/sleep", ["15"], seconds: 1)
                } catch let error as SupportOSError where error.errorDescription == "Timed out running /bin/sleep" {
                    try supportOSVerifyProcess(process, executable: installed.appExecutable, codeHash: appHash)
                    stage = "live-timeout"
                    throw error
                }
                throw SupportOSError("Timeout injection did not reach the guest command deadline")
            }
            stage = "initial-activation"
            let activationProfile = installed.root.appendingPathComponent("activation-profile", isDirectory: true)
            let activationFixture = installed.root.appendingPathComponent("application-activation.md")
            let activationMarkdown = "# Installed MarkWriter activation\n"
            try Data(activationMarkdown.utf8).write(to: activationFixture, options: .withoutOverwriting)
            let application = try installed.launch(profile: activationProfile)
            try supportOSVerifyProcess(application, executable: installed.appExecutable, codeHash: appHash)
            let accessibility = AXUIElementCreateApplication(application.pid)
            _ = AXUIElementSetMessagingTimeout(accessibility, 0.5)
            func attribute(_ key: String) -> CFTypeRef? {
                var value: CFTypeRef?
                guard AXUIElementCopyAttributeValue(accessibility, key as CFString, &value) == .success else { return nil }
                return value
            }
            let windowDeadline = ProcessInfo.processInfo.systemUptime + 20
            var ready = false
            repeat {
                let windows = attribute(kAXWindowsAttribute) as? [AXUIElement] ?? []
                ready = NSRunningApplication(processIdentifier: application.pid)?.isFinishedLaunching == true &&
                    (attribute(kAXMainWindowAttribute) != nil || !windows.isEmpty) &&
                    attribute(kAXMenuBarAttribute) != nil
                if !ready { try await Task.sleep(for: .milliseconds(100)) }
            } while !ready && ProcessInfo.processInfo.systemUptime < windowDeadline &&
                    SupportOSProcessIdentity(pid: application.pid) == application
            try supportOSRequire(ready, "The installed app did not expose its editor window and native menu")
            try supportOSVerifyProcess(application, executable: installed.appExecutable, codeHash: appHash)
            _ = try supportOSRun("/usr/bin/open", ["-a", installed.app.path, activationFixture.path], seconds: 15)
            let workspace = activationProfile.appendingPathComponent("workspace.json")
            let activationDeadline = ProcessInfo.processInfo.systemUptime + 20
            var opened = false
            repeat {
                if (try? supportOSRegularInput(workspace, limit: 256 * 1024)) != nil,
                   let bytes = try? Data(contentsOf: workspace),
                   let state = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                   let documents = state["documents"] as? [[String: Any]] {
                    opened = documents.contains {
                        $0["path"] as? String == activationFixture.path &&
                        $0["content"] as? String == activationMarkdown &&
                        $0["savedContent"] as? String == activationMarkdown && $0["isDirty"] as? Bool == false
                    }
                }
                if !opened { try await Task.sleep(for: .milliseconds(100)) }
            } while !opened && ProcessInfo.processInfo.systemUptime < activationDeadline &&
                    SupportOSProcessIdentity(pid: application.pid) == application
            try supportOSRequire(opened &&
                                 (try supportOSPids(executable: installed.appExecutable)) == [application.pid],
                                 "The verified installed app did not open the isolated Launch Services fixture")
            stage = "provider-discovery"
            let discoveredWithEditor = try await installed.waitForDiscoverableProvider(in: evidence, phase: "editor-open")
            if !discoveredWithEditor {
                try supportOSVerifyProcess(application, executable: installed.appExecutable, codeHash: appHash)
                try installed.registerApplication()
                let discovered = try await installed.waitForDiscoverableProvider(in: evidence, phase: "after-refresh")
                try supportOSRequire(discovered, "The exact installed provider is missing from ordinary Quick Look discovery")
            }
            stage = "initial-activation"
            try supportOSVerifyProcess(application, executable: installed.appExecutable, codeHash: appHash)
            guard let running = NSRunningApplication(processIdentifier: application.pid),
                  running.bundleIdentifier == identifier,
                  running.executableURL?.resolvingSymlinksInPath() == installed.appExecutable.resolvingSymlinksInPath(),
                  running.terminate() else {
                throw SupportOSError("Could not request normal Quit from the verified installed editor")
            }
            let quitDeadline = ProcessInfo.processInfo.systemUptime + 10
            while !running.isTerminated && ProcessInfo.processInfo.systemUptime < quitDeadline {
                try await Task.sleep(for: .milliseconds(100))
            }
            try supportOSRequire(running.isTerminated && (try supportOSPids(executable: installed.appExecutable)).isEmpty,
                                 "The installed editor did not quit normally before the cold Finder case")
            cases.append(["name": "installed-app-activated-and-closed", "passed": true,
                          "pid": application.pid, "quit": "normal"])
            stage = "provider-discovery"
            let discoverable = try await installed.waitForDiscoverableProvider(in: evidence, phase: "editor-closed")
            try supportOSRequire(discoverable, "The exact installed provider disappeared from ordinary Quick Look discovery")
            cases.append(["name": "installed-provider-discoverable", "passed": true,
                          "artifact": "quicklook-discovery-editor-closed.txt"])
            stage = "finder"
            try await runSupportOSFinder(installed: installed, fixtures: fixtures, evidence: evidence,
                                         appHash: appHash, providerHash: providerHash, imageUUID: imageUUID,
                                         capture: job.capture, claimed: claimed)
            cases.append(["name": "actual-finder", "passed": true, "artifact": "finder/result.json"])
            stage = "app-export"
            let appEvidence = evidence.appendingPathComponent("app-export", isDirectory: true)
            try fm.createDirectory(at: appEvidence, withIntermediateDirectories: false)
            try runMacOSAppAcceptance(app: installed.app, package: installed.package, results: appEvidence,
                                      fixtures: fixtures.appendingPathComponent("editor", isDirectory: true),
                                      workRoot: installed.root, fidelity: fidelity, pointerMenus: true)
            cases.append(["name": "ordinary-installed-app-and-native-export", "passed": true, "artifact": "app-export/result.json"])
            cases.append(["name": "source-fidelity-native-save", "passed": true,
                          "artifact": "app-export/source-fidelity.json"])
            stage = "offline-after"
            report["offlineAfter"] = try offlineEvidence(evidence.appendingPathComponent("offline-after.json"))
            report["passed"] = true
        } catch {
            report["failureStage"] = stage
            report["failureReason"] = String(error.localizedDescription.prefix(1500))
            cases.append(["name": stage, "passed": false, "failureReason": report["failureReason"] as Any])
        }

        let cleanup = installed.cleanup(boot: boot)
        report["cleanup"] = cleanup
        report["cases"] = cases
        if cleanup["passed"] as? Bool != true {
            if report["passed"] as? Bool == true {
                report["failureStage"] = "cleanup"
                report["failureReason"] = "Guest-local cleanup did not complete"
            }
            report["passed"] = false
        }
        do {
            try publish(report, evidence: supportOSFileType(evidence) == S_IFDIR ? evidence : nil,
                        claimed: claimed, completed: completed)
        } catch {
            recordPublishError(error, claimed: claimed)
        }
    }

    private static func loadFidelityFixture(from claimed: URL, into scratch: URL,
                                            variant: FidelityVariant) throws -> MacOSAppFidelityFixture {
        let knownHashes = [
            "installed.input.md": "20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e",
            "installed.expected.md": "fe57f096853824ce40ea42ac1883bfa2371e6b8ed26e3a175278d0a615db594e",
        ]
        func read(_ name: String) throws -> Data {
            let copy = scratch.appendingPathComponent(name)
            let hash = try supportOSCopyInput(claimed.appendingPathComponent(name), to: copy, limit: 4096)
            try supportOSRequire(hash == knownHashes[name], "Unexpected source fidelity fixture: " + name)
            let data = try Data(contentsOf: copy)
            if variant == .lf { return data }
            return Data(String(decoding: data, as: UTF8.self).replacingOccurrences(of: "\n", with: "\r\n").utf8)
        }
        return try MacOSAppFidelityFixture(original: read("installed.input.md"),
                                          expected: read("installed.expected.md"), variant: variant.rawValue)
    }

    private static func recordPublishError(_ error: Error, claimed: URL) {
        let message = String(error.localizedDescription.prefix(1500))
        let id = claimed.lastPathComponent
        let path = claimed.appendingPathComponent("publish-error.json")
        guard supportOSFileType(path) == nil else { return }
        try? supportOSJSON(["schemaVersion": schemaVersion, "jobId": id, "failureReason": message],
                           to: path)
        FileHandle.standardError.write(Data(("Could not publish job \(id): " + message + "\n").utf8))
    }

    private static func readPublishedReceipt(_ directory: URL, id: String) throws -> Data {
        let path = directory.appendingPathComponent("result.json")
        let fd = open(path.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        try supportOSRequire(fd >= 0, "Completed job is missing its readable receipt")
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        try supportOSRequire(fstat(fd, &info) == 0 && info.st_mode & S_IFMT == S_IFREG &&
                             info.st_size > 0 && info.st_size <= receiptLimit, "Completed job has an invalid receipt file")
        let bytes = try handle.read(upToCount: receiptLimit + 1) ?? Data()
        try supportOSRequire(!bytes.isEmpty && bytes.count <= receiptLimit, "Completed job has an invalid receipt length")
        let value = try JSONSerialization.jsonObject(with: bytes) as? [String: Any]
        try supportOSRequire(value?["schemaVersion"] as? Int == schemaVersion && value?["jobId"] as? String == id,
                             "Completed job receipt identity differs")
        return bytes
    }

    private static func publish(_ receipt: [String: Any], evidence: URL?, claimed: URL, completed: URL) throws {
        let id = claimed.lastPathComponent
        let published = completed.appendingPathComponent(id, isDirectory: true)
        try supportOSRequire(supportOSFileType(published) == nil, "Completed job path already exists")
        let temporary = completed.appendingPathComponent("." + id + "-" + UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: temporary) }
        try fm.createDirectory(at: temporary, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        var boundedReceipt = receipt
        var evidenceCopied = false
        if let evidence {
            do {
                let output = temporary.appendingPathComponent("evidence")
                try copyEvidence(evidence, to: output)
                boundedReceipt["evidence"] = "evidence"
                evidenceCopied = true
            } catch {
                try? fm.removeItem(at: temporary.appendingPathComponent("evidence"))
                boundedReceipt["evidenceError"] = String(error.localizedDescription.prefix(1500))
                boundedReceipt["passed"] = false
            }
        }
        boundedReceipt["shareReceipt"] = "Written atomically to the fixed VirtioFS spool"
        let bytes = try JSONSerialization.data(withJSONObject: boundedReceipt, options: [.prettyPrinted, .sortedKeys])
        try supportOSRequire(bytes.count <= receiptLimit, "Guest receipt exceeds its size limit")
        let file = temporary.appendingPathComponent("result.json")
        let fd = open(file.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, S_IRUSR | S_IWUSR)
        try supportOSRequire(fd >= 0, "Cannot create the private staged receipt")
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        try handle.write(contentsOf: bytes)
        try handle.synchronize()
        try handle.close()
        // A raw rename between sibling directories cannot fall back to copy and delete.
        guard Darwin.rename(temporary.path, published.path) == 0 else {
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        let actual = try readPublishedReceipt(published, id: id)
        try supportOSRequire(actual == bytes, "Published receipt bytes differ from the staged decision")
        // Keep a failed cleanup claim recoverable even after publishing its
        // original receipt. A later invocation retries only the owned cleanup.
        let cleanup = receipt["cleanup"] as? [String: Any]
        if cleanup?["passed"] as? Bool == true { try fm.removeItem(at: claimed) }
        if evidenceCopied, let evidence { try? fm.removeItem(at: evidence) }
    }

    private static func copyEvidence(_ source: URL, to target: URL) throws {
        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]
        guard let entries = fm.enumerator(at: source, includingPropertiesForKeys: Array(keys), options: [.skipsHiddenFiles]) else {
            throw SupportOSError("Could not enumerate guest-local evidence")
        }
        try fm.createDirectory(at: target, withIntermediateDirectories: false)
        var count = 0
        var total = 0
        for case let entry as URL in entries {
            let relativePath = String(entry.path.dropFirst(source.path.count + 1))
            let values = try entry.resourceValues(forKeys: keys)
            count += 1
            total += values.isRegularFile == true ? values.fileSize ?? 0 : 0
            try supportOSRequire(count <= 200 && total <= 48 * 1024 * 1024 && relativePath.utf8.count <= 200 &&
                                 values.isSymbolicLink != true && (values.isDirectory == true || values.isRegularFile == true),
                                 "Evidence exceeds supported paths, types or size")
            let destination = target.appendingPathComponent(relativePath)
            if values.isDirectory == true {
                try fm.createDirectory(at: destination, withIntermediateDirectories: false)
            } else {
                try fm.copyItem(at: entry, to: destination)
            }
        }
    }
}
