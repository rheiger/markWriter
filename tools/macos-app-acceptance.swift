// Drives the ordinary desktop app from outside its process. The only input
// channels are Launch Services, accessibility actions and scoped input events.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import CoreGraphics
import CryptoKit
import Foundation

enum MacOSAppAX {
    static func value<T>(_ element: AXUIElement, _ attribute: String) -> T? {
        var result: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &result) == .success else { return nil }
        return result as? T
    }

    static func string(_ element: AXUIElement, _ attribute: String) -> String? {
        value(element, attribute)
    }

    static func role(_ element: AXUIElement) -> String { string(element, kAXRoleAttribute) ?? "" }
    static func title(_ element: AXUIElement) -> String { string(element, kAXTitleAttribute) ?? "" }
    static func children(_ element: AXUIElement) -> [AXUIElement] { value(element, kAXChildrenAttribute) ?? [] }

    static func text(_ element: AXUIElement) -> [String] {
        [kAXValueAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute]
            .compactMap { string(element, $0) }.filter { !$0.isEmpty }
    }

    static func elements(_ root: AXUIElement, maximum: Int = 1_200) -> [AXUIElement] {
        var pending: [(AXUIElement, Int)] = [(root, 0)]
        var result: [AXUIElement] = []
        while let (element, depth) = pending.popLast(), result.count < maximum {
            result.append(element)
            if depth < 30 { pending.append(contentsOf: children(element).reversed().map { ($0, depth + 1) }) }
        }
        return result
    }

    static func same(_ a: AXUIElement, _ b: AXUIElement) -> Bool { CFEqual(a, b) }

    fileprivate static func menuHit(_ point: CGPoint, belongsTo expected: AXUIElement, in system: AXUIElement) -> MacOSAppMenuHit {
        var hit: AXUIElement?
        let status = AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit)
        var candidate = status == .success ? hit : nil
        for _ in 0..<8 {
            guard let element = candidate else { break }
            if same(element, expected) {
                return MacOSAppMenuHit(x: point.x, y: point.y, status: status.rawValue,
                                       pid: nil, role: nil, matched: true)
            }
            candidate = value(element, kAXParentAttribute)
        }
        var pid: pid_t = 0
        let hasPID = hit.map { AXUIElementGetPid($0, &pid) == .success } ?? false
        return MacOSAppMenuHit(x: point.x, y: point.y, status: status.rawValue,
                               pid: hasPID ? pid : nil, role: hit.map(role), matched: false)
    }

    static func frame(_ element: AXUIElement) -> CGRect? {
        guard let position: AXValue = value(element, kAXPositionAttribute),
              let size: AXValue = value(element, kAXSizeAttribute) else { return nil }
        var origin = CGPoint.zero
        var extent = CGSize.zero
        guard AXValueGetValue(position, .cgPoint, &origin) && AXValueGetValue(size, .cgSize, &extent),
              extent.width > 0, extent.height > 0 else { return nil }
        return CGRect(origin: origin, size: extent)
    }
}

private struct MacOSAppAXRecord: Encodable {
    let role: String
    let name: [String]
    let children: [Self]

    init(_ element: AXUIElement, depth: Int, budget: inout Int) {
        budget -= 1
        role = MacOSAppAX.role(element)
        name = MacOSAppAX.text(element).map { String($0.prefix(1_000)) }
        var descendants: [Self] = []
        if depth < 30 {
            for child in MacOSAppAX.children(element) where budget > 0 {
                descendants.append(Self(child, depth: depth + 1, budget: &budget))
            }
        }
        children = descendants
    }
}

struct MacOSAppFidelityFixture {
    let original: Data
    let expected: Data
    let variant: String

    init(original: Data, expected: Data, variant: String) throws {
        try macOSAppRequire(original.starts(with: Data("Intro paragraph.".utf8)) &&
                            Data("Edited ".utf8) + original == expected,
                            "Fidelity fixtures must differ by exactly the leading WYSIWYG edit")
        self.original = original
        self.expected = expected
        self.variant = variant
    }
}

private struct MacOSAppFidelityEvidence: Encodable {
    let variant: String
    let originalSha256: String
    let expectedSha256: String
    let savedSha256: String
    let exactMatch: Bool
}

#if HOSTED_SAMPLES_ACCEPTANCE
private struct MacOSSampleHelpReceipt: Encodable {
    let passed: Bool
    let version: String
    let source: String
    let fixtureSha256: String
    let archiveSha256: String
}

private struct MacOSSampleSaveObservation: Encodable {
    let diskSha256: String?
    let ownedEditorFocused: Bool
    let tabDirty: Bool?
    let editedIntroduction: Bool
}

private struct MacOSSampleSaveFailure: Encodable {
    let originalSha256: String
    let expectedSha256: String
    let before: MacOSSampleSaveObservation
    let after: MacOSSampleSaveObservation
    let saveClickPosted: Bool
    let reason: String
}
#endif

private struct MacOSAppCase: Encodable {
    let name: String
    let passed: Bool
    let assertions: [String]
    let artifacts: [String]
    let durationMs: Int
    let failureReason: String?
}

private struct MacOSAppReceipt: Encodable {
    let schemaVersion = 1
    let surface = "installed-macos-app-and-export"
    let macOS = ProcessInfo.processInfo.operatingSystemVersionString
    let executablePath: String
    var packageSha256: String?
    var executableSha256: String?
    var originalSha256: String?
    var expectedEditedSha256: String?
    var savedSha256: String?
    var exportSha256: String?
    var guiSession = false
    var accessibilityTrusted = false
    var eventPostingAllowed = false
    var passed = false
    var failureCategory: String?
    var failureReason: String?
    var cases: [MacOSAppCase] = []
}

func macOSAppHash(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}

#if HOSTED_BACKUP_ACCEPTANCE || HOSTED_SAMPLES_ACCEPTANCE || HOSTED_UPDATE_ACCEPTANCE
func macOSAppPhysicalPath(_ url: URL) throws -> String {
    // Foundation can abbreviate /private/var as /var. Match Rust's canonicalize.
    guard let physical = url.path.withCString({ realpath($0, nil) }) else {
        throw MacOSAppAcceptanceError("Cannot resolve the hosted fixture at \(url.lastPathComponent)")
    }
    defer { free(physical) }
    return String(cString: physical)
}
#endif

func writeMacOSAppJSON<T: Encodable>(_ value: T, to path: URL) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    var bytes = try encoder.encode(value)
    bytes.append(0x0a)
    try bytes.write(to: path, options: .atomic)
}

// Access to the Launch Services callback result is serialized by the lock.
private final class MacOSAppOpenOutcome: @unchecked Sendable {
    private let lock = NSLock()
    private var outcome: Result<pid_t, Error>?

    func complete(_ result: Result<pid_t, Error>) {
        lock.lock()
        outcome = result
        lock.unlock()
    }

    func result() -> Result<pid_t, Error>? {
        lock.lock()
        defer { lock.unlock() }
        return outcome
    }
}

private struct MacOSAppViewRetry: Encodable {
    let requested: String
    let observed: String
    let attempt: Int
    let ownedAppFrontmost: Bool
    let inputMethod: String?
    let nativeMenu: MacOSAppViewMenuState?
}

private struct MacOSAppViewMenuState: Encodable {
    let selected: Bool?
    let markedModeTitles: [String]
    let mainWindowIsFocused: Bool?
}

private struct MacOSAppMenuHit: Encodable {
    let x: CGFloat
    let y: CGFloat
    let status: Int32
    let pid: pid_t?
    let role: String?
    let matched: Bool
}

private struct MacOSAppMenuProbe: Encodable {
    let target: String
    let ownedAppFrontmost: Bool
    let hits: [MacOSAppMenuHit]
}

private struct MacOSAppMenuItemState: Encodable, Equatable {
    let role: String
    let enabled: Bool?
    let frame: CGRect?
}

private struct MacOSAppMenuState: Encodable, Equatable {
    let menuFound: Bool
    let selected: Bool?
    let accessibleElements: Int
    let titleMatches: [MacOSAppMenuItemState]

    var confirmedClosed: Bool {
        selected == false && titleMatches.count == 1 && titleMatches[0].role == "AXMenuItem" &&
            titleMatches[0].enabled == true && titleMatches[0].frame == nil
    }
}

private struct MacOSAppMenuAvailability: Encodable {
    let target: String
    let observations: [MacOSAppMenuState]
    let openerRetryAttempted: Bool
    let openerRetrySent: Bool
}

final class MacOSAppDriver {
    let app: URL
    let work: URL
    let results: URL
    let pointerMenus: Bool
    let process = Process()
    private var log: FileHandle?
    private var viewRetries: [MacOSAppViewRetry] = []
    private var menuProbes: [MacOSAppMenuProbe] = []
    private lazy var application = AXUIElementCreateApplication(process.processIdentifier)
    private var window: AXUIElement? {
        MacOSAppAX.value(application, kAXMainWindowAttribute) ?? windows.first
    }
    private var windows: [AXUIElement] { MacOSAppAX.value(application, kAXWindowsAttribute) ?? [] }
    var elements: [AXUIElement] { window.map { MacOSAppAX.elements($0) } ?? [] }

    init(app: URL, work: URL, results: URL, pointerMenus: Bool) {
        self.app = app
        self.work = work
        self.results = results
        self.pointerMenus = pointerMenus
    }

    func wait<T>(_ description: String, timeout: TimeInterval = 12, _ check: () throws -> T?) throws -> T {
        guard let result = try observe(description, timeout: timeout, check) else {
            throw MacOSAppAcceptanceError("Timed out waiting for \(description)")
        }
        return result
    }

    private func observe<T>(_ description: String, timeout: TimeInterval, _ check: () throws -> T?) throws -> T? {
        let start = ProcessInfo.processInfo.systemUptime
        repeat {
            if let result = try check() { return result }
            if !process.isRunning {
                throw MacOSAppAcceptanceError("Packaged app exited while waiting for \(description)")
            }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        } while ProcessInfo.processInfo.systemUptime < start + timeout
        return nil
    }

    func launch(_ executable: URL, usingExistingProfile existingProfile: URL? = nil,
                logFilename: String = "app.log", denyOutboundIP: Bool = false, allowLoopback: Bool = false) throws {
        let profile = existingProfile ?? work.appendingPathComponent("profile", isDirectory: true)
        if existingProfile == nil {
            try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: false)
            // Use supported preferences in this job's disposable profile.
            // The actual export still goes through the native save dialog.
            var config: [String: Any] = ["automaticUpdateChecks": false, "defaultHtmlExportFolder": work.path]
            #if HOSTED_BACKUP_ACCEPTANCE
            config["backupGenerations"] = 2
            #endif
            let preferences: [String: Any] = ["version": 1, "config": config]
            try JSONSerialization.data(withJSONObject: preferences).write(to: profile.appendingPathComponent("preferences.json"))
        }
        let path = results.appendingPathComponent(logFilename)
        try Data().write(to: path)
        let output = try FileHandle(forWritingTo: path)
        log = output
        if denyOutboundIP {
            process.executableURL = URL(fileURLWithPath: "/usr/bin/sandbox-exec")
            var network = "(version 1)(allow default)(deny network-outbound (remote ip))"
            if allowLoopback { network += #"(allow network-outbound (remote ip "localhost:*"))"# }
            process.arguments = ["-p", network, executable.path]
        } else {
            process.executableURL = executable
        }
        process.currentDirectoryURL = work
        var environment = ProcessInfo.processInfo.environment
        environment["MARKWRITER_PROFILE_DIR"] = profile.path
        process.environment = environment
        process.standardOutput = output
        process.standardError = output
        try process.run()
        _ = AXUIElementSetMessagingTimeout(application, 1)
        let running: NSRunningApplication = try wait("packaged app registration") {
            NSRunningApplication(processIdentifier: self.process.processIdentifier)
        }
        try macOSAppRequire(running.bundleIdentifier == "com.markwriter.app" &&
                            running.executableURL?.resolvingSymlinksInPath() == executable.resolvingSymlinksInPath(),
                            "Running app identity differs from the verified package")
        _ = running.activate()
        _ = try wait("ordinary editor window and native menu") {
            self.window != nil && MacOSAppAX.value(self.application, kAXMenuBarAttribute) as AXUIElement? != nil ? true : nil
        }
    }

    func stop() {
        if process.isRunning {
            _ = NSRunningApplication(processIdentifier: process.processIdentifier)?.terminate()
            let start = ProcessInfo.processInfo.systemUptime
            while process.isRunning && ProcessInfo.processInfo.systemUptime < start + 3 {
                RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
            }
            if process.isRunning { process.terminate() }
            let signalTime = ProcessInfo.processInfo.systemUptime
            while process.isRunning && ProcessInfo.processInfo.systemUptime < signalTime + 2 {
                RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
            }
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
            process.waitUntilExit()
        }
        try? log?.close()
    }

    func open(_ file: URL) throws {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.addsToRecentItems = false
        configuration.promptsUserIfNeeded = false
        let outcome = MacOSAppOpenOutcome()
        NSWorkspace.shared.open([file], withApplicationAt: app, configuration: configuration) { running, error in
            if let running { outcome.complete(.success(running.processIdentifier)) }
            else { outcome.complete(.failure(error ?? MacOSAppAcceptanceError("Launch Services returned no app"))) }
        }
        let completed = try wait("Launch Services document open") { outcome.result() }
        try macOSAppRequire(completed.get() == process.processIdentifier,
                            "Launch Services selected a different app process")
        _ = try wait("tab for \(file.lastPathComponent)") { self.tab(file.lastPathComponent) }
    }

