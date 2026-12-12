import AppKit
import CryptoKit
import Foundation
import UniformTypeIdentifiers

// Observation only. Finder gestures and any explicit choices belong to the
// operator of the disposable guest. Never register a bundle or set a default.
let manager = FileManager.default
let app = URL(fileURLWithPath: "/Applications/MarkWriter.app", isDirectory: true)
let executable = app.appendingPathComponent("Contents/MacOS/markwriter")
let editorID = "com.markwriter.app"
let specimens = ["cold-md.md", "warm-markdown.markdown", "cold-markdown.markdown",
                 "warm-md.md", "alias.mdown", "alias.mkd"]

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

func require(_ test: Bool, _ message: String) throws {
    if !test { throw Failure(message) }
}

func requireOfflineGuest() throws {
    var model = [CChar](repeating: 0, count: 128)
    var size = model.count
    try require(getuid() != 0 && sysctlbyname("hw.model", &model, &size, nil, 0) == 0 &&
                String(cString: model).hasPrefix("VirtualMac"), "Requires a disposable Apple virtual Mac")
    // As in SupportOS, macOS route can exit zero even when no route exists.
    // Accept only its exact no-route diagnostic across both output streams.
    for destination in [["default"], ["1.1.1.1"], ["-inet6", "default"], ["-inet6", "2606:4700:4700::1111"]] {
        let route = Process()
        route.executableURL = URL(fileURLWithPath: "/sbin/route")
        route.arguments = ["-n", "get"] + destination
        let output = Pipe()
        route.standardOutput = output
        route.standardError = output
        try route.run()
        route.waitUntilExit()
        let message = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        try require(message.trimmingCharacters(in: .whitespacesAndNewlines) ==
                    "route: writing to routing socket: not in table",
                    "Remove network adapters and verify no default or public route exists for either family")
    }
}

