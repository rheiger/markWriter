// Hosted, isolated update qualification only. Never link this main into the offline guest helper.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Foundation

private struct ExpectedUpdate: Decodable {
    struct Dialog: Codable {
        let status: String
        let buttons: [String]
    }

    let version: String
    let publicVersion: String
    let offline: Dialog
    let online: Dialog
}

private struct UpdateReceipt: Encodable {
    let network: String
    let platform = "darwin"
    let os = ProcessInfo.processInfo.operatingSystemVersionString
    let source = ProcessInfo.processInfo.environment["GITHUB_SHA"]
    let executableSha256: String
    let version: String
    let publicVersion: String
    var passed = false
    var dialog: ExpectedUpdate.Dialog?
    var failure: String?
    var retryExercised = false
    var selectionPreserved = false
    var undoPreserved = false
    var fixtureSha256: String?
}

private extension MacOSAppDriver {
    func checkDialog(_ expected: ExpectedUpdate.Dialog, replacing retry: AXUIElement? = nil) throws {
        _ = try wait("exact installed update status and enabled actions", timeout: 35) { () -> Bool? in
            let nodes = self.elements
            guard self.containsText("Check for Updates", in: nodes) else { return nil }
            if let retry, let current = self.button("Retry", in: nodes), MacOSAppAX.same(current, retry) { return nil }
            guard self.containsText(expected.status, in: nodes) else {
                let results = nodes.flatMap(MacOSAppAX.text)
                for (marker, reason) in [("GitHub is limiting requests.", "rate limited"),
                                         ("The release list was incomplete.", "incomplete release list"),
                                         ("Could not reach the release service.", "network unavailable"),
                                         ("Could not check for updates.", "check failed"),
                                         ("Version ", "unexpected version or result")] {
                    if results.contains(where: { $0.contains(marker) }) {
                        throw MacOSAppAcceptanceError("Installed update check: \(reason)")
                    }
                }
                return nil
            }
            for name in ["Close", "Retry", "Skip This Release", "Remind Me Later", "Open installer download", "Open release page"] {
                let button = self.button(name, in: nodes)
                if expected.buttons.contains(name) {
                    guard let button, MacOSAppAX.value(button, kAXEnabledAttribute) as Bool? == true else { return nil }
                } else if button != nil { return nil }
            }
            return true
        }
    }

    func checkDraft(file: URL, owner: String? = nil, dirty: Bool) throws -> String {
        let path = try macOSAppPhysicalPath(file)
        let workspace = work.appendingPathComponent("profile/workspace.json")
        let original = "Intro paragraph.\n"
        let content = dirty ? "Edited " + original : original
        let active: String = try wait("same active document, saved baseline and exact draft") {
            guard let bytes = try? Data(contentsOf: workspace), bytes.count <= 32 * 1024,
                  let value = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                  let id = value["activeId"] as? String, !id.isEmpty, owner == nil || id == owner,
                  let docs = value["documents"] as? [[String: Any]],
                  let doc = docs.first(where: { $0["id"] as? String == id }),
                  doc["path"] as? String == path, doc["isDirty"] as? Bool == dirty,
                  doc["savedContent"] as? String == original, doc["content"] as? String == content else { return nil }
            return id
        }
        try macOSAppRequire(Data(contentsOf: file) == Data(original.utf8), "Update check changed disk bytes")
        return active
    }

    func expectSelection() throws {
        _ = try wait("selected synthetic prefix in the active WYSIWYG editor") {
            self.elements.first {
                MacOSAppAX.role($0) == "AXTextArea" && MacOSAppAX.string($0, kAXSelectedTextAttribute) == "Edited"
            }
        }
    }
}