    private func tab(_ name: String) -> AXUIElement? {
        elements.first { element in
            let role = MacOSAppAX.role(element)
            guard ["AXTab", "AXRadioButton", "AXButton"].contains(role) else { return false }
            return MacOSAppAX.elements(element, maximum: 20).flatMap(MacOSAppAX.text).contains { value in
                value == name || value.hasSuffix("/" + name)
            }
        }
    }

    func selectTab(_ name: String) throws {
        let tab = try wait("tab button \(name)") { self.tab(name) }
        try pressButton(tab, "tab \(name)")
    }

    func closeTab(_ name: String) throws {
        try menu("File", "Close Tab")
        _ = try wait("close tab \(name)") { self.tab(name) == nil ? true : nil }
    }

    private var ownsForeground: Bool {
        NSWorkspace.shared.frontmostApplication?.processIdentifier == process.processIdentifier
    }

    private func nativeMenu(_ name: String) -> AXUIElement? {
        guard let bar: AXUIElement = MacOSAppAX.value(application, kAXMenuBarAttribute) else { return nil }
        return MacOSAppAX.children(bar).first { MacOSAppAX.title($0) == name }
    }

    #if HOSTED_EDITOR_GUTTERS
    func expectLineNumbersMenu(checked: Bool) throws {
        _ = try wait("native View → Line Numbers checked=\(checked)") {
            guard let view = self.nativeMenu("View"),
                  let item = MacOSAppAX.elements(view).first(where: {
                      MacOSAppAX.role($0) == "AXMenuItem" && Self.normalizedMenuTitle(MacOSAppAX.title($0)) == "Line Numbers"
                  }), MacOSAppAX.value(item, kAXEnabledAttribute) as Bool? == true else { return nil as Bool? }
            let mark: String? = MacOSAppAX.value(item, kAXMenuItemMarkCharAttribute)
            return (mark?.isEmpty == false) == checked ? true : nil
        }
    }
    #endif

    func menu(_ name: String, _ title: String, pointerFallback: Bool = false) throws {
        if !ownsForeground {
            _ = NSRunningApplication(processIdentifier: process.processIdentifier)?.activate()
            _ = try wait("verified MarkWriter PID in the foreground", timeout: 4) {
                self.ownsForeground ? true : nil
            }
        }
        let top: AXUIElement = try wait("native \(name) menu") {
            self.nativeMenu(name)
        }
        if pointerMenus || pointerFallback {
            try clickMenu(top, "native \(name) menu")
            let item = try waitForPointerMenuItem(name, title)
            try clickMenu(item, "native \(name) → \(title)", requiresEnabled: true)
            return
        }
        try action(top, kAXPressAction, "native \(name) menu")
        let item = try wait("enabled native \(name) → \(title)") {
            MacOSAppAX.elements(top).first {
                MacOSAppAX.role($0) == "AXMenuItem" && Self.normalizedMenuTitle(MacOSAppAX.title($0)) == title &&
                MacOSAppAX.value($0, kAXEnabledAttribute) as Bool? == true
            }
        }
        try macOSAppRequire(ownsForeground, "Verified MarkWriter PID lost the foreground before \(name) → \(title)")
        try action(item, kAXPressAction, "native \(name) → \(title)")
    }

    private func waitForPointerMenuItem(_ name: String, _ title: String) throws -> AXUIElement {
        let target = "native \(name) → \(title)"
        var observations: [MacOSAppMenuState] = []
        var closedSince: TimeInterval?
        var openerRetryAttempted = false
        var openerRetrySent = false
        var foundItem = false
        defer {
            if openerRetryAttempted || !foundItem {
                let trace = results.appendingPathComponent("native-menu-item-availability.json")
                try? writeMacOSAppJSON(MacOSAppMenuAvailability(target: target, observations: observations,
                                                              openerRetryAttempted: openerRetryAttempted,
                                                              openerRetrySent: openerRetrySent), to: trace)
            }
        }
        let item: AXUIElement = try wait("an enabled, on-screen AX item for \(target)") {
            try macOSAppRequire(self.ownsForeground, "Verified MarkWriter PID lost the foreground before \(target)")
            // Resolve the current menu each time. AppKit can expose an older
            // row while the menu is opening or being refreshed.
            let menu = self.nativeMenu(name)
            let (matches, state) = self.inspectPointerMenu(menu, title)
            if state != observations.last {
                if observations.count == 12 { observations.remove(at: 1) }
                observations.append(state)
            }
            let display = CGDisplayBounds(CGMainDisplayID())
            let eligible = state.titleMatches.indices.filter {
                let row = state.titleMatches[$0]
                return row.role == "AXMenuItem" && row.enabled == true && row.frame.map { display.contains($0) } == true
            }
            if eligible.count == 1 && matches.count <= 8 { return matches[eligible[0]] }
            if state.confirmedClosed, let menu {
                let now = ProcessInfo.processInfo.systemUptime
                if let closedSince, now - closedSince >= 0.5, !openerRetryAttempted {
                    // Retry only the opener, after the unchanged closed state
                    // has survived the normal menu activation interval.
                    openerRetryAttempted = true
                    openerRetrySent = try self.clickMenu(menu, "native \(name) menu retry", beforePosting: {
                        guard let current = self.nativeMenu(name), MacOSAppAX.same(current, menu) else { return false }
                        return self.inspectPointerMenu(current, title).state.confirmedClosed
                    })
                } else if closedSince == nil {
                    closedSince = now
                }
            } else {
                closedSince = nil
            }
            return nil
        }
        foundItem = true
        return item
    }

    private func inspectPointerMenu(_ menu: AXUIElement?, _ title: String)
        -> (matches: [AXUIElement], state: MacOSAppMenuState) {
        let elements = menu.map { MacOSAppAX.elements($0, maximum: 128) } ?? []
        let matches = elements.filter { Self.normalizedMenuTitle(MacOSAppAX.title($0)) == title }
        let states = matches.prefix(8).map {
            MacOSAppMenuItemState(role: MacOSAppAX.role($0), enabled: MacOSAppAX.value($0, kAXEnabledAttribute),
                                  frame: MacOSAppAX.frame($0))
        }
        return (matches, MacOSAppMenuState(menuFound: menu != nil,
                                          selected: menu.flatMap { MacOSAppAX.value($0, kAXSelectedAttribute) },
                                          accessibleElements: elements.count, titleMatches: states))
    }

    @discardableResult
    private func clickMenu(_ element: AXUIElement, _ description: String, requiresEnabled: Bool = false,
                           beforePosting: (() -> Bool)? = nil) throws -> Bool {
        var elementPID: pid_t = 0
        guard ownsForeground, process.isRunning, window != nil,
              AXUIElementGetPid(element, &elementPID) == .success, elementPID == process.processIdentifier,
              let bounds = MacOSAppAX.frame(element), CGDisplayBounds(CGMainDisplayID()).contains(bounds) else {
            throw MacOSAppAcceptanceError("Cannot click \(description) in the verified app's visible primary display")
        }
        let system = AXUIElementCreateSystemWide()
        var hits: [MacOSAppMenuHit] = []
        var clicked = false
        defer {
            if hits.count > 1 || !clicked {
                menuProbes.append(MacOSAppMenuProbe(target: description, ownedAppFrontmost: ownsForeground, hits: hits))
                try? writeMacOSAppJSON(menuProbes, to: results.appendingPathComponent("native-menu-hit-tests.json"))
            }
        }
        // A menu can expose its AX rows before the window server stacks the
        // popup. Try only points inside the selected row and require an exact hit.
        let deadline = ProcessInfo.processInfo.systemUptime + 1.25
        for _ in 0..<6 {
            for widthFraction in [0.5, 0.25, 0.75] {
                try macOSAppRequire(ownsForeground && process.isRunning,
                                    "Verified MarkWriter PID lost the foreground before \(description)")
                if requiresEnabled {
                    try macOSAppRequire(MacOSAppAX.value(element, kAXEnabledAttribute) as Bool? == true,
                                        "The verified app's \(description) is no longer enabled")
                }
                let point = CGPoint(x: bounds.minX + bounds.width * widthFraction, y: bounds.midY)
                let hit = MacOSAppAX.menuHit(point, belongsTo: element, in: system)
                hits.append(hit)
                if hit.matched && ProcessInfo.processInfo.systemUptime < deadline {
                    if let beforePosting {
                        guard beforePosting() else { return false }
                        let freshHit = MacOSAppAX.menuHit(point, belongsTo: element, in: system)
                        hits.append(freshHit)
                        guard freshHit.matched && ProcessInfo.processInfo.systemUptime < deadline else { return false }
                    }
                    try macOSAppRequire(ownsForeground && process.isRunning,
                                        "Verified MarkWriter PID lost the foreground before \(description)")
                    try click(point, description) { $0.post(tap: .cghidEventTap) }
                    clicked = true
                    return true
                }
                if ProcessInfo.processInfo.systemUptime >= deadline { break }
            }
            if ProcessInfo.processInfo.systemUptime >= deadline { break }
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
            if ProcessInfo.processInfo.systemUptime >= deadline { break }
        }
        throw MacOSAppAcceptanceError("The verified app's \(description) never became the topmost control at a tested point")
    }

    private static func normalizedMenuTitle(_ title: String) -> String {
        if title.hasSuffix("…") { return String(title.dropLast()) }
        if title.hasSuffix("...") { return String(title.dropLast(3)) }
        return title
    }

    private func action(_ element: AXUIElement, _ name: String, _ description: String) throws {
        let status = AXUIElementPerformAction(element, name as CFString)
        try macOSAppRequire(status == .success, "\(description): \(name) failed with AX status \(status.rawValue)")
    }

    func pressButton(_ element: AXUIElement, _ name: String) throws {
        let status = AXUIElementPerformAction(element, kAXPressAction as CFString)
        if status == .success { return }
        guard let bounds = MacOSAppAX.frame(element) else {
            throw MacOSAppAcceptanceError("\(name) cannot be pressed and has no clickable bounds")
        }
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        try click(center, name) { $0.postToPid(process.processIdentifier) }
    }

