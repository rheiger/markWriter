import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Darwin
import Foundation
import ScreenCaptureKit

private let finderFM = FileManager.default
private let providerPattern = try! NSRegularExpression(
    pattern: #"^request=([a-fA-F0-9-]{36}) (start|timeout|completed|fallback)(?: elapsed_ms=(\d+))?$"#)

private struct FinderRequest {
    let id: String
    let state: String
    let pid: pid_t
    let timestamp: String
    let elapsedMs: Int?

    init?(_ line: Data, executable: URL, imageUUID: String) throws {
        guard line.first == 0x7b else { return nil }
        let record = try JSONSerialization.jsonObject(with: line) as? [String: Any]
        guard let message = record?["eventMessage"] as? String else { return nil }
        guard let match = providerPattern.firstMatch(in: message, range: NSRange(message.startIndex..., in: message)),
              let idRange = Range(match.range(at: 1), in: message),
              let stateRange = Range(match.range(at: 2), in: message) else { return nil }
        guard let id = UUID(uuidString: String(message[idRange])), let pid = record?["processID"] as? pid_t,
              pid > 1, let timestamp = record?["timestamp"] as? String,
              let path = record?["processImagePath"] as? String,
              URL(fileURLWithPath: path).resolvingSymlinksInPath().path == executable.path,
              (record?["processImageUUID"] as? String)?.lowercased() == imageUUID else {
            throw SupportOSError("Unexpected provider identity in the controlled Finder interval")
        }
        self.id = id.uuidString.lowercased()
        self.state = String(message[stateRange])
        self.pid = pid
        self.timestamp = timestamp
        self.elapsedMs = Range(match.range(at: 3), in: message).flatMap { Int(message[$0]) }
        try supportOSRequire((["completed", "fallback"].contains(state)) == (elapsedMs != nil), "Invalid renderer event")
    }
}

private final class FinderRequestLog {
    private let process = Process()
    private let writer: FileHandle
    private let errorWriter: FileHandle
    private let reader: FileHandle
    private var pending = Data()
    private var count = 0

    init(_ directory: URL) throws {
        let target = directory.appendingPathComponent("renderer.ndjson")
        let errors = directory.appendingPathComponent("renderer-stderr.txt")
        try Data().write(to: target)
        try Data().write(to: errors)
        writer = try FileHandle(forWritingTo: target)
        errorWriter = try FileHandle(forWritingTo: errors)
        reader = try FileHandle(forReadingFrom: target)
        process.executableURL = URL(fileURLWithPath: "/usr/bin/log")
        process.arguments = ["stream", "--level", "info", "--style", "ndjson", "--predicate",
                             #"subsystem == "com.markwriter.app.quicklook" AND category == "renderer""#]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = writer
        process.standardError = errorWriter
        try process.run()
    }

    deinit {
        if process.isRunning {
            process.terminate()
            for _ in 0..<25 where process.isRunning { Thread.sleep(forTimeInterval: 0.02) }
            if process.isRunning { _ = kill(process.processIdentifier, SIGKILL) }
        }
        try? writer.close()
        try? errorWriter.close()
        try? reader.close()
    }

    func events(executable: URL, imageUUID: String) throws -> [FinderRequest] {
        try supportOSRequire(process.isRunning, "Finder renderer log stream ended early")
        if let bytes = try reader.read(upToCount: 64 * 1024), !bytes.isEmpty {
            count += bytes.count
            try supportOSRequire(count <= 512 * 1024, "Finder log exceeds the supported size")
            pending.append(bytes)
        }
        var result: [FinderRequest] = []
        while let end = pending.firstIndex(of: 0x0a) {
            if let event = try FinderRequest(pending.prefix(upTo: end), executable: executable, imageUUID: imageUUID) {
                result.append(event)
            }
            pending.removeSubrange(...end)
        }
        return result
    }
}

private struct FinderFixture {
    let name: String
    let markdown: String
    let images: [String]
    let fallbackCount: Int
    var mode = "completed"
    var warm = false

    func fences() -> [String] {
        markdown.components(separatedBy: "```").enumerated().compactMap { index, part in
            guard index % 2 == 1, let end = part.firstIndex(of: "\n") else { return nil }
            return String(part[part.index(after: end)...])
        }
    }
}

private func finderAttribute(_ node: AXUIElement, _ key: String) -> CFTypeRef? {
    var output: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, key as CFString, &output) == .success else { return nil }
    return output
}

private func finderTree(_ node: AXUIElement) -> [String: Any] {
    var count = 0
    func visit(_ element: AXUIElement, depth: Int) -> [String: Any] {
        count += 1
        var output: [String: Any] = [:]
        for attribute in [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
            if let value = finderAttribute(element, attribute) as? String { output[attribute] = String(value.prefix(180_000)) }
        }
        if depth < 24, count < 2500, let children = finderAttribute(element, kAXChildrenAttribute) as? [AXUIElement] {
            var visited: [[String: Any]] = []
            for child in children where count < 2500 { visited.append(visit(child, depth: depth + 1)) }
            if !visited.isEmpty { output["children"] = visited }
        }
        return output
    }
    return visit(node, depth: 0)
}

private func finderNodes(_ root: [String: Any], visibleOnly: Bool = false) -> [[String: Any]] {
    if visibleOnly, root[kAXSubroleAttribute] as? String == "AXDetails" { return [] }
    return [root] + (root["children"] as? [[String: Any]] ?? []).flatMap { finderNodes($0, visibleOnly: visibleOnly) }
}

private func verifyFinderTree(_ root: [String: Any], filename: String, fixture: FinderFixture) throws -> [String] {
    try supportOSRequire(root[kAXRoleAttribute] as? String == kAXWindowRole, "Expected the Finder Quick Look window")
    let rootChildren = root["children"] as? [[String: Any]] ?? []
    let captions = rootChildren.filter {
        $0[kAXRoleAttribute] as? String == kAXStaticTextRole &&
        ($0[kAXValueAttribute] as? String ?? $0[kAXTitleAttribute] as? String) == filename
    }
    try supportOSRequire(captions.count == 1, "Finder Quick Look does not uniquely identify the selected fresh fixture")
    let webAreas = finderNodes(root).filter { $0[kAXRoleAttribute] as? String == "AXWebArea" }
    try supportOSRequire(webAreas.count == 1, "Expected one Finder Quick Look web area")
    let nodes = finderNodes(webAreas[0], visibleOnly: true)
    let images = nodes.compactMap {
        $0[kAXRoleAttribute] as? String == kAXImageRole ? $0[kAXDescriptionAttribute] as? String : nil
    }
    try supportOSRequire(images == fixture.images, "Finder diagram images differ from the expected order: \(images)")
    let blocks = nodes.filter { $0[kAXSubroleAttribute] as? String == "AXPreformattedStyleGroup" }
    let code = blocks.map { block in
        finderNodes(block).filter { $0[kAXRoleAttribute] as? String == kAXStaticTextRole }
            .compactMap { $0[kAXValueAttribute] as? String ?? $0[kAXTitleAttribute] as? String }.joined()
    }
    // WebKit accessibility can omit the final newline of a preformatted block.
    func normalized(_ source: String) -> String {
        source.hasSuffix("\n") ? String(source.dropLast()) : source
    }
    let expected = Array(fixture.fences().suffix(fixture.fallbackCount))
    try supportOSRequire(code.map(normalized) == expected.map(normalized), "Finder complete visible fallback differs from source")
    return code.map { supportOSHex(SHA256.hash(data: Data($0.utf8))) }
}

private func quickLookWindow(_ application: AXUIElement) throws -> AXUIElement? {
    let windows = finderAttribute(application, kAXWindowsAttribute) as? [AXUIElement] ?? []
    let previews = windows.filter { finderAttribute($0, kAXTitleAttribute) as? String == "Quick Look" }
    try supportOSRequire(previews.count < 2, "Finder has more than one Quick Look window")
    return previews.first
}

@MainActor
private func finderKey(_ key: CGKeyCode, finder: NSRunningApplication) throws {
    try supportOSRequire(NSWorkspace.shared.frontmostApplication?.processIdentifier == finder.processIdentifier,
                         "Finder is not in the foreground")
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: false) else {
        throw SupportOSError("Could not create Finder keyboard event")
    }
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

@MainActor
private func closeFinderPreview(_ application: AXUIElement, finder: NSRunningApplication) throws {
    guard try quickLookWindow(application) != nil else { return }
    try finderKey(53, finder: finder)
    let deadline = ProcessInfo.processInfo.systemUptime + 3
    while try quickLookWindow(application) != nil, ProcessInfo.processInfo.systemUptime < deadline {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
    let closed = try quickLookWindow(application) == nil
    try supportOSRequire(closed, "Finder Quick Look did not close")
}

private func closeFinderFolder(_ application: AXUIElement, title: String) {
    let windows = finderAttribute(application, kAXWindowsAttribute) as? [AXUIElement] ?? []
    for window in windows where finderAttribute(window, kAXTitleAttribute) as? String == title {
        if let button = finderAttribute(window, kAXCloseButtonAttribute), CFGetTypeID(button) == AXUIElementGetTypeID() {
            AXUIElementPerformAction(unsafeDowncast(button, to: AXUIElement.self), kAXPressAction as CFString)
        }
    }
}

@MainActor
private func finderScreenshot(window: AXUIElement, pid: pid_t, filename: String, to path: URL) async throws {
    guard let position = finderAttribute(window, kAXPositionAttribute),
          let size = finderAttribute(window, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else {
        throw SupportOSError("Finder preview accessibility bounds are missing")
    }
    var origin = CGPoint.zero
    var dimensions = CGSize.zero
    try supportOSRequire(AXValueGetValue(unsafeDowncast(position, to: AXValue.self), .cgPoint, &origin) &&
                         AXValueGetValue(unsafeDowncast(size, to: AXValue.self), .cgSize, &dimensions),
                         "Invalid Finder preview accessibility bounds")
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    let matches = content.windows.filter { candidate in
        let bounds = candidate.frame
        let title = candidate.title ?? ""
        return candidate.owningApplication?.processID == pid &&
            (title.isEmpty || title == "Quick Look" || title == filename) &&
            abs(bounds.origin.x - origin.x) < 20 && abs(bounds.origin.y - origin.y) < 20 &&
            abs(bounds.width - dimensions.width) < 20 && abs(bounds.height - dimensions.height) < 20
    }
    try supportOSRequire(matches.count == 1, "Could not isolate the actual Finder preview window for screenshot")
    let preview = matches[0]
    let configuration = SCStreamConfiguration()
    let scale = min(1.0, 1600 / max(preview.frame.width, preview.frame.height))
    configuration.width = max(1, Int(preview.frame.width * scale))
    configuration.height = max(1, Int(preview.frame.height * scale))
    configuration.showsCursor = false
    let image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: preview),
                                                            configuration: configuration)
    guard let bytes = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
        throw SupportOSError("Could not encode Finder screenshot")
    }
    try supportOSRequire(bytes.count <= 4 * 1024 * 1024, "Finder screenshot exceeds the supported size")
    try bytes.write(to: path, options: .atomic)
}