private func exerciseUpdates(app: URL, results: URL, expectation: ExpectedUpdate, offline: Bool) throws {
    let fs = FileManager.default
    let work = fs.temporaryDirectory.appendingPathComponent("markwriter-update-\(UUID().uuidString)", isDirectory: true)
    try fs.createDirectory(at: work, withIntermediateDirectories: false)
    let driver = MacOSAppDriver(app: app, work: work, results: results, pointerMenus: false)
    defer {
        driver.stop()
        try? fs.removeItem(at: work)
    }
    let executable = app.appendingPathComponent("Contents/MacOS/markwriter")
    let network = offline ? "offline" : "online"
    let expected = offline ? expectation.offline : expectation.online
    let output = results.appendingPathComponent("update-check-\(network).json")
    var receipt = UpdateReceipt(network: network, executableSha256: try macOSAppHash(Data(contentsOf: executable, options: .mappedIfSafe)),
                                version: expectation.version, publicVersion: expectation.publicVersion)
    try writeMacOSAppJSON(receipt, to: output)
    let file = work.appendingPathComponent("update-check.md")
    try Data("Intro paragraph.\n".utf8).write(to: file, options: .withoutOverwriting)
    // launch() creates a new profile with automatic discovery disabled. Only the native menu initiates a request.
    try driver.launch(executable, logFilename: "update-\(network).log", denyOutboundIP: offline)
    try driver.open(file)
    let owner = try driver.checkDraft(file: file, dirty: false)
    try driver.insertFidelityPrefix()
    _ = try driver.checkDraft(file: file, owner: owner, dirty: true)
    try driver.keyboard(kVK_LeftArrow)
    try driver.keyboard(kVK_LeftArrow, flags: [.maskCommand, .maskShift])
    try driver.expectSelection()
    try driver.menu("MarkWriter", "Check for Updates", pointerFallback: true)
    do {
        try driver.checkDialog(expected)
        if offline {
            let retry = try driver.wait("offline Retry button") { driver.button("Retry", in: driver.elements) }
            try driver.pressButton(retry, "Retry update check")
            try driver.checkDialog(expected, replacing: retry)
            receipt.retryExercised = true
        }
    } catch {
        receipt.failure = error.localizedDescription
        try writeMacOSAppJSON(receipt, to: output)
        throw error
    }
    receipt.dialog = expected
    try writeMacOSAppJSON(receipt, to: output)
    let close = try driver.wait("update dialog Close button") { driver.button("Close", in: driver.elements) }
    try driver.pressButton(close, "Close update dialog")
    _ = try driver.wait("update dialog dismissed") {
        driver.containsText("Check for Updates", in: driver.elements) ? nil : true
    }
    try driver.expectSelection()
    _ = try driver.checkDraft(file: file, owner: owner, dirty: true)
    receipt.selectionPreserved = true
    try driver.menu("Edit", "Undo", pointerFallback: true)
    _ = try driver.checkDraft(file: file, owner: owner, dirty: false)
    receipt.undoPreserved = true
    receipt.fixtureSha256 = try macOSAppHash(Data(contentsOf: file))
    receipt.passed = true
    try writeMacOSAppJSON(receipt, to: output)
}

@main
struct MacOSUpdateAcceptance {
    static func main() {
        do {
            let args = Array(CommandLine.arguments.dropFirst())
            try macOSAppRequire(args.count == 3, "Expected APP RESULTS EXPECTATIONS")
            let app = URL(fileURLWithPath: args[0]).resolvingSymlinksInPath()
            let results = URL(fileURLWithPath: args[1])
            let expected = try JSONDecoder().decode(ExpectedUpdate.self, from: Data(contentsOf: URL(fileURLWithPath: args[2])))
            let env = ProcessInfo.processInfo.environment
            try macOSAppRequire(env["GITHUB_ACTIONS"] == "true" && env["RUNNER_ENVIRONMENT"] == "github-hosted" &&
                                env["MARKWRITER_STAGED_SAMPLE_SCENARIO"] == nil && env["MARKWRITER_PUBLIC_VERSION"] == expected.publicVersion,
                                "Expected a disposable hosted runner outside the staged sample proxy")
            try macOSAppRequire(CGSessionCopyCurrentDictionary() != nil && AXIsProcessTrusted() && CGPreflightPostEventAccess(),
                                "Update qualification requires desktop accessibility and event posting")
            try macOSAppRequire(Bundle(url: app)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String == expected.version,
                                "Installed version differs from update expectations")
            try FileManager.default.createDirectory(at: results, withIntermediateDirectories: true)
            for offline in [true, false] {
                try macOSAppRequire(NSRunningApplication.runningApplications(withBundleIdentifier: "com.markwriter.app").isEmpty,
                                    "Another MarkWriter process is running")
                try exerciseUpdates(app: app, results: results, expectation: expected, offline: offline)
            }
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(EXIT_FAILURE)
        }
    }
}