    private func click(_ center: CGPoint, _ name: String, post: (CGEvent) -> Void) throws {
        for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let event = CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: center, mouseButton: .left) else {
                throw MacOSAppAcceptanceError("Could not create targeted click for \(name)")
            }
            post(event)
        }
    }

    func keyboard(_ code: Int, flags: CGEventFlags = [], text: String? = nil, throughWindowServer: Bool = false) throws {
        if throughWindowServer {
            try macOSAppRequire(ownsForeground && process.isRunning, "The verified app must own foreground keyboard input")
        }
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(code), keyDown: down) else {
                throw MacOSAppAcceptanceError("Could not create targeted keyboard event")
            }
            event.flags = flags
            if let text {
                let ascii = Array(text.utf16)
                ascii.withUnsafeBufferPointer { event.keyboardSetUnicodeString(stringLength: ascii.count, unicodeString: $0.baseAddress) }
            }
            if throughWindowServer { event.post(tap: .cghidEventTap) }
            else { event.postToPid(process.processIdentifier) }
        }
    }

    private func type(_ text: String) throws {
        // Short batches stay within CGEvent's Unicode payload. Native events
        // avoid the clipboard and trigger WebKit input/change handlers.
        var offset = text.startIndex
        while offset < text.endIndex {
            let end = text.index(offset, offsetBy: 12, limitedBy: text.endIndex) ?? text.endIndex
            try keyboard(kVK_ANSI_A, text: String(text[offset..<end]))
            offset = end
        }
    }

    private func focus(_ element: AXUIElement) throws {
        let status = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        if status != .success { try pressButton(element, "text field") }
        _ = try wait("targeted keyboard focus") { () -> Bool? in
            guard let active: AXUIElement = MacOSAppAX.value(self.application, kAXFocusedUIElementAttribute) else { return nil }
            return MacOSAppAX.same(active, element) ? true : nil
        }
    }

    private func fill(_ element: AXUIElement, _ text: String) throws {
        try focus(element)
        try keyboard(kVK_ANSI_A, flags: .maskCommand)
        try type(text)
        _ = try wait("text input to match the synthetic value") {
            MacOSAppAX.string(element, kAXValueAttribute) == text ? true : nil
        }
    }

    private func textField(_ name: String, in elements: [AXUIElement]) -> AXUIElement? {
        elements.first {
            ["AXTextArea", "AXTextField", "AXComboBox"].contains(MacOSAppAX.role($0)) &&
            MacOSAppAX.text($0).contains(name)
        }
    }

    func button(_ name: String, in elements: [AXUIElement]) -> AXUIElement? {
        elements.first { MacOSAppAX.role($0) == "AXButton" && MacOSAppAX.text($0).contains(name) }
    }

    #if HOSTED_MARKDOWN_COMPARISON
    func verifyComparison(saved: String, current: String) throws {
        try menu("View", "Compare with Saved Markdown")
        let close: AXUIElement = try wait("comparison dialog containing the saved and edited Markdown") {
            let elements = self.elements
            guard self.containsText("Markdown comparison — ", in: elements, prefix: true),
                  self.containsText("Saved Markdown", in: elements), self.containsText("Current Markdown", in: elements),
                  elements.flatMap(MacOSAppAX.text).contains(where: { $0.contains(saved) }),
                  elements.flatMap(MacOSAppAX.text).contains(where: { $0.contains(current) }) else { return nil }
            return self.button("Close", in: elements)
        }
        try snapshot("markdown-comparison.json")
        try pressButton(close, "Close comparison")
        _ = try wait("comparison dismissed") {
            self.containsText("Markdown comparison — ", in: self.elements, prefix: true) ? nil : true
        }
    }
    #endif

    #if HOSTED_SAMPLES_ACCEPTANCE
    private func sampleGuideAppeared(in nodes: [AXUIElement]) -> Bool {
        containsText("MarkWriter Help", in: nodes) || containsText("A guide available offline", in: nodes)
    }

    private func readySampleWindow() -> AXUIElement? {
        guard ownsForeground, let window, MacOSAppAX.title(window) == "Untitled",
              let focused: AXUIElement = MacOSAppAX.value(application, kAXFocusedWindowAttribute),
              MacOSAppAX.same(window, focused) else { return nil }
        let nodes = MacOSAppAX.elements(window)
        guard !sampleGuideAppeared(in: nodes),
              !nodes.contains(where: { ["AXDialog", "AXSheet"].contains(MacOSAppAX.role($0)) }),
              observedView(nodes).mode == "WYSIWYG",
              nodes.contains(where: { MacOSAppAX.role($0) == "AXTextArea" }),
              containsText("Ready", in: nodes) else { return nil }
        return window
    }

    func verifySampleHelp(nativeDownload: Bool = false) throws {
        let ready = try wait("focused, ready Untitled editor before opening the User Guide") {
            self.readySampleWindow()
        }
        try menu("Help", "User Guide", pointerFallback: true)
        let opened = try observe("native User Guide after verified pointer input", timeout: 4) {
            self.sampleGuideAppeared(in: self.elements) ? true : nil
        }
        if opened == nil {
            try snapshot("sample-help-after-pointer.json")
            // A visible or still-mounting guide must proceed to search verification.
            // Retry once only while the same ready editor is still exposed.
            if let current = readySampleWindow(), MacOSAppAX.same(current, ready) {
                try menu("Help", "User Guide")
            }
        }
        let search: AXUIElement = try wait("offline User Guide search") {
            let nodes = self.elements
            guard self.containsText("A guide available offline", in: nodes) else { return nil }
            return nodes.first {
                ["AXSearchField", "AXTextField", "AXComboBox"].contains(MacOSAppAX.role($0)) &&
                (MacOSAppAX.text($0).contains(where: { ["Search help", "Search topics"].contains($0) }) ||
                 MacOSAppAX.string($0, kAXPlaceholderValueAttribute) == "Search topics")
            }
        }
        try fill(search, nativeDownload ? "download sample files" : "download sample documents")
        _ = try wait("download guidance in searched Help") { () -> Bool? in
            let nodes = self.elements
            guard self.containsText("1 topic found", in: nodes) else { return nil }
            if nativeDownload {
                return self.containsText("Choose Help → Download Sample Files", in: nodes, prefix: true) ? true : nil
            }
            return self.button("Download sample documents", in: nodes) == nil ? nil : true
        }
        try snapshot("sample-help-accessibility.json")
        let close = try wait("User Guide close button") { self.button("Close", in: self.elements) }
        try pressButton(close, "Close User Guide")
        _ = try wait("User Guide dismissed") {
            self.containsText("A guide available offline", in: self.elements) ? nil : true
        }
    }

    #if HOSTED_NATIVE_SAMPLE_ACCEPTANCE
    private func sampleFolderControls() -> (panel: AXUIElement, choose: AXUIElement, cancel: AXUIElement)? {
        for owner in windows {
            let rows = MacOSAppAX.elements(owner)
            for panel in rows where ["AXSheet", "AXDialog"].contains(MacOSAppAX.role(panel)) ||
                MacOSAppAX.string(panel, kAXIdentifierAttribute) == "open-panel" ||
                (MacOSAppAX.role(panel) == "AXWindow" && MacOSAppAX.title(panel) == "Open") {
                let buttons = MacOSAppAX.elements(panel)
                if let choose = button("Choose", in: buttons) ?? button("Open", in: buttons),
                   let cancel = button("Cancel", in: buttons),
                   containsText("Choose Folder for MarkWriter Samples", in: buttons) {
                    return (panel, choose, cancel)
                }
            }
        }
        return nil
    }

    func chooseSampleLocation(_ directory: URL?) throws {
        let ready = try wait("focused MarkWriter editor before requesting a sample") { self.readySampleWindow() }
        try menu("Help", "Download Sample Files", pointerFallback: true)
        if try observe("native sample chooser after pointer input", timeout: 4, { self.sampleFolderControls() }) == nil,
           let current = readySampleWindow(), MacOSAppAX.same(current, ready),
           !containsText("Choose where to save the sample ZIP.", in: elements) {
            // A normal window can appear before its WebView registers the menu listener.
            // Retry only if the same editor is ready and the request never reached it.
            try menu("Help", "Download Sample Files")
        }
        let controls = try wait("native sample folder chooser") { self.sampleFolderControls() }
        if let directory {
            try keyboard(kVK_ANSI_G, flags: [.maskCommand, .maskShift], throughWindowServer: true)
            let path = try wait("native sample folder path field") {
                self.windows.flatMap { MacOSAppAX.elements($0) }.first {
                    MacOSAppAX.string($0, kAXIdentifierAttribute) == "PathTextField"
                }
            }
            let status = AXUIElementSetAttributeValue(path, kAXValueAttribute as CFString, directory.path as CFString)
            try macOSAppRequire(status == .success, "Could not set native chooser path (AX status \(status.rawValue))")
            _ = try wait("native chooser shows the complete path") {
                MacOSAppAX.string(path, kAXValueAttribute) == directory.path ? true : nil
            }
            try keyboard(kVK_Return, throughWindowServer: true)
            let destination = try wait("native sample chooser points to \(directory.lastPathComponent)") {
                guard let controls = self.sampleFolderControls() else { return nil as (panel: AXUIElement, choose: AXUIElement, cancel: AXUIElement)? }
                let nodes = MacOSAppAX.elements(controls.panel)
                let visiting = nodes.contains {
                    MacOSAppAX.string($0, kAXIdentifierAttribute) == "PathTextField"
                }
                let atDestination = nodes.contains {
                    guard MacOSAppAX.role($0) == "AXPopUpButton" else { return false }
                    let labels = MacOSAppAX.text($0)
                    let isLocation = MacOSAppAX.string($0, kAXIdentifierAttribute) == "where popup" || labels.contains("Where:")
                    return isLocation && labels.contains(directory.lastPathComponent)
                }
                return !visiting && atDestination ? controls : nil
            }
            try snapshot(destination.panel, named: "sample-folder-destination.json")
            try action(destination.choose, kAXPressAction, "confirm staged sample destination")
        } else {
            try snapshot(controls.panel, named: "sample-folder-default.json")
            // The AppKit panel stayed open when Escape was posted to the editor PID.
            try action(controls.cancel, kAXPressAction, "cancel native sample folder chooser")
        }
        _ = try wait("sample folder chooser closed") { self.sampleFolderControls() == nil ? true : nil }
    }

    func sampleReplacement(_ title: String) throws {
        let confirm = try wait("sample replacement confirmation") {
            self.button(title, in: self.windows.flatMap { MacOSAppAX.elements($0) })
        }
        try pressButton(confirm, title)
    }

    func waitForSampleStatus(_ text: String) throws {
        _ = try wait("sample status \(text)", timeout: 35) {
            self.elements.flatMap(MacOSAppAX.text).contains { $0.localizedCaseInsensitiveContains(text) } ? true : nil
        }
    }

    func cancelActiveSample() throws {
        let cancel = try wait("active sample cancellation") { self.button("Cancel Download", in: self.elements) }
        try pressButton(cancel, "Cancel Download")
    }
    #endif

    func saveEditedSample(_ file: URL, original: Data, expected: Data) throws {
        let title = file.lastPathComponent
        let path = try macOSAppPhysicalPath(file)

        func observeEditor() -> (window: AXUIElement?, dirty: Bool?, edited: Bool) {
            guard ownsForeground, let window, MacOSAppAX.title(window) == title,
                  let focused: AXUIElement = MacOSAppAX.value(application, kAXFocusedWindowAttribute),
                  MacOSAppAX.same(window, focused) else { return (nil, nil, false) }
            let nodes = MacOSAppAX.elements(window)
            let names = nodes.first {
                ["AXTab", "AXRadioButton", "AXButton"].contains(MacOSAppAX.role($0)) &&
                    MacOSAppAX.text($0).contains(path)
            }.map(MacOSAppAX.text) ?? []
            let dirty = names.contains("Unsaved " + title) ? true : (names.contains(title) ? false : nil)
            let edited = observedView(nodes).mode == "WYSIWYG" &&
                containsText("Edited Intro paragraph.", in: nodes, prefix: true)
            return (window, dirty, edited)
        }

        func diagnostic() -> MacOSSampleSaveObservation {
            let state = observeEditor()
            return MacOSSampleSaveObservation(
                diskSha256: (try? Data(contentsOf: file)).map(macOSAppHash),
                ownedEditorFocused: state.window != nil, tabDirty: state.dirty, editedIntroduction: state.edited
            )
        }

        var before = diagnostic()
        var saveClickPosted = false
        do {
            let editor = try wait("owned, focused sample with a dirty tab and edited introduction") {
                let state = observeEditor()
                return state.dirty == true && state.edited ? state.window : nil
            }
            before = diagnostic()
            try macOSAppRequire(Data(contentsOf: file) == original, "Sample bytes changed before the native Save")
            try menu("File", "Save", pointerFallback: true)
            saveClickPosted = true
            _ = try wait("one native Save writes exact sample bytes and clears the dirty mark") {
                guard (try? Data(contentsOf: file)) == expected else { return nil as Bool? }
                let state = observeEditor()
                guard let current = state.window, MacOSAppAX.same(current, editor),
                      state.dirty == false, state.edited else { return nil }
                return true
            }
        } catch {
            let failure = MacOSSampleSaveFailure(originalSha256: macOSAppHash(original), expectedSha256: macOSAppHash(expected),
                before: before, after: diagnostic(), saveClickPosted: saveClickPosted, reason: error.localizedDescription)
            try? writeMacOSAppJSON(failure, to: results.appendingPathComponent("sample-save-failure.json"))
            throw error
        }
    }
    #endif

    func reverseDependency() throws {
        try menu("Edit", "Replace")
        try setSourceSearchRegex(true)
        // Preserve the existing ASCII arrow as a capture. Consecutive typed
        // hyphens in the replacement can be changed to an em dash on macOS.
        try replaceOneSourceMatch("Client ([-]{2}>) Gateway: Calls", with: "Gateway $1 Client: Returns")
    }

    private func setSourceSearchRegex(_ enabled: Bool) throws {
        let regex = try wait("Regex checkbox") {
            self.elements.first { MacOSAppAX.role($0) == "AXCheckBox" && MacOSAppAX.text($0).contains("Regex") }
        }
        if MacOSAppAX.value(regex, kAXValueAttribute) as Bool? != enabled {
            try pressButton(regex, "Regex")
        }
        _ = try wait("Regex mode in source Find and Replace") {
            MacOSAppAX.value(regex, kAXValueAttribute) as Bool? == enabled ? true : nil
        }
    }

    private func replaceOneSourceMatch(_ find: String, with replacementText: String) throws {
        let query = try wait("Find text area") { self.textField("Find", in: self.elements) }
        let replacement = try wait("Replace with text area") { self.textField("Replace with", in: self.elements) }
        try fill(query, find)
        try fill(replacement, replacementText)
        let all = try wait("one exact source match and enabled Replace All") {
            let elements = self.elements
            let single = self.containsText("1 matches", in: elements, prefix: true) ||
                self.containsText("1 of 1 matches", in: elements, prefix: true)
            guard single, let button = self.button("Replace All", in: elements),
                  MacOSAppAX.value(button, kAXEnabledAttribute) as Bool? == true else { return nil as AXUIElement? }
            return button
        }
        try pressButton(all, "Replace All")
        let close = try wait("Close Find button") { self.button("Close Find", in: self.elements) }
        try pressButton(close, "Close Find")
    }

    func containsText(_ wanted: String, in elements: [AXUIElement], prefix: Bool = false) -> Bool {
        elements.contains { element in
            MacOSAppAX.text(element).contains { prefix ? $0.hasPrefix(wanted) : $0 == wanted }
        }
    }

    private func observedView(_ elements: [AXUIElement]) -> (mode: String, preview: AXUIElement?) {
        let preview = elements.first { MacOSAppAX.text($0).contains("Read-only Markdown preview") }
        let wysiwyg = containsText("WYSIWYG Editor", in: elements)
        let editing = elements.contains { ["AXTextArea", "AXTextField"].contains(MacOSAppAX.role($0)) }
        if wysiwyg && preview == nil { return ("WYSIWYG", nil) }
        if !wysiwyg, let preview { return (editing ? "Split" : "Preview", preview) }
        #if HOSTED_EDITOR_GUTTERS
        if !wysiwyg && preview == nil,
           elements.contains(where: { MacOSAppAX.role($0) == "AXTextArea" }),
           elements.contains(where: {
               let labels = MacOSAppAX.text($0)
               return MacOSAppAX.role($0) == "AXCheckBox" && labels.contains("Markdown mode") &&
                   labels.contains("Switch to WYSIWYG editing")
           }) {
            return ("Source", nil)
        }
        #endif
        return ("unrecognized", nil)
    }

    func selectView(_ mode: String) throws {
        // Native mode commands may arrive while the app is acknowledging a
        // new active document. Retry only an idempotent mode selection whose
        // pane has not appeared. The renderer has its own subsequent wait.
        for attempt in 1...3 {
            #if HOSTED_MARKDOWN_COMPARISON
            // Both hosted failures started with AXPress while the same
            // executable passed through the pinned offline pointer driver.
            // Use the verified pointer path first, with one AX fallback.
            let pointerFallback = !pointerMenus && attempt != 2
            let inputMethod: String? = pointerMenus ? nil : (pointerFallback ? "verified-pointer" : "accessibility")
            #else
            let pointerFallback = false
            let inputMethod: String? = nil
            #endif
            try menu("View", mode, pointerFallback: pointerFallback)
            var observed = "unrecognized"
            let appeared = try observe("native View → \(mode) pane", timeout: 3) {
                observed = self.observedView(self.elements).mode
                return observed == mode ? true : nil
            }
            if appeared != nil && (inputMethod == nil || attempt == 1) { return }
            let nativeState = inputMethod == nil ? nil : hostedViewMenuState()
            viewRetries.append(MacOSAppViewRetry(requested: mode, observed: observed,
                                                  attempt: attempt, ownedAppFrontmost: ownsForeground,
                                                  inputMethod: inputMethod, nativeMenu: nativeState))
            try writeMacOSAppJSON(viewRetries, to: results.appendingPathComponent("view-retries.json"))
            if appeared != nil { return }
        }
        throw MacOSAppAcceptanceError("Native View → \(mode) did not expose the corresponding pane after three attempts")
    }

    private func hostedViewMenuState() -> MacOSAppViewMenuState {
        let view = nativeMenu("View")
        let checkedModes = view.map { menu in
            MacOSAppAX.elements(menu, maximum: 128).filter { element in
                MacOSAppAX.role(element) == "AXMenuItem" &&
                    ["Source", "Split", "Preview", "WYSIWYG"].contains(MacOSAppAX.title(element)) &&
                    !(MacOSAppAX.string(element, kAXMenuItemMarkCharAttribute) ?? "").isEmpty
            }.map(MacOSAppAX.title)
        } ?? []
        let focused: AXUIElement? = MacOSAppAX.value(application, kAXFocusedWindowAttribute)
        return MacOSAppViewMenuState(
            selected: view.flatMap { MacOSAppAX.value($0, kAXSelectedAttribute) },
            markedModeTitles: checkedModes,
            mainWindowIsFocused: focused.flatMap { target in window.map { MacOSAppAX.same(target, $0) } }
        )
    }

    #if HOSTED_ARCHIVE_PREVIEW
    func verifyArchivePreview(containing marker: String) throws {
        try selectView("Preview")
        _ = try wait("read-only Preview renders " + marker) {
            let view = self.observedView(self.elements)
            guard view.mode == "Preview", let preview = view.preview else { return nil as Bool? }
            return MacOSAppAX.elements(preview).flatMap(MacOSAppAX.text)
                .contains(where: { $0.contains(marker) }) ? true : nil
        }
    }
    #endif

    func verifyView(_ mode: String, diagram: [String], rejected: Bool) throws {
        _ = try wait("\(mode) accessibly exposes \(diagram.joined(separator: ", "))") {
            let elements = self.elements
            let observed = self.observedView(elements)
            guard observed.mode == mode else { return nil as Bool? }
            let selectedElements = observed.preview.map { MacOSAppAX.elements($0) } ?? elements
            let names = selectedElements.flatMap(MacOSAppAX.text)
            guard diagram.allSatisfy({ names.contains($0) }) else { return nil as Bool? }
            if rejected {
                let prefix = mode == "WYSIWYG" ? "PlantUML unavailable:" : "PlantUML error:"
                let fallback = names.flatMap { $0.components(separatedBy: .newlines) }.filter { !$0.isEmpty }
                guard names.contains(where: { $0.hasPrefix(prefix) }),
                      fallback.windowsContain(macOSAppRejectedSource.components(separatedBy: .newlines)) else {
                    return nil as Bool?
                }
            }
            return true
        }
    }

    func insertFidelityPrefix() throws {
        try insertWYSIWYGPrefix("Edited ", before: "Intro paragraph.")
    }

    private func insertWYSIWYGPrefix(_ prefix: String, before: String) throws {
        func editor(intro: String) -> AXUIElement? {
            let elements = self.elements
            guard self.observedView(elements).mode == "WYSIWYG" else { return nil }
            let candidates = elements.filter { element in
                guard ["AXTextArea", "AXTextField"].contains(MacOSAppAX.role(element)) else { return false }
                return MacOSAppAX.text(element).contains(where: { $0.hasPrefix(intro) }) ||
                    MacOSAppAX.elements(element).dropFirst().contains { MacOSAppAX.text($0).contains(intro) }
            }
            return candidates.count == 1 ? candidates.first : nil
        }
        let target = try wait("the unique WYSIWYG field containing the fixture introduction") {
            editor(intro: before)
        }
        try macOSAppRequire(ownsForeground, "The owned MarkWriter app was not frontmost for the WYSIWYG edit")
        try focus(target)
        try keyboard(kVK_UpArrow, flags: .maskCommand)
        try type(prefix)
        _ = try wait("the edited WYSIWYG introduction") { editor(intro: prefix + before) }
    }

    func saveAndVerify(_ path: URL, equals expected: Data) throws {
        try menu("File", "Save")
        _ = try wait("native Save writes exact \(path.lastPathComponent) bytes") {
            (try? Data(contentsOf: path)) == expected ? true : nil
        }
    }

    #if HOSTED_MIXED_FENCE_ACCEPTANCE
    func verifyMixedFenceView(_ mode: String, containing marker: String) throws {
        try selectView(mode)
        _ = try wait("\(mode) exposes the mixed-fence document") {
            self.elements.flatMap(MacOSAppAX.text).contains { $0.contains(marker) } ? true : nil
        }
    }

    func setSettingsCheckbox(_ name: String, from previous: Bool, action: String) throws {
        try menu("MarkWriter", "Settings")
        let checkbox = try wait("Settings checkbox \(name)") {
            self.elements.first { MacOSAppAX.role($0) == "AXCheckBox" && MacOSAppAX.text($0).contains(name) }
        }
        try macOSAppRequire(MacOSAppAX.value(checkbox, kAXValueAttribute) as Bool? == previous,
                            "Unexpected initial Settings value for \(name)")
        try pressButton(checkbox, name)
        _ = try wait("updated Settings draft for \(name)") {
            MacOSAppAX.value(checkbox, kAXValueAttribute) as Bool? == !previous ? true : nil
        }
        let done = try wait("Settings \(action) button") { self.button(action, in: self.elements) }
        try pressButton(done, action)
        _ = try wait("Settings dialog to close after \(action)") {
            self.button("Apply", in: self.elements) == nil ? true : nil
        }
    }

    func stopAfterRecoverySnapshot() {
        if process.isRunning {
            kill(process.processIdentifier, SIGKILL)
            process.waitUntilExit()
        }
        try? log?.close()
        log = nil
    }
    #endif

    #if HOSTED_BACKUP_ACCEPTANCE
    func replaceBackupIntroduction(_ previous: String, with next: String) throws {
        try menu("Edit", "Replace")
        try setSourceSearchRegex(false)
        try replaceOneSourceMatch(previous, with: next)
        _ = try wait("Source Find and Replace dismissed") {
            self.button("Close Find", in: self.elements) == nil ? true : nil
        }
    }

    func quitForBackupRestart() throws {
        try menu("MarkWriter", "Quit MarkWriter")
        let deadline = ProcessInfo.processInfo.systemUptime + 12
        while process.isRunning && ProcessInfo.processInfo.systemUptime < deadline {
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
        }
        try macOSAppRequire(!process.isRunning && process.terminationStatus == 0,
                            "The exact installed process did not quit cleanly")
        try log?.close()
        log = nil
    }
    #endif

    // NSSavePanel is run by the app or as its remote view. Read the exact
    // app's AXSheet/AXDialog and verify the isolated destination before Save.
    func exportHTML() throws -> URL {
        try menu("File", "Export as HTML")
        _ = try wait("native NSSavePanel after File → Export as HTML") { self.savePanel() }
        let panel = try wait("native Save panel defaults to the isolated folder") {
            guard let panel = self.savePanel(),
                  self.containsText(self.work.lastPathComponent, in: MacOSAppAX.elements(panel)) else { return nil as AXUIElement? }
            return panel
        }
        try snapshot(panel, named: "native-save-panel.json")
        guard let filename = saveNameField(in: panel),
              let name = MacOSAppAX.string(filename, kAXValueAttribute),
              let save = button("Save", in: MacOSAppAX.elements(panel)) else {
            throw MacOSAppAcceptanceError("Native save panel lost the filename or Save controls")
        }
        try macOSAppRequire(!name.isEmpty && name.count <= 128 && name != "." && name != ".." &&
                            name.rangeOfCharacter(from: CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/:"))) == nil,
                            "The native panel proposed an unsafe filename")
        let output = work.appendingPathComponent(name)
        let html = output.pathExtension.lowercased() == "html" ? output : output.appendingPathExtension("html")
        try macOSAppRequire(!FileManager.default.fileExists(atPath: html.path), "Native export destination already exists")
        // Accept the dialog's default name under the verified scratch folder.
        // The evidence copy has a stable name even when the panel is localized.
        try action(save, kAXPressAction, "native Save in the HTML export panel")
        return try wait("native HTML export file", timeout: 20) {
            let directory = try FileManager.default.contentsOfDirectory(at: self.work, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey])
            let exports = directory.filter { $0.pathExtension.lowercased() == "html" }
            guard !exports.isEmpty else { return nil as URL? }
            try macOSAppRequire(exports.count == 1 && exports[0].lastPathComponent == html.lastPathComponent,
                                "Unexpected file produced by the native HTML save panel")
            let attributes = try exports[0].resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            return attributes.isRegularFile == true && (attributes.fileSize ?? 0) > 0 ? exports[0] : nil
        }
    }

    private func savePanel() -> AXUIElement? {
        windows.lazy.flatMap { MacOSAppAX.elements($0) }.first { element in
            let role = MacOSAppAX.role(element)
            guard ["AXSheet", "AXWindow", "AXDialog"].contains(role) else { return false }
            if role == "AXWindow" && MacOSAppAX.value(element, kAXModalAttribute) as Bool? != true { return false }
            return self.saveNameField(in: element) != nil && self.button("Save", in: MacOSAppAX.elements(element)) != nil
        }
    }

    private func saveNameField(in panel: AXUIElement) -> AXUIElement? {
        let children = MacOSAppAX.elements(panel)
        return textField("Save As:", in: children) ?? textField("Save As", in: children) ??
            children.first { MacOSAppAX.role($0) == "AXTextField" && MacOSAppAX.string($0, kAXSubroleAttribute) != "AXSearchField" }
    }

    func snapshot(_ name: String) throws {
        guard let window else { return }
        try snapshot(window, named: name)
    }

    private func snapshot(_ element: AXUIElement, named: String) throws {
        var budget = 650
        let record = MacOSAppAXRecord(element, depth: 0, budget: &budget)
        try writeMacOSAppJSON(record, to: results.appendingPathComponent(named))
    }
}

