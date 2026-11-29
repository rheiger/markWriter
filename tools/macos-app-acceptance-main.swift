import Foundation

@main
struct MacOSAppAcceptanceMain {
    static func main() {
        do {
            let args = Array(CommandLine.arguments.dropFirst())
            if args.count == 2, ["--verify-html", "--verify-original-html"].contains(args[0]) {
                let report = try verifyMacOSAppExport(URL(fileURLWithPath: args[1]), edited: args[0] == "--verify-html")
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
                var output = try encoder.encode(report)
                output.append(0x0a)
                FileHandle.standardOutput.write(output)
            } else {
                try macOSAppRequire(args.count == 4, "Usage: macos-app-acceptance APP DMG RESULTS FIXTURES")
                try runMacOSAppAcceptance(app: URL(fileURLWithPath: args[0]), package: URL(fileURLWithPath: args[1]),
                                          results: URL(fileURLWithPath: args[2]), fixtures: URL(fileURLWithPath: args[3]))
            }
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(EXIT_FAILURE)
        }
    }
}
