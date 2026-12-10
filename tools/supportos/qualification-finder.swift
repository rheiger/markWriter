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

private func finderElement(_ node: AXUIElement, _ key: String) -> AXUIElement? {
    guard let value = finderAttribute(node, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return unsafeDowncast(value, to: AXUIElement.self)
}

private func finderChildren(_ node: AXUIElement) -> [AXUIElement] {
    finderAttribute(node, kAXChildrenAttribute) as? [AXUIElement] ?? []
}

private func finderDescendants(_ node: AXUIElement, depth: Int) -> [AXUIElement] {
    guard depth > 0 else { return [node] }
    return [node] + finderChildren(node).flatMap { finderDescendants($0, depth: depth - 1) }
}

private func finderSelectedFixture(in window: AXUIElement, file: URL) -> Bool {
    let lists = finderDescendants(window, depth: 6).filter {
        [kAXOutlineRole, kAXTableRole].contains(finderAttribute($0, kAXRoleAttribute) as? String ?? "")
    }
    let names = [file.lastPathComponent, file.deletingPathExtension().lastPathComponent]
    return lists.contains { list in
        let selected = finderAttribute(list, kAXSelectedRowsAttribute) as? [AXUIElement] ?? []
        guard selected.count == 1 else { return false }
        let row = finderDescendants(selected[0], depth: 3)
        let urls = row.compactMap { finderAttribute($0, kAXURLAttribute) as? URL }.filter(\.isFileURL)
        if !urls.isEmpty {
            return urls.allSatisfy { $0.resolvingSymlinksInPath().path == file.resolvingSymlinksInPath().path }
        }
        return row.contains { element in
            [kAXTitleAttribute, kAXValueAttribute].contains { key in
                (finderAttribute(element, key) as? String).map(names.contains) == true
            }
        }
    }
}

@MainActor
private func finderTree(_ node: AXUIElement, recordingGeometry: Bool = false) -> [String: Any] {
    var count = 0
    func visit(_ element: AXUIElement, depth: Int) -> [String: Any] {
        count += 1
        var output: [String: Any] = [:]
        for attribute in [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
            if let value = finderAttribute(element, attribute) as? String { output[attribute] = String(value.prefix(180_000)) }
        }
        if recordingGeometry && (depth == 0 || output[kAXRoleAttribute] as? String == kAXScrollAreaRole ||
            output[kAXRoleAttribute] as? String == kAXListRole || output[kAXSubroleAttribute] as? String == "AXSharedDocumentContainer"),
           let r = finderBounds(element) {
            output["bounds"] = [r.minX, r.minY, r.width, r.height]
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

// PDFKit exposes a native page tree. Gutter numbers are separate text runs and
// a wrapped URL may be split between two runs in the same source line.
private func verifyFinderPDF(_ document: [String: Any], fixture: FinderFixture) throws -> [String] {
    let pages = finderNodes(document).filter { $0[kAXRoleAttribute] as? String == "AXPage" }
    try supportOSRequire(!pages.isEmpty, "Finder PDF has no accessible pages")
    let lines = pages.flatMap { page in
        finderNodes(page).filter { $0[kAXRoleAttribute] as? String == kAXStaticTextRole }
            .compactMap { $0[kAXValueAttribute] as? String }
            .flatMap { $0.components(separatedBy: .newlines) }
    }
    let body = lines.prefix { $0 != "Diagram source" }
    let captions: Set<String> = ["PlantUML diagram", "Mermaid diagram", "DOT diagram", "DBML diagram"]
    try supportOSRequire(body.filter(captions.contains) == fixture.images, "Finder PDF diagram captions differ from the expected order")
    // The rejected fences in these fixtures are all PlantUML. Only consider the
    // document body. Successfully rendered diagrams also have source in the appendix.
    let visible = body.joined(separator: "\n")
    let re = try NSRegularExpression(pattern: #"(?ms)^@startuml$.*?^@enduml$"#)
    let blocks = re.matches(in: visible, range: NSRange(visible.startIndex..., in: visible)).compactMap {
        Range($0.range, in: visible).map { String(visible[$0]) }
    }
    let expected = Array(fixture.fences().suffix(fixture.fallbackCount))
    try supportOSRequire(blocks.count == expected.count, "Finder PDF fallback fence count differs")
    return try zip(blocks, expected).map { block, source in
        // Every original line must end on a visual line boundary. PDFKit may
        // add breaks inside an original line. Empty and numeric-only lines are content.
        let visual = block.components(separatedBy: "\n")
        let original = source.hasSuffix("\n") ? String(source.dropLast()) : source
        var index = 0
        var reconstructed: [String] = []
        for line in original.components(separatedBy: "\n") {
            try supportOSRequire(index < visual.count, "Finder PDF is missing a source line")
            var value = visual[index]
            index += 1
            while !value.isEmpty && value != line && line.hasPrefix(value) && index < visual.count {
                try supportOSRequire(!visual[index].isEmpty, "Finder PDF inserted a blank source line")
                value += visual[index]
                index += 1
            }
            try supportOSRequire(value == line, "Finder PDF changed a source line or its boundary")
            reconstructed.append(value)
        }
        try supportOSRequire(index == visual.count, "Finder PDF has extra source lines")
        let text = reconstructed.joined(separator: "\n") + (source.hasSuffix("\n") ? "\n" : "")
        return supportOSHex(SHA256.hash(data: Data(text.utf8)))
    }
}

private func verifyFinderPDFDiagram(_ screenshot: URL, viewport: FinderPDFViewport, fixture: FinderFixture, filename: String, jobID: String, capture: SupportOSCaptureMode) throws {
    guard fixture.images.first == "PlantUML diagram", let source = fixture.fences().first else { return }
    let components = source.components(separatedBy: .newlines)
        .filter { $0.hasPrefix("component ") }.map { String($0.dropFirst("component ".count)) }
    guard let data = try? Data(contentsOf: screenshot), let input = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(input, 0, nil) else { throw SupportOSError("Could not decode Finder window") }
    let crop = try viewport.pixelCrop(imageWidth: image.width, imageHeight: image.height)
    guard let pane = image.cropping(to: crop),
          let png = NSBitmapImageRep(cgImage: pane).representation(using: .png, properties: [:]) else {
        throw SupportOSError("Could not encode Finder PDF viewport")
    }
    let directory = screenshot.deletingLastPathComponent()
    let target = directory.appendingPathComponent("pdf-viewport.png")
    try png.write(to: target, options: .atomic)
    func xywh(_ r: CGRect) -> [CGFloat] { [r.minX, r.minY, r.width, r.height] }
    try supportOSJSON(["schemaVersion": 1, "jobId": jobID, "fixture": filename, "fixtureSha256": supportOSHex(SHA256.hash(data: Data(fixture.markdown.utf8))),
                       "windowBounds": xywh(viewport.window), "viewportBounds": xywh(viewport.viewport), "cropPixels": xywh(crop),
                       "windowSha256": supportOSHex(SHA256.hash(data: data)), "viewportSha256": supportOSHex(SHA256.hash(data: png))],
                      to: directory.appendingPathComponent("pdf-viewport.json"))
    try Data(fixture.markdown.utf8).write(to: directory.appendingPathComponent("pdf-fixture.md"), options: .withoutOverwriting)
    if capture == .guest { try FinderDiagramOCR.verify(components, in: target) }
}

private func verifyFinderTree(_ root: [String: Any], filename: String, fixture: FinderFixture) throws -> [String] {
    try supportOSRequire(root[kAXRoleAttribute] as? String == kAXWindowRole, "Expected the Finder Quick Look window")
    let rootChildren = root["children"] as? [[String: Any]] ?? []
    let captions = rootChildren.filter {
        $0[kAXRoleAttribute] as? String == kAXStaticTextRole &&
        ($0[kAXValueAttribute] as? String ?? $0[kAXTitleAttribute] as? String) == filename
    }
    try supportOSRequire(captions.count == 1, "Finder Quick Look does not uniquely identify the selected fresh fixture")
    let documents = finderNodes(root).filter { $0[kAXSubroleAttribute] as? String == "AXSharedDocumentContainer" }
    if let document = documents.first {
        try supportOSRequire(documents.count == 1, "Expected one Finder PDF document")
        return try verifyFinderPDF(document, fixture: fixture)
    }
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
private func finderKey(_ key: CGKeyCode, finder: NSRunningApplication, flags: CGEventFlags = []) throws {
    try supportOSRequire(NSWorkspace.shared.frontmostApplication?.processIdentifier == finder.processIdentifier,
                         "Finder is not in the foreground")
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: false) else {
        throw SupportOSError("Could not create Finder keyboard event")
    }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

@MainActor
private func openFinderFolder(_ folder: URL, application: AXUIElement,
                              finder: NSRunningApplication) async throws -> AXUIElement {
    guard let existingWindows = finderAttribute(application, kAXWindowsAttribute) as? [AXUIElement] else {
        throw SupportOSError("Could not identify existing Finder windows before opening the job folder")
    }
    try supportOSRequire(NSWorkspace.shared.open(folder), "Could not open the job-owned Finder folder")
    let focusDeadline = ProcessInfo.processInfo.systemUptime + 5
    while ProcessInfo.processInfo.systemUptime < focusDeadline {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == finder.processIdentifier,
           let window = finderElement(application, kAXFocusedWindowAttribute),
           finderAttribute(window, kAXTitleAttribute) as? String == folder.lastPathComponent {
            try supportOSRequire(!existingWindows.contains(where: { CFEqual($0, window) }),
                                 "Finder reused an existing window for the job folder")
            return window
        }
        try await Task.sleep(for: .milliseconds(50))
    }
    let current = finderAttribute(application, kAXWindowsAttribute) as? [AXUIElement] ?? []
    let opened = current.filter { candidate in
        finderAttribute(candidate, kAXTitleAttribute) as? String == folder.lastPathComponent &&
        !existingWindows.contains { CFEqual($0, candidate) }
    }
    if opened.count == 1 {
        try closeFinderFolder(opened[0], application: application, title: folder.lastPathComponent)
    }
    throw SupportOSError("Could not focus the job-owned Finder window")
}

@MainActor
private func configureFinderFolder(_ window: AXUIElement, application: AXUIElement,
                                   finder: NSRunningApplication) async throws {
    guard let bar = finderElement(application, kAXMenuBarAttribute),
          let view = finderChildren(bar).first(where: { finderAttribute($0, kAXTitleAttribute) as? String == "View" }),
          let focused = finderElement(application, kAXFocusedWindowAttribute), CFEqual(focused, window) else {
        throw SupportOSError("Could not access the job window's Finder View menu")
    }
    // Use Finder's window-scoped View controls in the empty synthetic folder.
    // Column view can ask the provider for a preview when a file is selected.
    try finderKey(19, finder: finder, flags: .maskCommand)  // Command-2: as List
    try await Task.sleep(for: .milliseconds(200))
    var viewState = "View items not exposed"
    for check in 0...1 {
        try supportOSRequire(AXUIElementPerformAction(view, kAXPressAction as CFString) == .success,
                             "Could not open the job window's Finder View menu")
        var menuOpen = true
        defer { if menuOpen { try? finderKey(53, finder: finder) } }
        let viewDeadline = ProcessInfo.processInfo.systemUptime + 3
        while ProcessInfo.processInfo.systemUptime < viewDeadline {
            let items = finderChildren(view).flatMap(finderChildren)
            let list = items.first { finderAttribute($0, kAXTitleAttribute) as? String == "as List" }
            let mark = list.flatMap { finderAttribute($0, kAXMenuItemMarkCharAttribute) as? String }
            let show = items.contains { finderAttribute($0, kAXTitleAttribute) as? String == "Show Preview" }
            let hide = items.first { finderAttribute($0, kAXTitleAttribute) as? String == "Hide Preview" }
            viewState = "list item present: \(list != nil), list marked: \(mark?.isEmpty == false), " +
                "Show Preview: \(show), Hide Preview: \(hide != nil)"
            if mark?.isEmpty == false {
                if show {
                    try finderKey(53, finder: finder)
                    menuOpen = false
                    return
                }
                if check == 0, let hide {
                    try supportOSRequire(AXUIElementPerformAction(hide, kAXPressAction as CFString) == .success,
                                         "Could not hide the job window's Finder preview pane")
                    menuOpen = false
                    break
                }
            }
            try await Task.sleep(for: .milliseconds(50))
        }
        guard !menuOpen else { break }
        try await Task.sleep(for: .milliseconds(200))
    }
    throw SupportOSError("Could not verify the job window's Finder List view with the preview pane hidden (" + viewState + ")")
}

private func ownsFinderPreview(_ preview: AXUIElement, filename: String) -> Bool {
    finderChildren(preview).filter {
        finderAttribute($0, kAXRoleAttribute) as? String == kAXStaticTextRole &&
        (finderAttribute($0, kAXValueAttribute) as? String ??
         finderAttribute($0, kAXTitleAttribute) as? String) == filename
    }.count == 1
}

@MainActor
private func closeFinderPreview(_ application: AXUIElement, finder: NSRunningApplication,
                                filename: String, sourceWindow: AXUIElement,
                                verifiedWindow: AXUIElement? = nil, evidence: URL? = nil) throws {
    let began = ProcessInfo.processInfo.systemUptime
    let deadline = began + 4
    var ownedWindow = verifiedWindow
    var actionTime: TimeInterval?
    var absentSince: TimeInterval?
    var attemptedButton = false
    var sentEscape = false
    var confirmed = false
    var actions: [[String: Any]] = []
    func record(_ absent: Bool) throws {
        if let evidence {
            try supportOSJSON(["fixture": filename, "hadVerifiedWindow": verifiedWindow != nil,
                               "actions": actions, "confirmedAbsent": absent], to: evidence)
        }
    }
    defer { if !confirmed { try? record(false) } }
    while ProcessInfo.processInfo.systemUptime < deadline {
        let now = ProcessInfo.processInfo.systemUptime
        if let windows = finderAttribute(application, kAXWindowsAttribute) as? [AXUIElement] {
            let cards = windows.filter { finderAttribute($0, kAXTitleAttribute) as? String == "Quick Look" }
            if cards.count == 1, let card = cards.first,
               ownsFinderPreview(card, filename: filename),
               ownedWindow.map({ CFEqual($0, card) }) ?? true {
                ownedWindow = card
                absentSince = nil
                if !attemptedButton {
                    attemptedButton = true
                    let button = finderElement(card, kAXCloseButtonAttribute) ?? finderChildren(card).first {
                        finderAttribute($0, kAXSubroleAttribute) as? String == kAXCloseButtonSubrole
                    }
                    if let button {
                        let status = AXUIElementPerformAction(button, kAXPressAction as CFString)
                        actions.append(["action": "AXPress", "status": status.rawValue, "atMs": Int((now - began) * 1000)])
                        if status == .success { actionTime = now }
                    } else {
                        actions.append(["action": "AXCloseButtonUnavailable", "atMs": Int((now - began) * 1000)])
                    }
                } else if !sentEscape && (actionTime.map { now - $0 >= 0.5 } ?? true) &&
                          NSWorkspace.shared.frontmostApplication?.processIdentifier == finder.processIdentifier,
                          let focused = finderElement(application, kAXFocusedWindowAttribute),
                          CFEqual(focused, card) || CFEqual(focused, sourceWindow) {
                    try finderKey(53, finder: finder)
                    actions.append(["action": "Escape", "atMs": Int((now - began) * 1000)])
                    sentEscape = true
                    actionTime = now
                }
            } else if actionTime != nil, let ownedWindow,
                      !windows.contains(where: { CFEqual($0, ownedWindow) }),
                      cards.isEmpty {
                if absentSince == nil { absentSince = now }
                if let absentSince, now - absentSince >= 0.2 {
                    try record(true)
                    confirmed = true
                    return
                }
            } else {
                absentSince = nil
            }
        } else {
            absentSince = nil
        }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
    throw SupportOSError("The job's Finder Quick Look card could not be confirmed closed")
}

@MainActor
private func closeFinderFolder(_ window: AXUIElement, application: AXUIElement, title: String) throws {
    guard finderAttribute(window, kAXTitleAttribute) as? String == title,
          let button = finderElement(window, kAXCloseButtonAttribute),
          AXUIElementPerformAction(button, kAXPressAction as CFString) == .success else {
        throw SupportOSError("Could not close the job-owned Finder window")
    }
    let deadline = ProcessInfo.processInfo.systemUptime + 3
    while ProcessInfo.processInfo.systemUptime < deadline {
        if let windows = finderAttribute(application, kAXWindowsAttribute) as? [AXUIElement],
           !windows.contains(where: { CFEqual($0, window) }) { return }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
    throw SupportOSError("The job-owned Finder window did not close")
}

@MainActor
private func captureOwnedFinderFailure(_ application: AXUIElement, finder: NSRunningApplication,
                                       filename: String, directory: URL, capture: SupportOSCaptureMode, claimed: URL) async {
    let deadline = ProcessInfo.processInfo.systemUptime + 2
    while ProcessInfo.processInfo.systemUptime < deadline {
        if let window = try? quickLookWindow(application), ownsFinderPreview(window, filename: filename) {
            try? supportOSJSON(finderTree(window), to: directory.appendingPathComponent("failure-accessibility.json"))
            try? await finderScreenshot(window: window, pid: finder.processIdentifier,
                                        filename: filename, to: directory.appendingPathComponent("failure-preview.png"),
                                        capture: capture, claimed: claimed)
            return
        }
        try? await Task.sleep(for: .milliseconds(50))
    }
}

@MainActor
private func finderBounds(_ window: AXUIElement) -> CGRect? {
    guard let position = finderAttribute(window, kAXPositionAttribute),
          let size = finderAttribute(window, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else {
        return nil
    }
    var origin = CGPoint.zero
    var dimensions = CGSize.zero
    guard AXValueGetValue(unsafeDowncast(position, to: AXValue.self), .cgPoint, &origin),
          AXValueGetValue(unsafeDowncast(size, to: AXValue.self), .cgSize, &dimensions),
          dimensions.width > 0, dimensions.height > 0 else { return nil }
    return CGRect(origin: origin, size: dimensions)
}

@MainActor
private func settleFinderPreview(_ window: AXUIElement, application: AXUIElement, file: URL,
                                 fixture: FinderFixture) async throws -> Int {
    let deadline = ProcessInfo.processInfo.systemUptime + 4
    var lastBounds: CGRect?
    var stableSince: TimeInterval?
    while ProcessInfo.processInfo.systemUptime < deadline {
        let now = ProcessInfo.processInfo.systemUptime
        if let visible = try quickLookWindow(application), CFEqual(visible, window),
           ownsFinderPreview(visible, filename: file.lastPathComponent),
           let bounds = finderBounds(visible),
           (try? verifyFinderTree(finderTree(visible), filename: file.lastPathComponent, fixture: fixture)) != nil {
            if lastBounds != bounds { stableSince = now }
            lastBounds = bounds
            if let stableSince, now - stableSince >= 0.75 { return Int((now - stableSince) * 1000) }
        } else {
            lastBounds = nil
            stableSince = nil
        }
        try await Task.sleep(for: .milliseconds(80))
    }
    throw SupportOSError("Owned Quick Look content and bounds did not stabilize for the screenshot")
}

@MainActor
private func finderScreenshot(window: AXUIElement, pid: pid_t, filename: String, to path: URL,
                              capture: SupportOSCaptureMode, claimed: URL) async throws {
    try supportOSRequire(ownsFinderPreview(window, filename: filename), "Quick Look no longer shows the job fixture")
    guard let target = finderBounds(window) else { throw SupportOSError("Finder preview accessibility bounds are missing") }
    if capture == .utm {
        try await supportOSUTMCapture(claimed: claimed, bounds: target, filename: filename, to: path)
        try supportOSRequire(ownsFinderPreview(window, filename: filename) && finderBounds(window) == target,
                             "Quick Look window changed during the UTM capture")
        return
    }
    let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
    let matches = content.windows.filter { candidate in
        let bounds = candidate.frame
        let title = candidate.title ?? ""
        return candidate.owningApplication?.processID == pid &&
            (title.isEmpty || title == "Quick Look" || title == filename) &&
            abs(bounds.origin.x - target.origin.x) < 20 && abs(bounds.origin.y - target.origin.y) < 20 &&
            abs(bounds.width - target.width) < 20 && abs(bounds.height - target.height) < 20
    }
    try supportOSRequire(matches.count == 1, "Could not isolate the actual Finder preview window for screenshot")
    let preview = matches[0]
    let configuration = SCStreamConfiguration()
    let filter = SCContentFilter(desktopIndependentWindow: preview)
    let scale = CGFloat(filter.pointPixelScale)
    configuration.width = Int((preview.frame.width * scale).rounded())
    configuration.height = Int((preview.frame.height * scale).rounded())
    try supportOSRequire((1...8192).contains(configuration.width) && (1...8192).contains(configuration.height)
                         && configuration.width * configuration.height <= 24_000_000, "Finder capture exceeds native pixel bounds")
    configuration.showsCursor = false
    configuration.ignoreShadowsSingleWindow = true
    let image = try await SCScreenshotManager.captureImage(contentFilter: filter,
                                                            configuration: configuration)
    try supportOSRequire(ownsFinderPreview(window, filename: filename) && finderBounds(window) == target,
                         "Quick Look switched fixtures or bounds during capture")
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
                        appHash: String, providerHash: String, imageUUID: String,
                        capture: SupportOSCaptureMode, claimed: URL) async throws {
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
    guard let aggregate = supportOSAggregateFixture(component) else {
        throw SupportOSError("Could not build the aggregate Finder fixture")
    }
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
    let aggregateSources = cases[4].fences()
    let aggregateBytes = aggregateSources.map { $0.utf8.count }
    try supportOSRequire(aggregateBytes.count == 3 && aggregateBytes.allSatisfy { $0 <= 8192 } &&
                         aggregateBytes.prefix(2).reduce(0, +) <= 16384 && aggregateBytes.reduce(0, +) > 16384,
                         "Aggregate fixture does not isolate the shared byte budget")
    try supportOSRequire(aggregateSources.allSatisfy { source in
        let lines = source.components(separatedBy: "\n")
        return lines.count <= 200 && lines.allSatisfy { $0.utf8.count <= 139 }
    }, "Aggregate fixture exceeds its line bounds")
    guard let finder = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first else {
        throw SupportOSError("The guest console has no Finder process")
    }
    let application = AXUIElementCreateApplication(finder.processIdentifier)
    AXUIElementSetMessagingTimeout(application, 0.25)
    var reports: [[String: Any]] = []
    var app: SupportOSProcessIdentity?
    var previousPID: pid_t?
    var finderWindow: AXUIElement?
    defer {
        if let finderWindow { try? closeFinderFolder(finderWindow, application: application, title: work.lastPathComponent) }
        if let app { try? supportOSStop(app) }
    }
    let dmghash = try supportOSSHA256(installed.package)
    var summary: [String: Any] = ["schemaVersion": 1, "surface": "actual-finder", "packageSha256": dmghash,
                                  "passed": false, "aggregateFenceBytes": aggregateBytes]
    do {
        let initial = try quickLookWindow(application)
        try supportOSRequire(initial == nil, "Close the guest's unrelated Quick Look window before qualification")
        let ownedWindow = try await openFinderFolder(work, application: application, finder: finder)
        finderWindow = ownedWindow
        try await configureFinderFolder(ownedWindow, application: application, finder: finder)
        for (index, fixture) in cases.enumerated() {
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
            let filename = "mw-\(index + 1)-" + installed.root.lastPathComponent.prefix(8) + "-" + fixture.name + ".md"
            let file = work.appendingPathComponent(filename)
            try Data(fixture.markdown.utf8).write(to: file, options: .withoutOverwriting)
            let caseEvidence = results.appendingPathComponent(fixture.name, isDirectory: true)
            try supportOSLocalDirectory(caseEvidence)
            do {
                let report = try await runFinderCase(fixture, file: file, application: application, finder: finder,
                    window: ownedWindow, installed: installed, directory: caseEvidence,
                    providerHash: providerHash, imageUUID: imageUUID,
                    app: app, previousPID: previousPID, capture: capture, claimed: claimed)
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
        try closeFinderFolder(ownedWindow, application: application, title: work.lastPathComponent)
        finderWindow = nil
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
                           finder: NSRunningApplication, window: AXUIElement, installed: SupportOSInstall, directory: URL,
                           providerHash: String, imageUUID: String, app: SupportOSProcessIdentity?,
                           previousPID: pid_t?, capture: SupportOSCaptureMode, claimed: URL) async throws -> [String: Any] {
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
    let selectionPath = directory.appendingPathComponent("selection.json")
    let wallClock = ISO8601DateFormatter()
    wallClock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let selectionTime = Date()
    let requestStarted = ProcessInfo.processInfo.systemUptime
    NSWorkspace.shared.activateFileViewerSelecting([file])
    let activationDeadline = requestStarted + 5
    var selectedFixture = false
    while ProcessInfo.processInfo.systemUptime < activationDeadline {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == finder.processIdentifier,
           let focused = finderElement(application, kAXFocusedWindowAttribute), CFEqual(focused, window),
           finderSelectedFixture(in: window, file: file) {
            selectedFixture = true
            break
        }
        try await Task.sleep(for: .milliseconds(40))
    }
    let unsolicited = try stream.events(executable: installed.extensionExecutable, imageUUID: imageUUID)
    let existingPreview = try quickLookWindow(application)
    var timeline: [String: Any] = [
        "fixture": file.lastPathComponent, "finderRevealAt": wallClock.string(from: selectionTime),
        "selectedInJobList": selectedFixture, "requestsBeforeSpace": unsolicited.count,
        "quickLookBeforeSpace": existingPreview != nil,
    ]
    try supportOSJSON(timeline, to: selectionPath)
    try supportOSRequire(selectedFixture, "The exact fixture was not selected in the job-owned Finder List view")
    try supportOSRequire(unsolicited.isEmpty && existingPreview == nil,
                         "Finder started a preview before the controlled Space action")
    timeline["finderSpacePlannedAt"] = wallClock.string(from: Date())
    try supportOSJSON(timeline, to: selectionPath)
    let spaceTime = Date()
    try finderKey(49, finder: finder)
    var previewClosed = false
    defer {
        if !previewClosed {
            try? closeFinderPreview(application, finder: finder, filename: file.lastPathComponent, sourceWindow: window)
        }
    }
    timeline["finderSpaceAt"] = wallClock.string(from: spaceTime)
    try supportOSJSON(timeline, to: selectionPath)
    let dateFormat = DateFormatter()
    dateFormat.locale = Locale(identifier: "en_US_POSIX")
    dateFormat.dateFormat = "yyyy-MM-dd HH:mm:ss.SSSSSSZ"
    // DateFormatter parses the native six-digit timestamp at millisecond precision.
    let earliestSpaceLog = spaceTime.addingTimeInterval(-0.002)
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
            guard events.count < expected.count && event.state == expected[events.count] &&
                  (events.first.map { $0.id == event.id && $0.pid == event.pid } ?? true) else {
                await captureOwnedFinderFailure(application, finder: finder, filename: file.lastPathComponent,
                                                directory: directory, capture: capture, claimed: claimed)
                throw SupportOSError("Finder interval did not contain exactly one ordered renderer request")
            }
            if events.isEmpty {
                guard let eventTime = dateFormat.date(from: event.timestamp), eventTime >= earliestSpaceLog else {
                    throw SupportOSError("Exact provider started before the controlled Space action")
                }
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
            events.append(event)
        }
        if (!timeout || events.count == expected.count), let preview = try quickLookWindow(application) {
            if ownsFinderPreview(preview, filename: file.lastPathComponent) {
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
            } else {
                lastProblem = "The Quick Look card does not belong to the job fixture"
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
        await captureOwnedFinderFailure(application, finder: finder, filename: file.lastPathComponent, directory: directory, capture: capture, claimed: claimed)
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
    timeline["firstMatchingAccessibilityMs"] = visibleMilliseconds
    timeline["observedRendererRequestId"] = started.id
    timeline["observedRendererElapsedMs"] = ended.elapsedMs
    timeline["observedProviderPid"] = identity.pid
    if let resume { timeline["watchdog"] = resume }
    try supportOSJSON(timeline, to: selectionPath)
    let settledMilliseconds = try await settleFinderPreview(preview, application: application, file: file, fixture: fixture)
    timeline["screenshotStableContentMs"] = settledMilliseconds
    try supportOSJSON(timeline, to: selectionPath)
    let capturedTree = finderTree(preview, recordingGeometry: true)
    _ = try verifyFinderTree(capturedTree, filename: file.lastPathComponent, fixture: fixture)
    let pdf = finderNodes(capturedTree).contains { $0[kAXSubroleAttribute] as? String == "AXSharedDocumentContainer" }
    let viewport = pdf && fixture.images.first == "PlantUML diagram" ? try FinderPDFViewport(tree: capturedTree) : nil
    try supportOSJSON(capturedTree, to: directory.appendingPathComponent("accessibility.json"))
    try await finderScreenshot(window: preview, pid: finder.processIdentifier,
        filename: file.lastPathComponent, to: directory.appendingPathComponent("preview.png"),
        capture: capture, claimed: claimed)
    if let viewport {
        let after = finderTree(preview, recordingGeometry: true)
        _ = try verifyFinderTree(after, filename: file.lastPathComponent, fixture: fixture)
        let finalViewport = try FinderPDFViewport(tree: after)
        try supportOSRequire(viewport == finalViewport, "Main Finder PDF viewport changed during capture")
        try verifyFinderPDFDiagram(directory.appendingPathComponent("preview.png"), viewport: viewport, fixture: fixture,
                                   filename: file.lastPathComponent, jobID: claimed.lastPathComponent, capture: capture)
    }
    try closeFinderPreview(application, finder: finder, filename: file.lastPathComponent, sourceWindow: window,
                           verifiedWindow: preview,
                           evidence: directory.appendingPathComponent("close.json"))
    previewClosed = true
    try await Task.sleep(for: .milliseconds(250))
    let late = try stream.events(executable: installed.extensionExecutable, imageUUID: imageUUID)
    try supportOSRequire(late.isEmpty, "More than one renderer request occurred in the Finder interval")
    guard let logStart = dateFormat.date(from: started.timestamp), let logEnd = dateFormat.date(from: ended.timestamp) else {
        throw SupportOSError("Native renderer timestamps were not parseable")
    }
    try supportOSRequire(logStart >= earliestSpaceLog && logEnd <= Date() && logEnd >= logStart,
                         "Native renderer request was outside the controlled Finder interval")
    let after = try supportOSSHA256(file)
    try supportOSRequire(original == after, "Finder fixture changed during the preview")
    var report: [String: Any] = [
        "name": fixture.name, "passed": true, "fixture": file.lastPathComponent, "fixtureSha256": original,
        "appState": app == nil ? "closed" : "open", "providerBeforeSelection": before, "pid": identity.pid,
        "providerProcessStart": identity.started, "providerPath": identity.path, "providerCDHash": providerHash,
        "providerImageUUID": imageUUID, "requestId": started.id, "states": expected,
        "rendererStarted": started.timestamp, "rendererEnded": ended.timestamp, "rendererElapsedMs": ended.elapsedMs ?? 0,
        "finderRevealAt": wallClock.string(from: selectionTime), "finderSpaceAt": wallClock.string(from: spaceTime),
        "finderAccessibilityLatencyMs": visibleMilliseconds,
        "finderTimingScope": "Fixture reveal to observed expected Quick Look accessibility content; screenshot time is separate",
        "screenshotStableContentMs": settledMilliseconds, "captureMode": capture.rawValue,
        "previewFormat": pdf ? "pdf" : "html", "completeFallbackCount": fixture.fallbackCount,
        "visibleFallbackSha256": fallbackHashes,
        "artifacts": [fixture.name + "/selection.json", fixture.name + "/accessibility.json", fixture.name + "/close.json",
                      fixture.name + "/preview.png", fixture.name + "/renderer.ndjson"],
    ]
    report[pdf ? "diagramCaptions" : "accessibilityImages"] = fixture.images
    if viewport != nil {
        report["diagramVerification"] = capture == .utm ? "requires-host-accurate" : "verified-in-guest"
        report["artifacts"] = (report["artifacts"] as? [String] ?? []) +
            ["pdf-viewport.png", "pdf-viewport.json", "pdf-fixture.md"].map { fixture.name + "/" + $0 }
    }
    if let resume { report["watchdog"] = resume }
    return report
}