private extension Array where Element == String {
    func windowsContain(_ target: [String]) -> Bool {
        guard count >= target.count else { return false }
        return (0...(count - target.count)).contains { index in self[index..<(index + target.count)].elementsEqual(target) }
    }
}

// Call from the GUI login's main thread with an exact app extracted by the
// calling package lane. All mutable input and the profile stay in local scratch.
func runMacOSAppAcceptance(app: URL, package: URL, results: URL, fixtures: URL,
                          workRoot: URL = FileManager.default.temporaryDirectory,
                          fidelity: MacOSAppFidelityFixture? = nil, pointerMenus: Bool = false) throws {
    let fs = FileManager.default
    try fs.createDirectory(at: results, withIntermediateDirectories: true)
    let app = app.resolvingSymlinksInPath()
    let executable = app.appendingPathComponent("Contents/MacOS/markwriter")
    let resultPath = results.appendingPathComponent("result.json")
    var receipt = MacOSAppReceipt(executablePath: executable.path)
    var driver: MacOSAppDriver?
    let work = workRoot.appendingPathComponent("markwriter-app-acceptance-\(UUID().uuidString)", isDirectory: true)
    defer {
        driver?.stop()
        try? fs.removeItem(at: work)
    }

    func step(_ name: String, _ assertions: [String], _ artifacts: [String] = [],
              run: () throws -> Void) throws {
        let started = ProcessInfo.processInfo.systemUptime
        do {
            try run()
            receipt.cases.append(MacOSAppCase(name: name, passed: true, assertions: assertions, artifacts: artifacts,
                                              durationMs: elapsed(since: started), failureReason: nil))
        } catch {
            receipt.cases.append(MacOSAppCase(name: name, passed: false, assertions: [],
                                              artifacts: artifacts.filter { fs.fileExists(atPath: results.appendingPathComponent($0).path) },
                                              durationMs: elapsed(since: started), failureReason: error.localizedDescription))
            throw error
        }
    }

    do {
        try step("desktop-preflight", ["Exact DMG and executable SHA-256 recorded", "GUI session and Accessibility/event posting available"]) {
            receipt.packageSha256 = try macOSAppHash(Data(contentsOf: package, options: .mappedIfSafe))
            receipt.executableSha256 = try macOSAppHash(Data(contentsOf: executable, options: .mappedIfSafe))
            receipt.guiSession = CGSessionCopyCurrentDictionary() != nil
            receipt.accessibilityTrusted = AXIsProcessTrusted()
            receipt.eventPostingAllowed = CGPreflightPostEventAccess()
            guard receipt.guiSession && receipt.accessibilityTrusted && receipt.eventPostingAllowed else {
                throw MacOSAppAcceptanceError("GUI session=\(receipt.guiSession), Accessibility trust=\(receipt.accessibilityTrusted), event posting=\(receipt.eventPostingAllowed)",
                                               category: "desktop-permission")
            }
            try macOSAppRequire(Thread.isMainThread, "Desktop driver requires the GUI helper's main thread")
            try macOSAppRequire(NSRunningApplication.runningApplications(withBundleIdentifier: "com.markwriter.app").isEmpty,
                                "A MarkWriter process already exists. Stop the package lane's app before starting the isolated journey.")
        }
        try fs.createDirectory(at: work, withIntermediateDirectories: false)
        let originalPath = fixtures.appendingPathComponent("plantuml-component.md")
        let editedPath = fixtures.appendingPathComponent("plantuml-component-edited.md")
        let otherFixture = fixtures.appendingPathComponent("plantuml-component-tab.md")
        let file = work.appendingPathComponent(originalPath.lastPathComponent)
        let other = work.appendingPathComponent(otherFixture.lastPathComponent)
        let original = try Data(contentsOf: originalPath)
        let edited = try Data(contentsOf: editedPath)
        let otherBytes = try Data(contentsOf: otherFixture)
        let before = "Client --> Gateway: Calls"
        let after = "Gateway --> Client: Returns"
        let source = String(decoding: original, as: UTF8.self)
        try macOSAppRequire(source.components(separatedBy: before).count == 2 &&
                            Data(source.replacingOccurrences(of: before, with: after).utf8) == edited,
                            "Fixtures must differ by exactly one dependency edit")
        receipt.originalSha256 = macOSAppHash(original)
        receipt.expectedEditedSha256 = macOSAppHash(edited)
        try fs.copyItem(at: originalPath, to: file)
        try fs.copyItem(at: otherFixture, to: other)
        let forwardDiagram = ["Client", "Gateway", "Store", "Calls", "Writes"]
        let editedDiagram = ["Client", "Gateway", "Store", "Returns", "Writes"]
        let otherDiagram = ["Producer", "Consumer", "Publishes"]

        let running = MacOSAppDriver(app: app, work: work, results: results, pointerMenus: pointerMenus)
        driver = running
        try step("launch-and-open", ["Started ordinary packaged executable with a fresh isolated profile",
                                     "Opened the synthetic file in that process through Launch Services"], ["app.log"]) {
            try running.launch(executable)
            try running.open(file)
        }
        try step("wysiwyg", ["WYSIWYG shows component and dependency labels plus complete rejected PlantUML source"], ["wysiwyg.json"]) {
            try running.selectView("WYSIWYG")
            try running.verifyView("WYSIWYG", diagram: forwardDiagram, rejected: true)
            try running.snapshot("wysiwyg.json")
        }
        try step("read-only-preview", ["Preview exposes the named read-only region, no edit field, the diagram labels and complete rejected source",
                                       "Switching views preserves exact Markdown bytes on native Save"], ["preview.json"]) {
            try running.selectView("Preview")
            try running.verifyView("Preview", diagram: forwardDiagram, rejected: true)
            try running.snapshot("preview.json")
            try running.saveAndVerify(file, equals: original)
        }
        try step("dependency-edit-and-tabs", ["Reversed Client to Gateway and changed Calls to Returns in one exact source replacement",
                                             "Switched between both document tabs and checked distinct rendered diagram labels",
                                             "Native Save persisted exactly the expected edited Markdown"]) {
            try running.open(other)
            try running.selectView("Split")
            try running.verifyView("Split", diagram: otherDiagram, rejected: false)
            try running.selectTab(file.lastPathComponent)
            try running.selectView("Split")
            try running.verifyView("Split", diagram: forwardDiagram, rejected: true)
            try running.reverseDependency()
            #if HOSTED_MARKDOWN_COMPARISON
            try step("native-menu-markdown-comparison", ["Opened the AppKit View menu on the dirty tab and observed both raw dependency lines"], ["markdown-comparison.json"]) {
                try running.verifyComparison(saved: before, current: after)
            }
            #endif
            try running.selectTab(other.lastPathComponent)
            try running.verifyView("Split", diagram: otherDiagram, rejected: false)
            try running.selectTab(file.lastPathComponent)
            try running.verifyView("Split", diagram: editedDiagram, rejected: true)
            try running.saveAndVerify(file, equals: edited)
        }
        try step("undo-redo", ["One native Undo restored the original rendered dependency and exact saved bytes",
                               "One native Redo restored the edited rendered dependency and exact saved bytes"]) {
            try running.menu("Edit", "Undo")
            try running.verifyView("Split", diagram: forwardDiagram, rejected: true)
            try running.saveAndVerify(file, equals: original)
            try running.menu("Edit", "Redo")
            try running.verifyView("Split", diagram: editedDiagram, rejected: true)
            try running.saveAndVerify(file, equals: edited)
        }
        try step("close-and-reopen", ["Closed the edited tab, reopened the saved file and observed the edited WYSIWYG diagram",
                                      "Reopened Markdown and the other tab's source matched expected bytes"], ["reopened.json", "saved.md"]) {
            try running.closeTab(file.lastPathComponent)
            try running.open(file)
            try running.selectView("WYSIWYG")
            try running.verifyView("WYSIWYG", diagram: editedDiagram, rejected: true)
            let bytes = try Data(contentsOf: file)
            let untouched = try Data(contentsOf: other)
            try macOSAppRequire(bytes == edited && untouched == otherBytes, "Source changed through tab switching or reopen")
            receipt.savedSha256 = macOSAppHash(bytes)
            try bytes.write(to: results.appendingPathComponent("saved.md"), options: .atomic)
            try running.snapshot("reopened.json")
        }
        try step("native-html-export", ["Used native File → Export as HTML and confirmed its save panel",
                                        "Parsed exported bytes with no script execution and checked component glyphs and directed paths",
                                        "Verified complete rejected source and the original hyperlink; no scripts or external resources"],
                 ["native-save-panel.json", "export.html", "export-verification.json"]) {
            let output = try running.exportHTML()
            let artifact = results.appendingPathComponent("export.html")
            let exported = try Data(contentsOf: output)
            try exported.write(to: artifact, options: .atomic)
            receipt.exportSha256 = macOSAppHash(exported)
            let evidence = try verifyMacOSAppExport(artifact)
            try writeMacOSAppJSON(evidence, to: results.appendingPathComponent("export-verification.json"))
        }
        if let fidelity {
            try step("source-fidelity-native-save",
                     ["Inserted Edited at the start of the WYSIWYG document",
                      "One native Save wrote exactly the expected bytes, including unchanged wraps and line endings"],
                     ["source-fidelity-before.json", "source-fidelity-edited.json",
                      "source-fidelity-expected.md", "source-fidelity-saved.md", "source-fidelity.json"]) {
                let sourceFile = work.appendingPathComponent("source-fidelity.md")
                try fidelity.original.write(to: sourceFile, options: .withoutOverwriting)
                try fidelity.expected.write(to: results.appendingPathComponent("source-fidelity-expected.md"))
                try running.open(sourceFile)
                try running.selectTab(sourceFile.lastPathComponent)
                try running.selectView("WYSIWYG")
                try running.snapshot("source-fidelity-before.json")
                try running.insertFidelityPrefix()
                try running.snapshot("source-fidelity-edited.json")
                do {
                    try running.saveAndVerify(sourceFile, equals: fidelity.expected)
                } catch {
                    if let actual = try? Data(contentsOf: sourceFile), actual.count <= 4096 {
                        try actual.write(to: results.appendingPathComponent("source-fidelity-saved.md"))
                    }
                    throw error
                }
                let saved = try Data(contentsOf: sourceFile)
                try macOSAppRequire(saved == fidelity.expected, "Saved source fidelity bytes changed after native Save")
                try saved.write(to: results.appendingPathComponent("source-fidelity-saved.md"))
                let comparison = MacOSAppFidelityEvidence(variant: fidelity.variant,
                    originalSha256: macOSAppHash(fidelity.original), expectedSha256: macOSAppHash(fidelity.expected),
                    savedSha256: macOSAppHash(saved), exactMatch: true)
                try writeMacOSAppJSON(comparison, to: results.appendingPathComponent("source-fidelity.json"))
            }
        }
        #if HOSTED_BACKUP_ACCEPTANCE
        try step("backup-generations", ["Native Save rotated exact CRLF generations [A], [B,A] and [C,B]",
                                         "An unchanged native Save kept the same generations",
                                         "The installed app reopened an exact older copy after a clean Quit and restart"],
                 ["backup-generations.json", "backup-progress.json", "backup-restart.log", "backup-profile-rollback.json"]) {
            guard let packageSha256 = receipt.packageSha256, let executableSha256 = receipt.executableSha256 else {
                throw MacOSAppAcceptanceError("Missing package provenance before backup qualification")
            }
            try exerciseMacOSBackups(driver: &driver, executable: executable, packageSha256: packageSha256,
                                     executableSha256: executableSha256)
        }
        #endif
        #if HOSTED_MIXED_FENCE_ACCEPTANCE
        try step("mixed-fence-preferences-and-rollback",
                 ["Used the ordinary Settings dialog and canceled then applied unlabeled-detection changes",
                  "Compared actual offline HTML exports and kept exact CRLF document bytes through view cycles",
                  "Ran the exact public rollback binary on a disposable trial profile and returned to the candidate",
                  "The older build preserved the recovered draft, saved bytes, document owner and detection opt-out while changing a known preference"],
                 ["mixed-fence-evidence.json", "mixed-fence-enabled.html", "mixed-fence-disabled.html",
                  "mixed-fence-global-off.html", "mixed-workspace-baseline-opened.json"]) {
            guard let packageSha256 = receipt.packageSha256, let executableSha256 = receipt.executableSha256 else {
                throw MacOSAppAcceptanceError("Missing exact package and installed executable digests")
            }
            driver?.stop()
            try exerciseMacOSMixedFences(driver: &driver, app: app, executable: executable, fixtures: fixtures,
                                         work: work, results: results, packageSha256: packageSha256,
                                         executableSha256: executableSha256, pointerMenus: pointerMenus)
        }
        #endif
        #if HOSTED_SAMPLES_ACCEPTANCE
        try step("sample-help", ["Opened the offline User Guide and found the download action by searching",
                                 "Opened a writable extracted sample and verified exact bytes after one native Save"],
                 ["sample-help.json", "sample-help-accessibility.json"]) {
            driver?.stop()
            let sample = results.deletingLastPathComponent()
                .appendingPathComponent("sample-pack/source-fidelity.md")
            let expected = try Data(contentsOf: fixtures.appendingPathComponent("source-fidelity/installed.input.md"))
            try macOSAppRequire(Data(contentsOf: sample) == expected, "Extracted sample differs from the tracked fixture")
            let scratch = work.appendingPathComponent("sample-help", isDirectory: true)
            try fs.createDirectory(at: scratch, withIntermediateDirectories: false)
            let copy = scratch.appendingPathComponent(sample.lastPathComponent)
            try fs.copyItem(at: sample, to: copy)
            let sampleDriver = MacOSAppDriver(app: app, work: scratch, results: results, pointerMenus: pointerMenus)
            driver = sampleDriver
            try sampleDriver.launch(executable, logFilename: "sample-help.log", denyOutboundIP: true)
            #if HOSTED_NATIVE_SAMPLE_ACCEPTANCE
            try sampleDriver.verifySampleHelp(nativeDownload: true)
            #else
            try sampleDriver.verifySampleHelp()
            #endif
            try sampleDriver.open(copy)
            try sampleDriver.selectView("WYSIWYG")
            try sampleDriver.insertFidelityPrefix()
            let edited = try Data(contentsOf: fixtures.appendingPathComponent("source-fidelity/installed.expected.md"))
            try macOSAppRequire(Data("Edited ".utf8) + expected == edited, "Unexpected edit fixture")
            try sampleDriver.saveEditedSample(copy, original: expected, expected: edited)
            guard let version = Bundle(url: app)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                  let source = ProcessInfo.processInfo.environment["GITHUB_SHA"] else {
                throw MacOSAppAcceptanceError("Missing installed sample Help provenance")
            }
            let archive = sample.deletingLastPathComponent().appendingPathComponent("MarkWriter-\(version)-samples.zip")
            let evidence = try MacOSSampleHelpReceipt(passed: true, version: version, source: source,
                fixtureSha256: macOSAppHash(expected), archiveSha256: macOSAppHash(Data(contentsOf: archive)))
            try writeMacOSAppJSON(evidence, to: results.appendingPathComponent("sample-help.json"))
        }
        #endif
        #if HOSTED_ARCHIVE_PREVIEW
        try step("sample-markdown-previews", ["Opened each extracted Markdown file in offline read-only Preview and checked its text and original bytes"],
                 ["sample-markdown-previews.json"]) {
            driver?.stop()
            let directory = results.deletingLastPathComponent().appendingPathComponent("sample-pack")
            let extensions = ["md", "markdown", "mdown", "mkd"]
            let inputs = try fs.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
                .filter { extensions.contains($0.pathExtension.lowercased()) }
                .sorted { $0.lastPathComponent < $1.lastPathComponent }
            try macOSAppRequire(!inputs.isEmpty, "The staged ZIP must contain Markdown")
            let scratch = work.appendingPathComponent("archive-previews", isDirectory: true)
            try fs.createDirectory(at: scratch, withIntermediateDirectories: false)
            let running = MacOSAppDriver(app: app, work: scratch, results: results, pointerMenus: pointerMenus)
            driver = running
            try running.launch(executable, logFilename: "sample-markdown-previews.log", denyOutboundIP: true)
            var observations: [[String: String]] = []
            for file in inputs {
                let before = try Data(contentsOf: file)
                guard let first = String(data: before, encoding: .utf8)?.split(whereSeparator: \.isNewline).first else {
                    throw MacOSAppAcceptanceError("Missing sample text in " + file.lastPathComponent)
                }
                let marker = first.hasPrefix("# ") ? String(first.dropFirst(2)) : String(first)
                try running.open(file)
                try running.verifyArchivePreview(containing: marker)
                try running.closeTab(file.lastPathComponent)
                try macOSAppRequire(Data(contentsOf: file) == before, "Preview changed " + file.lastPathComponent)
                observations.append(["filename": file.lastPathComponent, "renderedText": marker, "sha256": macOSAppHash(before)])
            }
            try writeMacOSAppJSON(observations, to: results.appendingPathComponent("sample-markdown-previews.json"))
        }
        #endif
        #if HOSTED_NATIVE_SAMPLE_ACCEPTANCE
        try step("sample-download", ["Used the exact installed native Help action and folder chooser with TLS delivery limited to loopback",
                                      "Checked saved ZIP bytes, replacement rejection and cancellation"], ["sample-download.json"]) {
            driver?.stop()
            let environment = ProcessInfo.processInfo.environment
            guard let version = Bundle(url: app)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                  let source = environment["GITHUB_SHA"], let scenario = environment["MARKWRITER_STAGED_SAMPLE_SCENARIO"],
                  let packageSha256 = receipt.packageSha256, let executableSha256 = receipt.executableSha256 else {
                throw MacOSAppAcceptanceError("Missing installed sample-download provenance")
            }
            let work = work.appendingPathComponent("native-samples", isDirectory: true)
            let chosen = work.appendingPathComponent("chosen-destination", isDirectory: true)
            try fs.createDirectory(at: chosen, withIntermediateDirectories: true)
            let name = "MarkWriter-\(version)-samples.zip"
            let staged = results.deletingLastPathComponent().appendingPathComponent("sample-pack/\(name)")
            let expected = try Data(contentsOf: staged)
            let saved = chosen.appendingPathComponent(name)
            let running = MacOSAppDriver(app: app, work: work, results: results, pointerMenus: pointerMenus)
            driver = running
            try running.launch(executable, logFilename: "native-samples.log", denyOutboundIP: true, allowLoopback: true)
            let scenarioPath = URL(fileURLWithPath: scenario)
            try running.chooseSampleLocation(nil)
            try running.waitForSampleStatus("cancelled")
            try "valid".write(to: scenarioPath, atomically: true, encoding: .utf8)
            try running.chooseSampleLocation(chosen)
            try running.waitForSampleStatus("Sample ZIP saved")
            try macOSAppRequire(Data(contentsOf: saved) == expected, "Saved ZIP differs from staged fixture")
            try "bad-checksum".write(to: scenarioPath, atomically: true, encoding: .utf8)
            try running.chooseSampleLocation(chosen)
            try running.sampleReplacement("Replace")
            try running.waitForSampleStatus("did not match")
            try macOSAppRequire(Data(contentsOf: saved) == expected, "Rejected replacement changed saved ZIP bytes")
            try "slow".write(to: scenarioPath, atomically: true, encoding: .utf8)
            try running.chooseSampleLocation(chosen)
            try running.sampleReplacement("Replace")
            try running.waitForSampleStatus("Downloading")
            try running.cancelActiveSample()
            try running.waitForSampleStatus("cancelled")
            let retained = try Data(contentsOf: saved)
            try macOSAppRequire(retained == expected && fs.contentsOfDirectory(atPath: chosen.path) == [name],
                                "Cancelled replacement changed the prior ZIP or left staging files")
            var cases = ["chooser-dismissed", "changed-destination", "checksum-failure-preserved-existing", "cancelled-preserved-existing"]
            let rejected = work.appendingPathComponent("rejected-sample-folder", isDirectory: true)
            try fs.createDirectory(at: rejected, withIntermediateDirectories: false)
            for (scenario, message) in [("unavailable", "unavailable on GitHub"), ("truncated", "ended before all bytes"),
                                        ("oversized", "size limit"), ("invalid-zip", "not a valid MarkWriter sample ZIP"),
                                        ("disconnect", "Could not reach GitHub"), ("slow", "timed out")] {
                try scenario.write(to: scenarioPath, atomically: true, encoding: .utf8)
                try running.chooseSampleLocation(rejected)
                try running.waitForSampleStatus(message)
                try macOSAppRequire(fs.contentsOfDirectory(atPath: rejected.path).isEmpty && Data(contentsOf: saved) == expected,
                                    "Failed sample transfer left a file or changed a prior download")
                cases.append(scenario == "slow" ? "timeout" : scenario)
            }
            running.stop()
            let offlineWork = work.appendingPathComponent("offline", isDirectory: true)
            try fs.createDirectory(at: offlineWork, withIntermediateDirectories: false)
            let offline = MacOSAppDriver(app: app, work: offlineWork, results: results, pointerMenus: pointerMenus)
            driver = offline
            try offline.launch(executable, logFilename: "native-samples-offline.log", denyOutboundIP: true)
            try offline.chooseSampleLocation(rejected)
            try offline.waitForSampleStatus("Could not reach GitHub")
            try macOSAppRequire(fs.contentsOfDirectory(atPath: rejected.path).isEmpty, "Offline transfer left a file")
            cases.append("offline-sandbox")
            let evidence = MacOSNativeSampleReceipt(passed: true, source: source, version: version,
                packageSha256: packageSha256, executableSha256: executableSha256,
                archiveSha256: macOSAppHash(expected), savedSha256: macOSAppHash(retained), cases: cases)
            try writeMacOSAppJSON(evidence, to: results.appendingPathComponent("sample-download.json"))
        }
        #endif
        #if HOSTED_EDITOR_GUTTERS
        try step("editor-line-numbers", ["Read and toggled the native View menu checkmark in an isolated profile",
                                         "Changed Source, Split and WYSIWYG while retaining the shared input bytes"],
                 ["editor-line-numbers.json", "line-numbers-source.json", "line-numbers-wysiwyg.json"]) {
            guard let source = ProcessInfo.processInfo.environment["GITHUB_SHA"],
                  let packageSha256 = receipt.packageSha256, let executableSha256 = receipt.executableSha256 else {
                throw MacOSAppAcceptanceError("Missing installed line number provenance")
            }
            driver?.stop()
            let scratch = work.appendingPathComponent("editor-gutters", isDirectory: true)
            try fs.createDirectory(at: scratch, withIntermediateDirectories: false)
            let input = try Data(contentsOf: fixtures.appendingPathComponent("editor-gutters/source.md"))
            let original = String(decoding: input, as: UTF8.self)
            try macOSAppRequire(original.hasSuffix("\n"), "Expected LF sample with final newline")
            let crlf = Data(original.dropLast().replacingOccurrences(of: "\n", with: "\r\n").utf8)
            let lfPath = scratch.appendingPathComponent("editor-gutters-lf.md")
            let crlfPath = scratch.appendingPathComponent("editor-gutters-crlf.md")
            try input.write(to: lfPath, options: .withoutOverwriting)
            try crlf.write(to: crlfPath, options: .withoutOverwriting)
            let running = MacOSAppDriver(app: app, work: scratch, results: results, pointerMenus: pointerMenus)
            driver = running
            try running.launch(executable, logFilename: "editor-line-numbers.log", denyOutboundIP: true)
            try running.open(lfPath)
            try running.selectView("Source")
            try running.expectLineNumbersMenu(checked: true)
            try running.snapshot("line-numbers-source.json")
            try running.menu("View", "Line Numbers")
            try running.expectLineNumbersMenu(checked: false)
            try running.selectView("Split")
            try running.expectLineNumbersMenu(checked: false)
            try running.selectView("WYSIWYG")
            try running.expectLineNumbersMenu(checked: false)
            try running.menu("View", "Line Numbers")
            try running.expectLineNumbersMenu(checked: true)
            try running.snapshot("line-numbers-wysiwyg.json")
            #if HOSTED_PREVIEW_GUTTERS
            try running.selectView("Preview")
            try running.expectLineNumbersMenu(checked: true)
            try running.snapshot("line-numbers-preview.json")
            try running.menu("View", "Line Numbers")
            try running.expectLineNumbersMenu(checked: false)
            try running.selectView("Split")
            try running.expectLineNumbersMenu(checked: false)
            try running.menu("View", "Line Numbers")
            try running.expectLineNumbersMenu(checked: true)
            let previewToggleVerified = true
            #else
            let previewToggleVerified = false
            #endif
            try running.closeTab(lfPath.lastPathComponent)
            try running.open(crlfPath)
            try running.selectView("Source")
            try running.expectLineNumbersMenu(checked: true)
            try running.closeTab(crlfPath.lastPathComponent)
            try macOSAppRequire(Data(contentsOf: lfPath) == input && Data(contentsOf: crlfPath) == crlf,
                                "View menu actions changed the exact LF or CRLF sample bytes")
            let installed = MacOSEditorLineNumbersReceipt(passed: true, source: source, packageSha256: packageSha256,
                executableSha256: executableSha256, fixtureSha256: macOSAppHash(input), crlfSha256: macOSAppHash(crlf),
                previewToggleVerified: previewToggleVerified)
            try writeMacOSAppJSON(installed, to: results.appendingPathComponent("editor-line-numbers.json"))
        }
        #endif
        receipt.passed = true
        try writeMacOSAppJSON(receipt, to: resultPath)
    } catch {
        receipt.failureCategory = (error as? MacOSAppAcceptanceError)?.category ?? "runtime"
        receipt.failureReason = error.localizedDescription
        if driver?.process.isRunning == true { try? driver?.snapshot("failure-accessibility.json") }
        try writeMacOSAppJSON(receipt, to: resultPath)
        throw error
    }
}