private struct FinderWatchdog {
    let pid: pid_t
    let directory: URL
    let armedAt: TimeInterval
    let identity: SupportOSProcessIdentity

    init(target: SupportOSProcessIdentity, installed: SupportOSInstall, providerHash: String,
         directory: URL) throws {
        try supportOSVerifyProcess(target, executable: installed.extensionExecutable, codeHash: providerHash)
        try supportOSLocalDirectory(directory)
        guard let helper = Bundle.main.executableURL else { throw SupportOSError("Missing watchdog executable") }
        let watchdog = try supportOSStartIndependentWatchdog(helper, arguments: [
            "--resume-watchdog", installed.root.lastPathComponent, String(target.pid), target.started,
            providerHash, directory.lastPathComponent,
        ])
        let ready = directory.appendingPathComponent("armed")
        let deadline = ProcessInfo.processInfo.systemUptime + 2
        while ProcessInfo.processInfo.systemUptime < deadline && supportOSFileType(ready) == nil {
            Thread.sleep(forTimeInterval: 0.015)
        }
        try supportOSRequire(supportOSFileType(ready) == S_IFREG && SupportOSProcessIdentity(pid: target.pid) == target,
                             "Independent resume watchdog did not arm for the verified provider")
        try supportOSRequire(kill(target.pid, SIGSTOP) == 0, "Could not suspend the verified packaged provider")
        self.armedAt = ProcessInfo.processInfo.systemUptime
        self.pid = watchdog
        self.directory = directory
        self.identity = target
    }