func digest(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func emit(_ record: [String: Any]) throws {
    let bytes = try JSONSerialization.data(withJSONObject: record, options: [.sortedKeys, .withoutEscapingSlashes])
    FileHandle.standardOutput.write(bytes + Data([10]))
}

func source(_ fixture: URL) -> Data {
    Data("# MarkWriter editor choice\n\n\(fixture.deletingLastPathComponent().lastPathComponent) / \(fixture.lastPathComponent)\n".utf8)
}

func checkFixture(_ url: URL) throws {
    let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    try require(values.isRegularFile == true && values.isSymbolicLink == false &&
                values.fileSize == source(url).count, "Unexpected fixture metadata")
    try require(try Data(contentsOf: url) == source(url), "Synthetic fixture bytes changed")
}

func routing(_ url: URL, installed: Bool, expected: String?) throws -> [String: Any] {
    try checkFixture(url)
    let workspace = NSWorkspace.shared
    let resolved = workspace.urlForApplication(toOpen: url)?.resolvingSymlinksInPath()
    let identifier = resolved.flatMap { Bundle(url: $0)?.bundleIdentifier }
    let applications = workspace.urlsForApplications(toOpen: url).map { $0.resolvingSymlinksInPath() }
    let copies = applications.filter { $0.lastPathComponent == "MarkWriter.app" || Bundle(url: $0)?.bundleIdentifier == editorID }
    let primary = ["md", "markdown"].contains(url.pathExtension)
    let record: [String: Any] = [
        "fixture": url.lastPathComponent, "sha256": digest(source(url)),
        "type": try url.resourceValues(forKeys: [.contentTypeKey]).contentType?.identifier ?? "unknown",
        "effectiveEditor": identifier ?? "none",
        "applications": applications.compactMap { Bundle(url: $0)?.bundleIdentifier }.sorted(),
        "markWriterPaths": copies.map(\.path).sorted()
    ]
    try emit(record)
    if primary {
        try require(installed ? copies.map(\.path) == [app.path] : copies.isEmpty,
                    "Expected exactly the installed editor, or no MarkWriter after removal")
        if let expected {
            try require(identifier == expected, "Effective editor differs from the selected application")
        }
        if identifier == editorID {
            try require(installed && resolved?.path == app.path, "Unexpected default application path")
        }
    }
    return record
}

func activeDocumentMatches(_ url: URL) -> Bool {
    let workspace = manager.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/com.markwriter.app/workspace.json")
    guard let bytes = try? Data(contentsOf: workspace),
          let session = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
          let id = session["activeId"] as? String,
          let documents = session["documents"] as? [[String: Any]],
          let document = documents.first(where: { $0["id"] as? String == id }) else { return false }
    return document["path"] as? String == url.path &&
           document["content"] as? String == String(decoding: source(url), as: UTF8.self) &&
           document["isDirty"] as? Bool == false
}

func watch(_ fixture: URL, once: Bool) throws {
    let cold = fixture.lastPathComponent.hasPrefix("cold-")
    let previous = NSRunningApplication.runningApplications(withBundleIdentifier: editorID)
    try require(previous.count == (cold ? 0 : 1), "Expected no running editor for cold, one for warm")
    if let owner = previous.first {
        try require(owner.executableURL?.path == executable.path && !activeDocumentMatches(fixture),
                    "Warm start requires the installed editor and a different active document")
    }
    let before = try routing(fixture, installed: true, expected: once ? nil : editorID)
    let originalDate = try fixture.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    NSWorkspace.shared.activateFileViewerSelecting([fixture])
    try emit(["awaitingOperator": once ? "Finder Open With" : "Finder double-click",
              "fixture": fixture.lastPathComponent, "beforePID": previous.first?.processIdentifier ?? 0])
    let deadline = ProcessInfo.processInfo.systemUptime + 90
    while ProcessInfo.processInfo.systemUptime < deadline {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
        let running = NSRunningApplication.runningApplications(withBundleIdentifier: editorID)
        guard running.count == 1, let owner = running.first, owner.isActive,
              owner.executableURL?.path == executable.path, activeDocumentMatches(fixture) else { continue }
        if let prior = previous.first {
            try require(prior == owner && !prior.isTerminated, "Warm dispatch replaced the editor process")
        }
        let after = try routing(fixture, installed: true, expected: once ? nil : editorID)
        try require(after["effectiveEditor"] as? String == before["effectiveEditor"] as? String,
                    "A one-time open changed the effective editor")
        try require(try fixture.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate == originalDate,
                    "Fixture modification date changed")
        try emit(["activeFixture": fixture.lastPathComponent, "editorPID": owner.processIdentifier,
                  "start": cold ? "cold" : "warm", "executableSHA256": digest(try Data(contentsOf: executable))])
        return
    }
    throw Failure("Timed out waiting for the exact active synthetic document in the installed editor")
}

func run() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    try require((3...4).contains(args.count) && args[0] == "--offline-clone" &&
                args[2].range(of: #"\A[a-zA-Z0-9_-]{1,48}\z"#, options: .regularExpression) != nil,
                "Usage: --offline-clone stage|installed|removed|watch|once LABEL [BUNDLE_ID|FIXTURE]")
    try requireOfflineGuest()
    let root = manager.homeDirectoryForCurrentUser.appendingPathComponent("MarkWriter-Associations-" + args[2], isDirectory: true)
    if args[1] == "stage" && args.count == 3 {
        try manager.createDirectory(at: root, withIntermediateDirectories: false)
        for name in specimens {
            let fixture = root.appendingPathComponent(name)
            try source(fixture).write(to: fixture, options: .withoutOverwriting)
        }
        try emit(["staged": specimens, "directory": root.lastPathComponent])
        return
    }
    try require(root.resolvingSymlinksInPath().path == root.path, "Refusing a redirected fixture folder")
    if ["installed", "removed"].contains(args[1]) && args.count <= 4 {
        let installed = args[1] == "installed"
        try require(manager.fileExists(atPath: app.path) == installed, "Unexpected /Applications/MarkWriter.app state")
        if installed {
            try emit(["executableSHA256": digest(try Data(contentsOf: executable))])
        }
        for name in specimens {
            _ = try routing(root.appendingPathComponent(name), installed: installed, expected: args.count == 4 ? args[3] : nil)
        }
    } else if ["watch", "once"].contains(args[1]) && args.count == 4 && specimens.prefix(4).contains(args[3]) {
        try watch(root.appendingPathComponent(args[3]), once: args[1] == "once")
    } else {
        throw Failure("Unexpected operation or fixture")
    }
}

do {
    try run()
} catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