#if HOSTED_NATIVE_SAMPLE_ACCEPTANCE
private struct MacOSNativeSampleReceipt: Encodable {
    let passed: Bool
    let source: String
    let version: String
    let packageSha256: String
    let executableSha256: String
    let archiveSha256: String
    let savedSha256: String
    let cases: [String]
}
#endif

#if HOSTED_EDITOR_GUTTERS
private struct MacOSEditorLineNumbersReceipt: Encodable {
    let passed: Bool
    let source: String
    let packageSha256: String
    let executableSha256: String
    let fixtureSha256: String
    let crlfSha256: String
    let previewToggleVerified: Bool
}
#endif

#if HOSTED_BACKUP_ACCEPTANCE
private struct MacOSBackupReceipt: Encodable {
    struct Generation: Encodable {
        let state: String
        let sha256: String
    }

    struct Observation: Encodable {
        let phase: String
        let current: String
        let sha256: String
        let generations: [Generation]
    }

    let passed = true
    let platform = "darwin"
    let arch = "arm64"
    let surface = "ordinary installed app"
    let source: String?
    let executableSha256: String
    let packageSha256: String
    let observations: [Observation]
    let restoredSha256: String
}

private struct MacOSBackupRollbackReceipt: Encodable {
    let passed = true
    let platform = "darwin"
    let arch = "arm64"
    let surface = "ordinary installed apps with isolated profile copy"
    let source: String?
    let baselineVersion = "2.26.2"
    let baselinePackageSha256: String
    let baselineExecutableSha256: String
    let candidatePackageSha256: String
    let candidateExecutableSha256: String
    let originalSha256: String
    let restoredSha256: String
    let retainedGenerationSha256: [String]
    let olderAppOpenedBothWithExactBaselines = true
    let olderAppPreservedTrialGenerationBytes = true
    let candidateRediscoveredOriginalProfile = true
    let replacementAfterQuitSha256: String
}