    func resumeEvidence() throws -> [String: Any] {
        let resumed = directory.appendingPathComponent("resumed")
        try supportOSRegularInput(resumed, limit: 1024)
        let value = try String(contentsOf: resumed, encoding: .utf8)
        guard let uptime = Double(value), uptime - armedAt >= 8.0, uptime - armedAt < 15.0 else {
            throw SupportOSError("Watchdog did not record a bounded suspension over the renderer deadline")
        }
        _ = waitpid(pid, nil, WNOHANG)
        return ["pid": identity.pid, "processStart": identity.started, "independentWatchdogPid": pid,
                "suspensionMs": Int((uptime - armedAt) * 1000)]
    }
}

func supportOSResumeWatchdog(_ arguments: [String]) throws {
    guard getsid(0) == getpid(), arguments.count == 5,
          let id = UUID(uuidString: arguments[0]), id.uuidString.lowercased() == arguments[0],
          let pid = pid_t(arguments[1]), let target = SupportOSProcessIdentity(pid: pid), target.started == arguments[2],
          arguments[3].range(of: "^[a-f0-9]{40}$", options: .regularExpression) != nil,
          arguments[4] == "resume-watchdog" else {
        throw SupportOSError("Invalid resume-watchdog invocation")
    }
    let root = supportOSCache.appendingPathComponent("jobs/" + arguments[0], isDirectory: true)
    let installed = SupportOSInstall(root: root)
    let directory = root.appendingPathComponent(arguments[4], isDirectory: true)
    try supportOSRequire(supportOSFileType(directory) == S_IFDIR &&
                         directory.path == directory.resolvingSymlinksInPath().path, "Invalid watchdog result directory")
    try supportOSVerifyProcess(target, executable: installed.extensionExecutable, codeHash: arguments[3])
    try Data("armed".utf8).write(to: directory.appendingPathComponent("armed"), options: .withoutOverwriting)
    Thread.sleep(forTimeInterval: 8.75)
    try supportOSRequire(SupportOSProcessIdentity(pid: pid) == target, "Verified provider exited before the watchdog could resume")
    try supportOSRequire(kill(pid, SIGCONT) == 0, "Watchdog could not resume the verified provider")
    let uptime = String(ProcessInfo.processInfo.systemUptime)
    try Data(uptime.utf8).write(to: directory.appendingPathComponent("resumed"), options: .withoutOverwriting)
}

