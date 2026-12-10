import Foundation

func supportOSAggregateFixture(_ component: String) -> String? {
    let paddingBytes = 8192 - component.utf8.count
    guard paddingBytes > 0, let closingLine = component.range(of: "\n@enduml\n", options: .backwards) else {
        return nil
    }
    // Spend exactly the same bytes on bounded blank lines so the engine's
    // per-line limit cannot reject either of the first two diagrams.
    let lineBytes = 140
    let fullLine = String(repeating: " ", count: lineBytes - 1) + "\n"
    let remainder = paddingBytes % lineBytes
    let lastLine = remainder == 0 ? "" : String(repeating: " ", count: remainder - 1) + "\n"
    let padding = String(repeating: fullLine, count: paddingBytes / lineBytes) + lastLine
    let padded = component.replacingCharacters(in: closingLine, with: "\n" + padding + "@enduml\n")
    // PDFKit must be able to verify the full visible fallback of the third diagram.
    return [padded, padded, component].joined(separator: "\n")
}