private struct MacOSBackupProgress: Encodable {
    let phase: String
    let file: String
    let expectedSha256: String
    let diskSha256: String?
    let diskBytesBase64: String?
}

private struct MacOSBackupManifest: Decodable {
    struct Entry: Decodable {
        let file: String
        let sha256: String
    }

    let version: Int
    let path: String
    let generations: [Entry]
}

private func exerciseMacOSBackups(driver: inout MacOSAppDriver?, executable: URL,
                                  packageSha256: String, executableSha256: String) throws {
    guard let running = driver else { throw MacOSAppAcceptanceError("No running installed app") }
    let fs = FileManager.default
    let work = URL(fileURLWithPath: try macOSAppPhysicalPath(running.work), isDirectory: true)
    let original = work.appendingPathComponent("backup-original.md")
    let restored = work.appendingPathComponent("backup-restored.md")
    let profile = work.appendingPathComponent("profile", isDirectory: true)
    let historyKey = macOSAppHash(Data(original.path.utf8))
    let states = ["A": "", "B": "B ", "C": "C B ", "D": "D C B "]
        .mapValues { Data(($0 + "Backup A.\r\n\r\nGrüße  \r\nNo final newline").utf8) }
    var observations: [MacOSBackupReceipt.Observation] = []
    var progress: [MacOSBackupProgress] = []

    func recordProgress(_ phase: String, file: URL, expected: Data) throws {
        let sample: Data? = {
            guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
            defer { try? handle.close() }
            guard let bytes = try? handle.read(upToCount: 4097), bytes.count <= 4096 else { return nil }
            return bytes
        }()
        progress.append(MacOSBackupProgress(phase: phase, file: file.lastPathComponent,
            expectedSha256: macOSAppHash(expected), diskSha256: sample.map(macOSAppHash),
            diskBytesBase64: sample?.base64EncodedString()))
        try writeMacOSAppJSON(progress, to: running.results.appendingPathComponent("backup-progress.json"))
    }

    func save(_ phase: String, expected: Data) throws {
        try recordProgress("before-" + phase, file: original, expected: expected)
        do {
            try running.saveAndVerify(original, equals: expected)
        } catch {
            try? recordProgress("failed-" + phase, file: original, expected: expected)
            throw error
        }
        try recordProgress("after-" + phase, file: original, expected: expected)
    }

    func check(_ phase: String, _ current: String, _ retained: [String],
               from chosenProfile: URL? = nil, record: Bool = true) throws -> [URL] {
        try recordProgress("verify-" + phase, file: original, expected: states[current]!)
        let disk = try Data(contentsOf: original)
        try macOSAppRequire(disk == states[current], "Unexpected original bytes after \(phase)")
        let history = (chosenProfile ?? profile).appendingPathComponent("document-backups/\(historyKey)", isDirectory: true)
        let manifestPath = history.appendingPathComponent("history.json")
        var generationPaths = [URL]()
        var generations = [MacOSBackupReceipt.Generation]()
        if fs.fileExists(atPath: manifestPath.path) || !retained.isEmpty {
            let manifest = try JSONDecoder().decode(MacOSBackupManifest.self, from: Data(contentsOf: manifestPath))
            try macOSAppRequire(manifest.path == original.path && manifest.version == 1 &&
                                manifest.generations.count == retained.count, "Unexpected history owner or size after \(phase)")
            for (entry, state) in zip(manifest.generations, retained) {
                try macOSAppRequire(entry.file.hasSuffix(".md") && UUID(uuidString: String(entry.file.dropLast(3))) != nil,
                                    "Unexpected generation filename")
                let path = history.appendingPathComponent(entry.file)
                let values = try path.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
                try macOSAppRequire(values.isRegularFile == true && values.isSymbolicLink == false,
                                    "Retained generation is not a regular file")
                let bytes = try Data(contentsOf: path)
                try macOSAppRequire(bytes == states[state] && macOSAppHash(bytes) == entry.sha256,
                                    "Unexpected generation bytes for \(state) after \(phase)")
                generationPaths.append(path)
                generations.append(MacOSBackupReceipt.Generation(state: state, sha256: entry.sha256))
            }
        }
        if record {
            observations.append(MacOSBackupReceipt.Observation(phase: phase, current: current, sha256: macOSAppHash(disk),
                                                              generations: generations))
        }
        return generationPaths
    }

    func verifyBaseline(_ process: MacOSAppDriver, _ path: URL, _ expected: Data, from chosenProfile: URL? = nil) throws {
        let evidencePhase = chosenProfile.map { "baseline-" + $0.lastPathComponent } ?? "baseline"
        try recordProgress(evidencePhase, file: path, expected: expected)
        let workspace = (chosenProfile ?? profile).appendingPathComponent("workspace.json")
        let text = String(decoding: expected, as: UTF8.self)
        _ = try process.wait("persisted clean baseline for \(path.lastPathComponent)") {
            guard let data = try? Data(contentsOf: workspace),
                  let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let documents = value["documents"] as? [[String: Any]] else { return nil as Bool? }
            return documents.contains {
                $0["path"] as? String == path.path && $0["isDirty"] as? Bool == false &&
                    $0["savedContent"] as? String == text && $0["content"] as? String == text
            } ? true : nil
        }
    }

    try states["A"]!.write(to: original, options: .withoutOverwriting)
    try recordProgress("open", file: original, expected: states["A"]!)
    try running.open(original)
    try running.selectView("Split")
    _ = try check("opened", "A", [])
    var intro = "Backup A."
    for (current, retained) in [("B", ["A"]), ("C", ["B", "A"]), ("D", ["C", "B"])] {
        let previous = intro
        intro = current + " " + previous
        try recordProgress("edit-" + current, file: original, expected: states[retained[0]]!)
        try running.replaceBackupIntroduction(previous, with: intro)
        try save("save-" + current, expected: states[current]!)
        try verifyBaseline(running, original, states[current]!)
        _ = try check("save-" + current, current, retained)
    }
    try save("repeat-D", expected: states["D"]!)
    let generations = try check("repeat-D", "D", ["C", "B"])
    try fs.copyItem(at: generations[1], to: restored)
    let older = try Data(contentsOf: restored)
    try macOSAppRequire(older == states["B"], "Restored bytes differ from the selected generation")
    try running.quitForBackupRestart()
    let restarted = MacOSAppDriver(app: running.app, work: work, results: running.results,
                                  pointerMenus: running.pointerMenus)
    driver = restarted
    try restarted.launch(executable, usingExistingProfile: profile, logFilename: "backup-restart.log")
    _ = try check("restarted", "D", ["C", "B"])
    try restarted.open(restored)
    try verifyBaseline(restarted, restored, older)
    _ = try check("restored-copy-opened", "D", ["C", "B"])
    let environment = ProcessInfo.processInfo.environment
    if let baselineAppPath = environment["MARKWRITER_BACKUP_BASELINE_APP"] {
        guard let baselineSHA = environment["MARKWRITER_BACKUP_BASELINE_SHA256"] else {
            throw MacOSAppAcceptanceError("Missing verified rollback package digest")
        }
        let baselineApp = URL(fileURLWithPath: baselineAppPath).resolvingSymlinksInPath()
        let baselineExecutable = baselineApp.appendingPathComponent("Contents/MacOS/markwriter")
        let baselineExecutableSHA = try macOSAppHash(Data(contentsOf: baselineExecutable))
        // The older build uses a trial copy. Preserve the in-place candidate
        // profile and any file identity recorded for its original generations.
        try restarted.quitForBackupRestart()
        let trial = work.appendingPathComponent("rollback-trial-profile", isDirectory: true)
        try fs.copyItem(at: profile, to: trial)
        let olderBuild = MacOSAppDriver(app: baselineApp, work: work, results: running.results, pointerMenus: running.pointerMenus)
        driver = olderBuild
        try olderBuild.launch(baselineExecutable, usingExistingProfile: trial, logFilename: "backup-downgrade.log")
        for (path, expected) in [(original, states["D"]!), (restored, older)] {
            try olderBuild.open(path)
            try verifyBaseline(olderBuild, path, expected, from: trial)
            try macOSAppRequire(Data(contentsOf: path) == expected, "The older build changed the fixture bytes")
        }
        try olderBuild.quitForBackupRestart()
        _ = try check("older build quit", "D", ["C", "B"], from: trial, record: false)

        let returned = MacOSAppDriver(app: running.app, work: work, results: running.results, pointerMenus: running.pointerMenus)
        driver = returned
        try returned.launch(executable, usingExistingProfile: profile, logFilename: "backup-return.log")
        for (path, expected) in [(original, states["D"]!), (restored, older)] {
            try returned.open(path)
            try verifyBaseline(returned, path, expected)
            try macOSAppRequire(Data(contentsOf: path) == expected, "The returned build changed the fixture bytes")
        }
        _ = try check("candidate returned", "D", ["C", "B"], record: false)
        // Close the owned tab before a clean quit so the subsequent Open
        // explicitly establishes the new saved baseline after replacement.
        try returned.selectTab(original.lastPathComponent)
        try returned.closeTab(original.lastPathComponent)
        try returned.quitForBackupRestart()
        let preserved = work.appendingPathComponent("backup-preserved-D.md")
        try fs.copyItem(at: original, to: preserved)
        try older.write(to: original, options: .atomic)
        let reopened = MacOSAppDriver(app: running.app, work: work, results: running.results, pointerMenus: running.pointerMenus)
        driver = reopened
        try reopened.launch(executable, usingExistingProfile: profile, logFilename: "backup-offline-restore.log")
        try reopened.open(original)
        try verifyBaseline(reopened, original, older)
        _ = try check("original replaced while stopped", "B", ["C", "B"], record: false)
        try macOSAppRequire(Data(contentsOf: preserved) == states["D"], "Original D was not preserved before replacement")
        try reopened.quitForBackupRestart()
        let rollback = MacOSBackupRollbackReceipt(source: environment["GITHUB_SHA"],
            baselinePackageSha256: baselineSHA, baselineExecutableSha256: baselineExecutableSHA,
            candidatePackageSha256: packageSha256, candidateExecutableSha256: executableSha256,
            originalSha256: macOSAppHash(states["D"]!), restoredSha256: macOSAppHash(older),
            retainedGenerationSha256: ["C", "B"].map { macOSAppHash(states[$0]!) },
            replacementAfterQuitSha256: macOSAppHash(older))
        try writeMacOSAppJSON(rollback, to: running.results.appendingPathComponent("backup-profile-rollback.json"))
    }
    let receipt = MacOSBackupReceipt(source: environment["GITHUB_SHA"],
                                     executableSha256: executableSha256, packageSha256: packageSha256,
                                     observations: observations, restoredSha256: macOSAppHash(older))
    try writeMacOSAppJSON(receipt, to: running.results.appendingPathComponent("backup-generations.json"))
}
#endif

