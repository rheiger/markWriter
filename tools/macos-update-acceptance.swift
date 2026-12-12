// Hosted, isolated update qualification only. Never link this main into the offline guest helper.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Foundation

private struct ExpectedUpdate: Decodable {
    struct Dialog: Codable, Equatable {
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

private let updateTitle = "Check for Updates"

// WebKit exposes a labelled HTML dialog as an AXGroup on some macOS builds.
// Never use AXHelp, window chrome, or a document's text as a dialog label.
private func updateLabel(_ node: AXUIElement) -> String? {
    for attribute in [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
        if let text = MacOSAppAX.string(node, attribute), !text.isEmpty { return text }
    }
    if ["AXButton", "AXHeading"].contains(MacOSAppAX.role(node)) {
        let children = MacOSAppAX.children(node)
        if children.count == 1, MacOSAppAX.role(children[0]) == "AXStaticText" {
            return MacOSAppAX.string(children[0], kAXValueAttribute)
        }
    }
    return nil
}

private func isUpdateDialog(_ node: AXUIElement) -> Bool {
    let role = MacOSAppAX.role(node)
    guard ["AXGroup", "AXDialog", "AXSheet"].contains(role) else { return false }
    if let label = updateLabel(node) { return label == updateTitle }
    let subrole = MacOSAppAX.string(node, kAXSubroleAttribute)
    guard role != "AXGroup" || subrole == "AXApplicationDialog" || subrole == "AXDialog" else { return false }
    return MacOSAppAX.elements(node, maximum: 64).contains {
        MacOSAppAX.role($0) == "AXHeading" && updateLabel($0) == updateTitle
    }
}

private struct ObservedUpdateDialog {
    let result: ExpectedUpdate.Dialog
    let controls: [AXUIElement]

    func button(_ name: String) throws -> AXUIElement {
        guard let index = result.buttons.firstIndex(of: name) else {
            throw MacOSAppAcceptanceError("Missing update dialog action")
        }
        return controls[index]
    }

    // Read all text and actions in document order. Do not search for an expected
    // string among unrelated nodes or drop unknown, duplicate or disabled actions.
    init?(_ dialog: AXUIElement) {
        var pending = Array(MacOSAppAX.children(dialog).reversed())
        var visited = 0
        var text = [String]()
        var buttons = [String]()
        var controls = [AXUIElement]()
        while let node = pending.popLast() {
            visited += 1
            guard visited <= 64 else { return nil }
            let role = MacOSAppAX.role(node)
            switch role {
            case "AXHeading":
                guard updateLabel(node) == updateTitle else { return nil }
            case "AXStaticText":
                guard let value = MacOSAppAX.string(node, kAXValueAttribute) ?? updateLabel(node) else { return nil }
                if value != updateTitle { text.append(value) }
            case "AXButton":
                guard MacOSAppAX.value(node, kAXEnabledAttribute) as Bool? == true,
                      let label = updateLabel(node) else { return nil }
                controls.append(node)
                buttons.append(label)
            case "AXGroup", "AXSection", "AXParagraph", "AXStatus", "AXLiveRegion":
                let children = MacOSAppAX.children(node)
                if children.isEmpty, let label = updateLabel(node) { text.append(label) }
                pending.append(contentsOf: children.reversed())
            default:
                return nil
            }
        }
        guard !text.isEmpty, !controls.isEmpty else { return nil }
        self.result = ExpectedUpdate.Dialog(status: text.joined(), buttons: buttons)
        self.controls = controls
    }
}

private extension MacOSAppDriver {
    func checkDialog(_ expected: ExpectedUpdate.Dialog, replacing retry: AXUIElement? = nil) throws -> ObservedUpdateDialog {
        var prior: ExpectedUpdate.Dialog?
        return try wait("exact installed update status and enabled actions", timeout: 35) {
            let dialogs = self.elements.filter(isUpdateDialog)
            guard dialogs.count == 1, let observed = ObservedUpdateDialog(dialogs[0]) else { return nil }
            if let retry, observed.controls.contains(where: { MacOSAppAX.same($0, retry) }) { return nil }
            let status = observed.result.status
            if status == "Checking for updates…" { return nil }
            // WebKit can publish changed text and controls in separate AX updates.
            let previous = prior
            prior = observed.result
            guard previous == observed.result else { return nil }
            guard observed.result == expected else {
                // Never interpolate AX strings, document content or service diagnostics into logs.
                let reason: String
                if status == expected.status { reason = "unexpected actions" }
                else if status.contains("GitHub is limiting requests.") { reason = "rate limited" }
                else if status.contains("The release list was incomplete.") { reason = "incomplete release list" }
                else if status.hasPrefix("Could not reach the release service.") { reason = "network unavailable" }
                else { reason = "unexpected status or version" }
                throw MacOSAppAcceptanceError("Installed update check: \(reason)")
            }
            return observed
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
            self.elements.first { node in
                guard ["AXTextArea", "AXTextField"].contains(MacOSAppAX.role(node)),
                      MacOSAppAX.string(node, kAXValueAttribute)?.hasPrefix("Edited Intro paragraph.") == true else { return false }
                if let text = MacOSAppAX.string(node, kAXSelectedTextAttribute) { return text == "Edited" }
                // Some WebKit versions expose only the UTF-16 range on contenteditable.
                guard let value: AXValue = MacOSAppAX.value(node, kAXSelectedTextRangeAttribute) else { return false }
                var range = CFRange()
                return AXValueGetValue(value, .cfRange, &range) && range.location == 0 && range.length == 6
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
    try driver.keyboard(kVK_UpArrow, flags: .maskCommand)
    for _ in "Edited" { try driver.keyboard(kVK_RightArrow, flags: .maskShift) }
    try driver.expectSelection()
    try driver.menu("MarkWriter", "Check for Updates", pointerFallback: true)
    do {
        var observed = try driver.checkDialog(expected)
        if offline {
            let retry = try observed.button("Retry")
            try driver.pressButton(retry, "Retry update check")
            observed = try driver.checkDialog(expected, replacing: retry)
            receipt.retryExercised = true
        }
        receipt.dialog = observed.result
        try driver.pressButton(observed.button("Close"), "Close update dialog")
        _ = try driver.wait("update dialog dismissed") {
            driver.elements.contains(where: isUpdateDialog) ? nil : true
        }
    } catch {
        receipt.failure = (error as? MacOSAppAcceptanceError)?.errorDescription ?? "Update dialog observation failed"
        try writeMacOSAppJSON(receipt, to: output)
        throw error
    }
    try writeMacOSAppJSON(receipt, to: output)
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
