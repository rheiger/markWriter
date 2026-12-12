// Launch a new installed app through Launch Services with its first document.
// The existing package smoke sends its document after the main window is ready.
import AppKit
import CryptoKit
import Foundation

struct OpenFailure: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

#if !COLD_OPEN_PROFILE_TEST
@main
#endif
struct ColdOpen {
    static let extensions = ["md", "markdown", "mdown", "mkd"]

    @MainActor static func configuration(for profile: URL) throws -> NSWorkspace.OpenConfiguration {
        // Keep the anonymous release requests for the separate live menu check.
        let preferences: [String: Any] = ["version": 1, "config": ["automaticUpdateChecks": false]]
        try JSONSerialization.data(withJSONObject: preferences)
            .write(to: profile.appendingPathComponent("preferences.json"), options: .withoutOverwriting)
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        config.environment = ["MARKWRITER_PROFILE_DIR": profile.path]
        return config
    }

    @MainActor static func main() async throws {
        guard CommandLine.arguments.count == 4 else { throw OpenFailure("Expected the installed app, new scratch directory and DMG") }
        let app = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath()
        let root = URL(fileURLWithPath: CommandLine.arguments[2]).resolvingSymlinksInPath()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        let expectedBinary = app.appendingPathComponent("Contents/MacOS/markwriter")
        let package = URL(fileURLWithPath: CommandLine.arguments[3])
        func sha256(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
        var cases = [[String: String]]()
        for ext in extensions {
            let profile = root.appendingPathComponent("profile-" + ext)
            try FileManager.default.createDirectory(at: profile, withIntermediateDirectories: false)
            let file = root.appendingPathComponent("Cold launch – sample." + ext)
            let text = "# Cold launch " + ext + "\r\n\r\nCafé"
            let original = Data(text.utf8)
            try original.write(to: file, options: .withoutOverwriting)
            let config = try configuration(for: profile)
            let running = try await NSWorkspace.shared.open([file], withApplicationAt: app, configuration: config)
            guard running.executableURL?.resolvingSymlinksInPath().path == expectedBinary.path else {
                throw OpenFailure("Launch Services returned an unexpected executable")
            }
            defer { if !running.isTerminated { _ = running.terminate() } }
            let workspace = profile.appendingPathComponent("workspace.json")
            let deadline = ProcessInfo.processInfo.systemUptime + 30
            var opened = false
            var observation = "The isolated profile has no readable active document."
            repeat {
                if let data = try? Data(contentsOf: workspace),
                   let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let id = value["activeId"] as? String, let documents = value["documents"] as? [[String: Any]],
                   let selected = documents.first(where: { ($0["id"] as? String) == id }) {
                    let stored = selected["path"] as? String
                    let contentMatches = selected["content"] as? String == text
                    let savedMatches = selected["savedContent"] as? String == text
                    let clean = selected["isDirty"] as? Bool == false
                    // Foundation and Rust can spell the same macOS temporary path
                    // /var/folders/... and /private/var/folders/... respectively.
                    let selectedURL = stored.map { URL(fileURLWithPath: $0).resolvingSymlinksInPath() }
                    observation = "activePath=\(stored ?? "<untitled>"), expected=\(file.path), content=\(contentMatches), saved=\(savedMatches), clean=\(clean)"
                    if selectedURL?.path == file.resolvingSymlinksInPath().path && contentMatches && savedMatches && clean {
                        opened = true
                        break
                    }
                }
                try await Task.sleep(nanoseconds: 100_000_000)
            } while !running.isTerminated && ProcessInfo.processInfo.systemUptime < deadline
            guard opened, try Data(contentsOf: file) == original else {
                throw OpenFailure("Cold launch did not activate the original clean ." + ext + " document. " + observation)
            }
            _ = running.terminate()
            let quitDeadline = ProcessInfo.processInfo.systemUptime + 12
            while !running.isTerminated && ProcessInfo.processInfo.systemUptime < quitDeadline {
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard running.isTerminated else { throw OpenFailure("Isolated test app did not exit") }
            cases.append(["filename": file.lastPathComponent, "sourceSha256": sha256(original)])
        }
        let receipt: [String: Any] = ["passed": true, "cases": cases,
            "packageSha256": sha256(try Data(contentsOf: package)), "executableSha256": sha256(try Data(contentsOf: expectedBinary))]
        print(String(decoding: try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]), as: UTF8.self))
    }
}