#if HOSTED_MIXED_FENCE_ACCEPTANCE
private struct MacOSMixedFenceReceipt: Encodable {
    let passed = true
    let platform = "darwin"
    let arch = "arm64"
    let source: String?
    let packageSha256: String
    let executableSha256: String
    let baselineVersion: String
    let baselinePackageSha256: String
    let baselineExecutableSha256: String
    let fixtureSha256: String
    let recoveredSha256: String
    let savedSha256: String
    let enabledExport: String
    let disabledExport: String
    let globalOffExport: String?
    let rollbackDocumentId: String
    let rollbackPreservedDetectionOff: Bool
    let rollbackVerifiedDetectionOffInSettings: Bool
    let rollbackSavedKnownPreference: Bool
    let rollbackPreservedLineNumbersDefault: Bool
}

private func exerciseMacOSMixedFences(driver: inout MacOSAppDriver?, app: URL, executable: URL, fixtures: URL,
                                     work: URL, results: URL, packageSha256: String, executableSha256: String,
                                     pointerMenus: Bool) throws {
    let fs = FileManager.default
    let environment = ProcessInfo.processInfo.environment
    let label = "Detect language in unlabeled code fences"
    let preference = "detectUnlabeledCodeFences"
    guard let baselinePath = environment["MARKWRITER_MIXED_FENCE_BASELINE_APP"],
          let baselinePackageSha256 = environment["MARKWRITER_MIXED_FENCE_BASELINE_SHA256"] else {
        throw MacOSAppAcceptanceError("A verified public baseline is required for the installed rollback")
    }
    let baselineApp = URL(fileURLWithPath: baselinePath).resolvingSymlinksInPath()
    guard let baselineVersion = Bundle(url: baselineApp)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
          ["2.28.3", "2.29.3", "2.30.2", "2.31.9", "2.32.3", "2.33.3", "2.34.0", "2.35.10", "2.36.16", "2.37.1", "2.38.1", "2.39.1", "2.40.2"].contains(baselineVersion) else {
        throw MacOSAppAcceptanceError("Unexpected public baseline version for the installed rollback")
    }
    let baselineSupportsDetection = baselineVersion != "2.28.3"
    let saveDuringRollback = ["2.30.2", "2.31.9", "2.32.3", "2.33.3", "2.34.0", "2.35.10", "2.36.16", "2.37.1", "2.38.1", "2.39.1", "2.40.2"].contains(baselineVersion)
    let baselineExecutable = baselineApp.appendingPathComponent("Contents/MacOS/markwriter")
    let baselineExecutableSha256 = try macOSAppHash(Data(contentsOf: baselineExecutable, options: .mappedIfSafe))
    let scratch = work.appendingPathComponent("mixed-fence-journey", isDirectory: true)
    try fs.createDirectory(at: scratch, withIntermediateDirectories: false)
    let journey = URL(fileURLWithPath: try macOSAppPhysicalPath(scratch), isDirectory: true)
    let profile = journey.appendingPathComponent("profile", isDirectory: true)
    let file = journey.appendingPathComponent("mixed-fences-crlf.md")
    let mixed = try String(contentsOf: fixtures.appendingPathComponent("mixed-fences/mixed.md"), encoding: .utf8)
    let technical = try String(contentsOf: fixtures.appendingPathComponent("mixed-fences/explicit.md"), encoding: .utf8)
    let fixture = mixed + "\n\n" + technical.trimmingCharacters(in: .newlines)
    guard let firstLine = fixture.split(separator: "\n").first, firstLine.hasPrefix("# ") else {
        throw MacOSAppAcceptanceError("The mixed fixture must begin with its document title")
    }
    let title = String(firstLine.dropFirst(2))
    let editedTitle = "Recovered " + title
    let original = fixture.replacingOccurrences(of: "\n", with: "\r\n")
    let edited = original.replacingOccurrences(of: "# " + title, with: "# " + editedTitle)
    try macOSAppRequire(original != edited && !fixture.hasSuffix("\n"), "Mixed fixture must include the title and omit its final newline")
    try Data(original.utf8).write(to: file, options: .withoutOverwriting)
    let filePath = try macOSAppPhysicalPath(file)

    func config(_ path: URL) throws -> [String: Any] {
        let bytes = try Data(contentsOf: path.appendingPathComponent("preferences.json"))
        let value = try JSONSerialization.jsonObject(with: bytes) as? [String: Any]
        return value?["config"] as? [String: Any] ?? [:]
    }
    var documentId: String?
    func verifyWorkspace(_ running: MacOSAppDriver, profile: URL, phase: String, draft: String,
                         saved: String? = nil) throws {
        let expectedDraft = Data(draft.utf8)
        let expectedSaved = Data((saved ?? original).utf8)
        var checkpoint: Data?
        defer {
            if let checkpoint {
                try? checkpoint.write(to: results.appendingPathComponent("mixed-workspace-\(phase).json"), options: .atomic)
            }
        }
        let owner: String = try running.wait("exact mixed workspace draft and disk baseline after \(phase)") {
            guard let bytes = try? Data(contentsOf: profile.appendingPathComponent("workspace.json")),
                  bytes.count <= 32 * 1024 else { return nil }
            checkpoint = bytes
            guard let value = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                  let documents = value["documents"] as? [[String: Any]] else { return nil }
            let owned = documents.filter { $0["path"] as? String == filePath }
            guard owned.count == 1, let document = owned.first,
                  let owner = document["id"] as? String, !owner.isEmpty,
                  value["activeId"] as? String == owner,
                  document["isDirty"] as? Bool == (expectedDraft != expectedSaved),
                  let draft = document["content"] as? String, Data(draft.utf8) == expectedDraft,
                  let saved = document["savedContent"] as? String, Data(saved.utf8) == expectedSaved else { return nil }
            return owner
        }
        try macOSAppRequire(documentId == nil || documentId == owner, "Mixed-fence document owner changed after \(phase)")
        documentId = owner
        try macOSAppRequire(Data(contentsOf: file) == expectedSaved, "Mixed-fence disk bytes changed after \(phase)")
    }
    func codeBlock(_ html: String, after id: String) throws -> (colored: Bool, text: String) {
        let pattern = "<h2(?:\\s[^>]*)?>" + id + "</h2>\\s*<pre(?:\\s[^>]*)?><code(?:\\s[^>]*)?>([\\s\\S]*?)</code></pre>"
        let expression = try NSRegularExpression(pattern: pattern)
        guard let match = expression.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let range = Range(match.range(at: 1), in: html) else {
            throw MacOSAppAcceptanceError("Export lost the mixed-fence case \(id)")
        }
        let code = String(html[range])
        var text = code.replacingOccurrences(of: "</?span(?: [^>]*)?>", with: "", options: .regularExpression)
        for (entity, character) in [("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&amp;", "&")] {
            text = text.replacingOccurrences(of: entity, with: character)
        }
        let fence = try NSRegularExpression(pattern: "(?m)^## " + id + "\n\n```[^\n]*\n([\\s\\S]*?)^```$")
        guard let fixtureMatch = fence.firstMatch(in: fixture, range: NSRange(fixture.startIndex..., in: fixture)),
              let fixtureRange = Range(fixtureMatch.range(at: 1), in: fixture) else {
            throw MacOSAppAcceptanceError("The source fixture lost code for \(id)")
        }
        try macOSAppRequire(text.utf8.elementsEqual(fixture[fixtureRange].utf8), "Export changed fixture code for \(id)")
        return (code.contains("class=\"hljs-"), text)
    }
    func export(_ running: MacOSAppDriver, phase: String, automatic: Bool,
                explicit: Bool = true) throws -> (digest: String, text: [String]) {
        let output = try running.exportHTML()
        let bytes = try Data(contentsOf: output)
        let html = String(decoding: bytes, as: UTF8.self)
        let docker = try codeBlock(html, after: "late-dockerfile")
        let python = try codeBlock(html, after: "alias-python")
        try macOSAppRequire(docker.colored == automatic && python.colored == explicit,
                            "Export did not honor both syntax highlighting settings")
        try macOSAppRequire(html.contains("href=\"https://example.com/\"") && !html.contains("<script"),
                            "Offline mixed-fence export lost the active link or contains executable markup")
        try fs.moveItem(at: output, to: results.appendingPathComponent("mixed-fence-\(phase).html"))
        return (macOSAppHash(bytes), [docker.text, python.text])
    }

    let running = MacOSAppDriver(app: app, work: journey, results: results, pointerMenus: pointerMenus)
    driver = running
    try running.launch(executable, logFilename: "mixed-fence-candidate.log")
    try running.open(file)
    try verifyWorkspace(running, profile: profile, phase: "opened", draft: original)
    try macOSAppRequire(config(profile)[preference] == nil, "The initial test profile is expected to predate the new preference")
    try running.setSettingsCheckbox(label, from: true, action: "Cancel")
    for mode in ["WYSIWYG", "Preview", "Split"] { try running.verifyMixedFenceView(mode, containing: title) }
    let enabled = try export(running, phase: "enabled", automatic: true)
    try running.setSettingsCheckbox(label, from: true, action: "Apply")
    _ = try running.wait("native preference stores disabled detection") {
        try config(profile)[preference] as? Bool == false ? true : nil
    }
    let disabled = try export(running, phase: "disabled", automatic: false)
    try macOSAppRequire(enabled.text == disabled.text, "Highlighting changed exported code text")
    var globalOffExport: String?
    if baselineSupportsDetection {
        try running.menu("View", "Syntax highlighting")
        _ = try running.wait("global syntax highlighting off") {
            try config(profile)["syntaxHighlighting"] as? Bool == false ? true : nil
        }
        let globalOff = try export(running, phase: "global-off", automatic: false, explicit: false)
        try macOSAppRequire(enabled.text == globalOff.text, "Disabling all highlighting changed exported code text")
        globalOffExport = globalOff.digest
        try running.menu("View", "Syntax highlighting")
        _ = try running.wait("global syntax highlighting restored with detection still off") {
            let restored = try config(profile)
            return restored["syntaxHighlighting"] as? Bool == true && restored[preference] as? Bool == false ? true : nil
        }
    }
    #if HOSTED_PREVIEW_GUTTERS
    let lineNumbersLabel = "Show line numbers by default"
    let lineNumbersKey = "defaultLineNumbers"
    try running.selectView("Split")
    try running.expectLineNumbersMenu(checked: true)
    try running.setSettingsCheckbox(lineNumbersLabel, from: true, action: "Cancel")
    try running.expectLineNumbersMenu(checked: true)
    try running.setSettingsCheckbox(lineNumbersLabel, from: true, action: "Apply")
    try running.expectLineNumbersMenu(checked: false)
    _ = try running.wait("candidate saves the profile line-number default") {
        try config(profile)[lineNumbersKey] as? Bool == false ? true : nil
    }
    #endif
    try running.saveAndVerify(file, equals: Data(original.utf8))
    try running.replaceBackupIntroduction(title, with: editedTitle)
    try verifyWorkspace(running, profile: profile, phase: "candidate-draft", draft: edited)
    running.stopAfterRecoverySnapshot()

    // Run both versions on the same trial copy and keep the original candidate profile available.
    let trial = journey.appendingPathComponent("rollback-trial", isDirectory: true)
    try fs.copyItem(at: profile, to: trial)
    let older = MacOSAppDriver(app: baselineApp, work: journey, results: results, pointerMenus: pointerMenus)
    driver = older
    try older.launch(baselineExecutable, usingExistingProfile: trial, logFilename: "mixed-fence-baseline.log")
    try older.verifyMixedFenceView("Split", containing: editedTitle)
    try verifyWorkspace(older, profile: trial, phase: "baseline-opened", draft: edited)
    #if HOSTED_PREVIEW_GUTTERS
    try older.expectLineNumbersMenu(checked: !["2.33.3", "2.34.0", "2.35.10", "2.36.16", "2.37.1", "2.38.1", "2.39.1", "2.40.2"].contains(baselineVersion))
    try macOSAppRequire(config(trial)[lineNumbersKey] as? Bool == false, "The rollback profile must keep the saved default")
    #endif
    if baselineSupportsDetection {
        try older.setSettingsCheckbox(label, from: false, action: "Cancel")
    }
    let checkedTitle = "Verified " + editedTitle
    try older.replaceBackupIntroduction(editedTitle, with: checkedTitle)
    try verifyWorkspace(older, profile: trial, phase: "baseline-edit",
                        draft: edited.replacingOccurrences(of: editedTitle, with: checkedTitle))
    try older.menu("Edit", "Undo")
    try verifyWorkspace(older, profile: trial, phase: "baseline-undo", draft: edited)
    try older.setSettingsCheckbox("Wrap source lines", from: true, action: "Apply")
    _ = try older.wait("v\(baselineVersion) writes the adjusted supported preference") {
        try config(trial)["wordWrap"] as? Bool == false ? true : nil
    }
    try macOSAppRequire(config(trial)[preference] as? Bool == false, "v\(baselineVersion) did not preserve the detection opt-out")
    #if HOSTED_PREVIEW_GUTTERS
    try macOSAppRequire(config(trial)[lineNumbersKey] as? Bool == false, "The public baseline rewrote the saved line-number default")
    #endif
    if saveDuringRollback {
        try older.saveAndVerify(file, equals: Data(edited.utf8))
        try verifyWorkspace(older, profile: trial, phase: "baseline-saved", draft: edited, saved: edited)
    }
    older.stopAfterRecoverySnapshot()

    let returned = MacOSAppDriver(app: app, work: journey, results: results, pointerMenus: pointerMenus)
    driver = returned
    try returned.launch(executable, usingExistingProfile: trial, logFilename: "mixed-fence-return.log")
    try returned.verifyMixedFenceView("WYSIWYG", containing: editedTitle)
    try verifyWorkspace(returned, profile: trial, phase: "candidate-return", draft: edited,
                        saved: saveDuringRollback ? edited : nil)
    try returned.setSettingsCheckbox(label, from: false, action: "Cancel")
    try returned.setSettingsCheckbox("Wrap source lines", from: false, action: "Cancel")
    #if HOSTED_PREVIEW_GUTTERS
    try returned.expectLineNumbersMenu(checked: false)
    try returned.setSettingsCheckbox(lineNumbersLabel, from: false, action: "Cancel")
    let rollbackPreservedLineNumbersDefault = true
    #else
    let rollbackPreservedLineNumbersDefault = false
    #endif
    try returned.saveAndVerify(file, equals: Data(edited.utf8))
    try verifyWorkspace(returned, profile: trial, phase: "candidate-saved", draft: edited, saved: edited)
    let saved = try Data(contentsOf: file)
    try returned.quitForBackupRestart()
    guard let documentId else { throw MacOSAppAcceptanceError("Missing verified rollback document owner") }
    let receipt = MacOSMixedFenceReceipt(source: environment["GITHUB_SHA"], packageSha256: packageSha256,
        executableSha256: executableSha256, baselineVersion: baselineVersion, baselinePackageSha256: baselinePackageSha256,
        baselineExecutableSha256: baselineExecutableSha256, fixtureSha256: macOSAppHash(Data(original.utf8)),
        recoveredSha256: macOSAppHash(Data(edited.utf8)), savedSha256: macOSAppHash(saved), enabledExport: enabled.digest,
        disabledExport: disabled.digest, globalOffExport: globalOffExport, rollbackDocumentId: documentId,
        rollbackPreservedDetectionOff: true, rollbackVerifiedDetectionOffInSettings: baselineSupportsDetection,
        rollbackSavedKnownPreference: true, rollbackPreservedLineNumbersDefault: rollbackPreservedLineNumbersDefault)
    try writeMacOSAppJSON(receipt, to: results.appendingPathComponent("mixed-fence-evidence.json"))
}
#endif

private func elapsed(since start: TimeInterval) -> Int {
    Int((ProcessInfo.processInfo.systemUptime - start) * 1_000)
}