@MainActor
func runSupportOSFinder(installed: SupportOSInstall, fixtures: URL, evidence: URL,
                        appHash: String, providerHash: String, imageUUID: String) async throws {
    let results = evidence.appendingPathComponent("finder", isDirectory: true)
    let work = installed.root.appendingPathComponent("Finder fixtures " + installed.root.lastPathComponent, isDirectory: true)
    try supportOSLocalDirectory(results)
    try supportOSLocalDirectory(work)
    func read(_ name: String) throws -> String {
        let source = fixtures.appendingPathComponent("finder/" + name + ".md")
        try supportOSRegularInput(source, limit: 64 * 1024)
        return try String(contentsOf: source, encoding: .utf8)
    }
    let component = try read("components")
    let reverse = try read("reverse")
    let fallback = try read("fallback")
    let mixed = try read("mixed")
    let lines = String(repeating: String(repeating: " ", count: 140) + "\n", count: 41)
    let padded = component.replacingOccurrences(of: "@enduml", with: lines + "@enduml")
    let aggregate = Array(repeating: padded, count: 3).joined(separator: "\n")
    let diagram = "PlantUML diagram"
    let cases = [
        FinderFixture(name: "closed-cold", markdown: component, images: [diagram], fallbackCount: 0),
        FinderFixture(name: "closed-warm-reverse", markdown: reverse, images: [diagram], fallbackCount: 0, warm: true),
        FinderFixture(name: "rejected-source", markdown: fallback, images: [], fallbackCount: 3),
        FinderFixture(name: "mixed-and-four-slots", markdown: mixed,
                      images: [diagram, "Mermaid diagram", "DOT diagram", "DBML diagram"], fallbackCount: 1),
        FinderFixture(name: "aggregate-limit", markdown: aggregate, images: [diagram, diagram], fallbackCount: 1),
        FinderFixture(name: "app-open", markdown: component, images: [diagram], fallbackCount: 0),
        FinderFixture(name: "controlled-timeout", markdown: component, images: [], fallbackCount: 1, mode: "fallback"),
        FinderFixture(name: "next-request", markdown: reverse, images: [diagram], fallbackCount: 0, warm: true),
    ]
    let aggregateBytes = cases[4].fences().map { $0.utf8.count }
    try supportOSRequire(aggregateBytes.count == 3 && aggregateBytes.allSatisfy { $0 < 8192 } &&
                         aggregateBytes.reduce(0, +) > 16384, "Aggregate fixture does not cross the shared budget")
    guard let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first else {
        throw SupportOSError("The guest console has no Finder process")
    }
    let application = AXUIElementCreateApplication(finder.processIdentifier)
    AXUIElementSetMessagingTimeout(application, 0.25)
    var reports: [[String: Any]] = []
    var app: SupportOSProcessIdentity?
    var previousPID: pid_t?
    defer {
        closeFinderFolder(application, title: work.lastPathComponent)
        if let app { try? supportOSStop(app) }
    }
    let dmghash = try supportOSSHA256(installed.package)
    var summary: [String: Any] = ["schemaVersion": 1, "surface": "actual-finder", "packageSha256": dmghash,
                                  "passed": false, "aggregateFenceBytes": aggregateBytes]
    do {
        let initial = try quickLookWindow(application)
        try supportOSRequire(initial == nil, "Close the guest's unrelated Quick Look window before qualification")
        for fixture in cases {
            if fixture.name == "app-open" {
                let opener = work.appendingPathComponent("open-in-editor.md")
                try "# Finder while the installed editor is running\n".write(to: opener, atomically: true, encoding: .utf8)
                let launched = try installed.launch(profile: installed.root.appendingPathComponent("finder-profile"), document: opener)
                try supportOSVerifyProcess(launched, executable: installed.appExecutable, codeHash: appHash)
                app = launched
            }
            if let app {
                try supportOSRequire(SupportOSProcessIdentity(pid: app.pid) == app, "Installed app exited before Finder case")
            } else {
                let pids = try supportOSPids(executable: installed.appExecutable)
                try supportOSRequire(pids.isEmpty, "Installed app was running during a closed-app Finder case")
            }
            let filename = fixture.name + "-" + installed.root.lastPathComponent + ".md"
            let file = work.appendingPathComponent(filename)
            try Data(fixture.markdown.utf8).write(to: file, options: .withoutOverwriting)
            let caseEvidence = results.appendingPathComponent(fixture.name, isDirectory: true)
            try supportOSLocalDirectory(caseEvidence)
            do {
                let report = try await runFinderCase(fixture, file: file, application: application, finder: finder,
                    installed: installed, directory: caseEvidence, providerHash: providerHash, imageUUID: imageUUID,
                    app: app, previousPID: previousPID)
                previousPID = report["pid"] as? pid_t
                try supportOSJSON(report, to: caseEvidence.appendingPathComponent("result.json"))
                reports.append(report)
            } catch {
                let reason = String(error.localizedDescription.prefix(1500))
                let report: [String: Any] = ["name": fixture.name, "passed": false, "failureReason": reason,
                                             "artifact": fixture.name + "/result.json"]
                try? supportOSJSON(report, to: caseEvidence.appendingPathComponent("result.json"))
                reports.append(report)
                throw error
            }
        }
        summary["passed"] = true
        summary["cases"] = reports
        try supportOSJSON(summary, to: results.appendingPathComponent("result.json"))
    } catch {
        summary["cases"] = reports
        summary["failureReason"] = String(error.localizedDescription.prefix(1500))
        try? supportOSJSON(summary, to: results.appendingPathComponent("result.json"))
        throw error
    }
}

