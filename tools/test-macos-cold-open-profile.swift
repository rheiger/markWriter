// Run without starting MarkWriter or contacting GitHub:
// work=$(mktemp -d)
// xcrun swiftc -parse-as-library -D COLD_OPEN_PROFILE_TEST tools/qualify-macos-cold-open.swift tools/test-macos-cold-open-profile.swift -o "$work/test" && "$work/test"
import AppKit
import Foundation

@main
struct ColdOpenProfileTests {
    @MainActor static func main() throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: root) }

        guard ColdOpen.extensions == ["md", "markdown", "mdown", "mkd"] else {
            throw OpenFailure("Expected all four Markdown suffixes")
        }
        for ext in ColdOpen.extensions {
            let profile = root.appendingPathComponent("profile-" + ext)
            try files.createDirectory(at: profile, withIntermediateDirectories: false)
            let config = try ColdOpen.configuration(for: profile)
            guard config.createsNewApplicationInstance,
                  config.environment == ["MARKWRITER_PROFILE_DIR": profile.path],
                  try files.contentsOfDirectory(atPath: profile.path) == ["preferences.json"] else {
                throw OpenFailure("Expected an isolated cold launch with only preferences for ." + ext)
            }
            let preferences = profile.appendingPathComponent("preferences.json")
            let value = try JSONSerialization.jsonObject(with: Data(contentsOf: preferences))
            let canonical = try JSONSerialization.data(withJSONObject: value, options: .sortedKeys)
            guard canonical == Data(#"{"config":{"automaticUpdateChecks":false},"version":1}"#.utf8) else {
                throw OpenFailure("Expected only the version 1 automatic update opt-out for ." + ext)
            }

            let sentinel = Data("preserve existing preferences".utf8)
            try sentinel.write(to: preferences)
            do {
                _ = try ColdOpen.configuration(for: profile)
                throw OpenFailure("Accepted a preferences collision for ." + ext)
            } catch CocoaError.fileWriteFileExists {}
            guard try Data(contentsOf: preferences) == sentinel else {
                throw OpenFailure("Changed existing preferences for ." + ext)
            }
        }
        print("Passed all four cold-open configurations, preferences and collision checks.")
    }
}
