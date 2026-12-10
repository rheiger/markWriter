import AppKit
import CryptoKit
import Foundation
import UniformTypeIdentifiers

// This records file type resolution and the effective Open With application.
// It does not invoke Quick Look or inspect Finder's selected provider.
struct FileObservation: Codable {
    let fixtureSHA256: String
    let contentType: String?
    let extensionTypes: [String]
    let defaultApplication: String?
    let matchingPreviewTypes: [String]
    let expectedPreviewType: String?
}

func require(_ condition: Bool, _ message: String) throws {
    if !condition {
        throw NSError(domain: "Quick Look registration probe", code: 1,
                      userInfo: [NSLocalizedDescriptionKey: message])
    }
}

func propertyList(_ url: URL) throws -> [String: Any] {
    let data = try Data(contentsOf: url)
    return try PropertyListSerialization.propertyList(from: data, options: [], format: nil) as? [String: Any] ?? [:]
}

let markdownExtensions: Set<String> = ["md", "markdown", "mdown", "mkd"]
let tomlPreviewTypes: Set<String> = ["public.toml", "com.markwriter.toml-source"]

let expectedScriptTypes = [
    "example.ps1": "com.microsoft.powershell-script",
    "example.bat": "com.microsoft.batch-file",
]

func run() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    try require(args.count == 1 || args.count == 3,
                "Usage: quicklook-registration-probe FIXTURE_DIR [INSTALLED_APP BASELINE_JSON]")
    let fixtureDir = URL(fileURLWithPath: args[0], isDirectory: true)
    let workspace = NSWorkspace.shared
    let fixtures = try FileManager.default.contentsOfDirectory(at: fixtureDir,
                                                               includingPropertiesForKeys: [.isRegularFileKey])
    try require(!fixtures.isEmpty, "Expected staged registration fixtures")
    let previewTypes: [String]
    let baseline: [String: FileObservation]
    if args.count == 3 {
        let app = URL(fileURLWithPath: args[1], isDirectory: true)
        let extensionPlist = app.appendingPathComponent("Contents/PlugIns/MarkWriterQuickLook.appex/Contents/Info.plist")
        let plist = try propertyList(extensionPlist)
        let declarations = plist["NSExtension"] as? [String: Any]
        let attributes = declarations?["NSExtensionAttributes"] as? [String: Any]
        previewTypes = attributes?["QLSupportedContentTypes"] as? [String] ?? []
        try require(declarations?["NSExtensionPointIdentifier"] as? String == "com.apple.quicklook.preview",
                    "Expected the packaged Quick Look preview extension")
        try require([UTType.propertyList, .xmlPropertyList].allSatisfy { previewTypes.contains($0.identifier) },
                    "Expected the Apple property-list declarations for generic and XML metadata")
        try require(previewTypes.contains(UTType.data.identifier),
                    "Expected the exact-name fallback for otherwise untyped documents")
        try require(previewTypes.contains("public.mpeg-2-transport-stream"), "Missing shared .ts preview type")
        try require(["public.c-source", "public.swift-source", "com.markwriter.rust-source"].allSatisfy(previewTypes.contains),
                    "Missing a narrow C, Swift, or Rust Quick Look type")
        let excludedTypes = [UTType.item, .text, .plainText, .script, .movie,
                             .binaryPropertyList, .sourceCode]
        try require(excludedTypes.allSatisfy { !previewTypes.contains($0.identifier) },
                    "Found an excluded type in the packaged preview declarations")
        let hostPlist = try propertyList(app.appendingPathComponent("Contents/Info.plist"))
        let editors = hostPlist["CFBundleDocumentTypes"] as? [[String: Any]]
        let markdown = editors?.first { ($0["LSItemContentTypes"] as? [String]) == ["net.daringfireball.markdown", "com.markwriter.markdown-alias"] }
        try require(markdown?["CFBundleTypeRole"] as? String == "Editor" &&
                    markdown?["LSHandlerRank"] as? String == "Default" &&
                    Set(markdown?["CFBundleTypeExtensions"] as? [String] ?? []) == markdownExtensions,
                    "Expected the default-rank Markdown editor and its supported suffixes")
        let imports = hostPlist["UTImportedTypeDeclarations"] as? [[String: Any]] ?? []
        try require(tomlPreviewTypes.isSubset(of: previewTypes),
                    "Expected both the existing and fallback TOML preview types")
        try require(!imports.contains { $0["UTTypeIdentifier"] as? String == "public.toml" },
                    "The host must not replace existing public.toml filename tags")
        let toml = imports.filter { $0["UTTypeIdentifier"] as? String == "com.markwriter.toml-source" }
        let tomlTags = toml.first?["UTTypeTagSpecification"] as? [String: Any]
        try require(toml.count == 1 && tomlTags?["public.filename-extension"] as? [String] == ["toml"] &&
                    toml.first?["UTTypeConformsTo"] as? [String] == ["public.toml", "public.text"],
                    "Expected the narrow fallback TOML type")
        for (name, identifier) in expectedScriptTypes {
            let declarations = imports.filter { $0["UTTypeIdentifier"] as? String == identifier }
            let tags = declarations.first?["UTTypeTagSpecification"] as? [String: Any]
            try require(declarations.count == 1 &&
                        tags?["public.filename-extension"] as? [String] == [(name as NSString).pathExtension] &&
                        previewTypes.contains(identifier), "Missing or overbroad preview declaration for \(name)")
        }
        baseline = try JSONDecoder().decode([String: FileObservation].self,
                                          from: Data(contentsOf: URL(fileURLWithPath: args[2])))
    } else {
        previewTypes = []
        baseline = [:]
    }

    var results: [String: FileObservation] = [:]
    var violations: [String] = []
    if args.count == 3 {
        try require(Set(fixtures.map(\.lastPathComponent)) == Set(baseline.keys),
                    "Synthetic fixture set changed after registration")
    }
    for url in fixtures.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
        let name = url.lastPathComponent
        try require(try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true,
                    "Expected a regular synthetic fixture: \(name)")
        let digest = SHA256.hash(data: try Data(contentsOf: url)).map { String(format: "%02x", $0) }.joined()
        if let prior = baseline[name] {
            try require(prior.fixtureSHA256 == digest, "Synthetic fixture changed: \(name)")
        }
        let ext = url.pathExtension
        let type = try url.resourceValues(forKeys: [.contentTypeKey]).contentType
        let editor = workspace.urlForApplication(toOpen: url)?.resolvingSymlinksInPath()
        let matchingPreviewTypes = previewTypes.filter { identifier in
            guard let type, let declared = UTType(identifier) else { return false }
            if declared == .data { return type == .data && ["Dockerfile", ".gitignore", ".dockerignore"].contains(name) }
            if type.conforms(to: .propertyList), type != .xmlPropertyList, ext.lowercased() != "plist" { return false }
            return type.conforms(to: declared)
        }
        let current = FileObservation(
            fixtureSHA256: digest,
            contentType: type?.identifier,
            extensionTypes: ext.isEmpty ? [] : UTType.types(tag: ext, tagClass: .filenameExtension,
                                                          conformingTo: nil).map(\.identifier),
            defaultApplication: editor?.path,
            matchingPreviewTypes: matchingPreviewTypes,
            expectedPreviewType: expectedScriptTypes[name]
        )
        results[name] = current

        // A Markdown editor registration must preserve editors for other formats.
        if let prior = baseline[name], !markdownExtensions.contains(ext.lowercased()) {
            if let original = prior.defaultApplication, current.defaultApplication != original {
                violations.append("Existing default application changed for \(name)")
            }
            if let editor, Bundle(url: editor)?.bundleIdentifier == "com.markwriter.app" {
                violations.append("MarkWriter became the default for \(name)")
            }
        }
        // If a host already declares a competing script type, report the
        // actual match and preserve its defaults instead of requiring priority.
        if let expected = expectedScriptTypes[name], let prior = baseline[name],
           prior.extensionTypes.allSatisfy({ $0.hasPrefix("dyn.") || $0 == expected }),
           !matchingPreviewTypes.contains(expected) {
            violations.append("\(name) resolves to \(current.contentType ?? "no content type"); expected \(expected)")
        }
        if markdownExtensions.contains(ext.lowercased()), baseline[name] != nil,
           !matchingPreviewTypes.contains(where: { ["net.daringfireball.markdown", "com.markwriter.markdown-alias"].contains($0) }) {
            violations.append("No Markdown preview type for \(name): \(current.contentType ?? "unknown")")
        }
        if name == "example.toml", baseline[name] != nil, tomlPreviewTypes.isDisjoint(with: matchingPreviewTypes) {
            violations.append("example.toml resolves to \(current.contentType ?? "no content type"); expected a TOML preview type")
        }
        if name == "example.ts", let prior = baseline[name], prior.contentType != current.contentType {
            violations.append("The ambiguous .ts content type changed")
        }
    }

    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    FileHandle.standardOutput.write(try encoder.encode(results))
    FileHandle.standardOutput.write(Data("\n".utf8))
    try require(violations.isEmpty, violations.sorted().joined(separator: "\n"))
}

do {
    try run()
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
}