@MainActor
private func runFinderCase(_ fixture: FinderFixture, file: URL, application: AXUIElement,
                           finder: NSRunningApplication, installed: SupportOSInstall, directory: URL,
                           providerHash: String, imageUUID: String, app: SupportOSProcessIdentity?,
                           previousPID: pid_t?) async throws -> [String: Any] {
    let original = try supportOSSHA256(file)
    let before = try supportOSPids(executable: installed.extensionExecutable)
    if fixture.name == "closed-cold" {
        try supportOSRequire(before.isEmpty, "Exact provider was already running before the cold Finder case")
    }
    if fixture.warm {
        try supportOSRequire(previousPID.map(before.contains) == true, "The previous verified provider is not warm")
    }
    let stream = try FinderRequestLog(directory)
    try await Task.sleep(for: .milliseconds(600))
    let selectionTime = Date()
    let requestStarted = ProcessInfo.processInfo.systemUptime
    NSWorkspace.shared.activateFileViewerSelecting([file])
    let activationDeadline = requestStarted + 5
    while NSWorkspace.shared.frontmostApplication?.processIdentifier != finder.processIdentifier &&
            ProcessInfo.processInfo.systemUptime < activationDeadline {
        try await Task.sleep(for: .milliseconds(40))
    }
    // Finder can be frontmost before Launch Services delivers the selection.
    try await Task.sleep(for: .milliseconds(350))
    try finderKey(49, finder: finder)
    defer { try? closeFinderPreview(application, finder: finder) }
    let timeout = fixture.mode == "fallback"
    let expected = timeout ? ["start", "timeout", "fallback"] : ["start", "completed"]
    let deadline = requestStarted + 27
    var events: [FinderRequest] = []
    var dynamicIdentity: SupportOSProcessIdentity?
    var watchdog: FinderWatchdog?
    var tree: [String: Any]?
    var matchedWindow: AXUIElement?
    var fallbackHashes: [String] = []
    var visibleMilliseconds: Int?
    var lastProblem = "No actual Finder preview"
    while ProcessInfo.processInfo.systemUptime < deadline {
        let next = try stream.events(executable: installed.extensionExecutable, imageUUID: imageUUID)
        for event in next {
            if events.isEmpty {
                try supportOSRequire(event.state == "start", "Missing first native renderer request event")
                guard let identity = SupportOSProcessIdentity(pid: event.pid) else {
                    throw SupportOSError("Exact provider was not live during the controlled interval")
                }
                try supportOSVerifyProcess(identity, executable: installed.extensionExecutable, codeHash: providerHash)
                dynamicIdentity = identity
                if timeout {
                    watchdog = try FinderWatchdog(target: identity, installed: installed, providerHash: providerHash,
                        directory: installed.root.appendingPathComponent("resume-watchdog", isDirectory: true))
                }
            }
            try supportOSRequire(events.count < expected.count && event.state == expected[events.count] &&
                                 (events.first.map { $0.id == event.id && $0.pid == event.pid } ?? true),
                                 "Finder interval did not contain exactly one ordered renderer request")
            events.append(event)
        }
        if (!timeout || events.count == expected.count), let preview = try quickLookWindow(application) {
            let snapshot = finderTree(preview)
            tree = snapshot
            do {
                fallbackHashes = try verifyFinderTree(snapshot, filename: file.lastPathComponent, fixture: fixture)
                matchedWindow = preview
                if visibleMilliseconds == nil {
                    visibleMilliseconds = Int((ProcessInfo.processInfo.systemUptime - requestStarted) * 1000)
                }
            } catch {
                lastProblem = error.localizedDescription
            }
        }
        if matchedWindow != nil && events.count == expected.count { break }
        try await Task.sleep(for: .milliseconds(60))
    }
    if let tree {
        try supportOSJSON(tree, to: directory.appendingPathComponent("accessibility.json"))
    }
    guard let preview = matchedWindow, let identity = dynamicIdentity, let started = events.first,
          let ended = events.last, events.count == expected.count, let visibleMilliseconds else {
        if let window = try quickLookWindow(application) {
            try? await finderScreenshot(window: window, pid: finder.processIdentifier,
                                        filename: file.lastPathComponent, to: directory.appendingPathComponent("preview.png"))
        }
        throw SupportOSError("Finder case did not reach the expected accessibility and renderer state: " + lastProblem)
    }
    if fixture.warm {
        try supportOSRequire(identity.pid == previousPID, "Finder chose a different process for the warm request")
    }
    try supportOSRequire(zip(events, events.dropFirst()).allSatisfy { $0.timestamp <= $1.timestamp },
                         "Finder renderer events have out-of-order timestamps")
    if let app {
        try supportOSRequire(SupportOSProcessIdentity(pid: app.pid) == app, "Installed app exited during the Finder case")
    }
    let resume = try watchdog?.resumeEvidence()
    if timeout {
        try supportOSRequire(resume != nil && (ended.elapsedMs ?? 0) >= 8000, "Missing native timeout and watchdog resume evidence")
    }
    try await finderScreenshot(window: preview, pid: finder.processIdentifier,
        filename: file.lastPathComponent, to: directory.appendingPathComponent("preview.png"))
    try await Task.sleep(for: .milliseconds(250))
    let late = try stream.events(executable: installed.extensionExecutable, imageUUID: imageUUID)
    try supportOSRequire(late.isEmpty, "More than one renderer request occurred in the Finder interval")
    let dateFormat = DateFormatter()
    dateFormat.locale = Locale(identifier: "en_US_POSIX")
    dateFormat.dateFormat = "yyyy-MM-dd HH:mm:ss.SSSSSSZ"
    guard let logStart = dateFormat.date(from: started.timestamp), let logEnd = dateFormat.date(from: ended.timestamp) else {
        throw SupportOSError("Native renderer timestamps were not parseable")
    }
    try supportOSRequire(logStart >= selectionTime.addingTimeInterval(-0.01) && logEnd <= Date() && logEnd >= logStart,
                         "Native renderer request was outside the controlled Finder interval")
    let after = try supportOSSHA256(file)
    try supportOSRequire(original == after, "Finder fixture changed during the preview")
    var report: [String: Any] = [
        "name": fixture.name, "passed": true, "fixture": file.lastPathComponent, "fixtureSha256": original,
        "appState": app == nil ? "closed" : "open", "providerBeforeSelection": before, "pid": identity.pid,
        "providerProcessStart": identity.started, "providerPath": identity.path, "providerCDHash": providerHash,
        "providerImageUUID": imageUUID, "requestId": started.id, "states": expected,
        "rendererStarted": started.timestamp, "rendererEnded": ended.timestamp, "rendererElapsedMs": ended.elapsedMs ?? 0,
        "finderAccessibilityLatencyMs": visibleMilliseconds,
        "finderTimingScope": "Fixture reveal to observed expected Quick Look accessibility content; screenshot time is separate",
        "accessibilityImages": fixture.images, "completeFallbackCount": fixture.fallbackCount,
        "visibleFallbackSha256": fallbackHashes,
        "artifacts": [fixture.name + "/accessibility.json", fixture.name + "/preview.png", fixture.name + "/renderer.ndjson"],
    ]
    if let resume { report["watchdog"] = resume }
    return report
}
