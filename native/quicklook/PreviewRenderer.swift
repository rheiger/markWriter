import CoreFoundation
import Foundation

// Isolated experiment: deliberately limited and never evaluates document-supplied HTML.
enum PreviewRenderer {
    static let limit = 1_048_576

    private static func escape(_ value: String) -> String {
        value.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }

    private static func page(_ body: String, numberedLines: Int = 0) -> String {
        let attributes = numberedLines > 0 ? " data-ql-numbered style=\"--ql-digits:\(String(numberedLines).count)\"" : ""
        return """
        <!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>body{font:16px -apple-system,system-ui;line-height:1.5;max-width:880px;margin:2em auto;padding:0 1em;color:CanvasText;background:Canvas;color-scheme:light dark}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:rgba(128,128,128,.12);padding:1em}p{white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;max-width:100%;margin:1em 0}th,td{border:1px solid GrayText;padding:.3em .6em;overflow-wrap:anywhere}th{background:rgba(128,128,128,.12)}:not(pre)>code{background:rgba(128,128,128,.12);padding:.1em .2em}.markdown-link{text-decoration:underline;text-decoration-style:dotted}.notice{opacity:.75}
        body[data-ql-numbered]{position:relative;padding-inline-start:calc(var(--ql-digits)*1ch + 2.4em)}
        [data-ql-line],.ql-line-end{position:absolute;left:.3em;width:calc(var(--ql-digits)*1ch + .5em);text-align:right;color:GrayText;font:normal 12px/1.8 ui-monospace,Menlo,monospace;-webkit-user-select:none;user-select:none}
         .ql-line-end{height:1.8em;background:Canvas;pointer-events:none}
        [data-ql-line]::before{content:attr(data-ql-line)}
        [data-ql-kind=block]::before{border-bottom:1px dashed currentColor}
        body[data-ql-numbered] pre{tab-size:4}
        math[display=block]{overflow-x:auto}</style></head><body\(attributes)>\(body)</body></html>
        """
    }

    private static func literal(_ text: String, notice: String, language: String? = nil) -> String {
        let attribute = language.map { " data-language=\"\(escape($0))\"" } ?? ""
        let content = sourceContent(text)
        return page("<p class=\"notice\">\(escape(notice))</p><pre\(attribute)>\(content)</pre>")
    }

    static func sourceText(_ data: Data, extension ext: String) -> String? {
        guard ext.lowercased() == "spec" else { return String(data: data, encoding: .utf8) }
        // Foundation drops a UTF-8 BOM, moving the 4 KiB boundary. Preserve all
        // bytes and reject lossy decoding even on macOS before String(validating:as:).
        let text = String(decoding: data, as: UTF8.self)
        return text.utf8.elementsEqual(data) ? text : nil
    }

    static func render(data: Data, extension ext: String, filename: String? = nil, lineNumbers: Bool = false) -> String {
        if data.count > limit {
            guard isMarkdown(ext) else { return page("<p>File exceeds the 1 MiB preview limit.</p>") }
            // Show an explicitly truncated literal prefix, never a partially
            // rendered fence. Trim at most three bytes if the cap splits UTF-8.
            let prefix = data.prefix(65_536)
            for trim in 0...3 {
                if let text = String(data: prefix.dropLast(trim), encoding: .utf8) {
                    let notice = "File exceeds the 1 MiB preview limit. Only the beginning is shown as truncated source; open the file to read it all."
                    return lineNumbers ? numberedSource(text, notice: notice) : literal(text, notice: notice)
                }
            }
            return page("<p>File exceeds the 1 MiB preview limit. Only UTF-8 text is supported.</p>")
        }
        let suffix = ext.lowercased()
        if suffix == "plist" && data.starts(with: "bplist00".utf8) {
            guard let xml = FinderBinaryPlist.xml(data) else {
                return page("<p>Binary property list could not be displayed within the preview limits.</p>")
            }
            return literal(xml, notice: "Decoded binary property list", language: "xml")
        }
        let objectiveSource = suffix == "m" || suffix == "mm"
        if (objectiveSource || suffix == "spec") && data.contains(where: isBinaryControl) {
            return page("<p>Binary data cannot be previewed as source. Only UTF-8 text is supported.</p>")
        }
        let exactTextName = filename.map { ["Dockerfile", ".gitignore", ".dockerignore"].contains($0) } ?? false
        if exactTextName || ["jsonb", "lock", "plist", "ps1", "bat"].contains(suffix),
           data.contains(where: { $0 < 32 && $0 != 9 && $0 != 10 && $0 != 13 }) {
            return page(suffix == "jsonb" ? "<p>Binary JSONB is not supported.</p>" : "<p>Only UTF-8 text is supported.</p>")
        }
        guard let text = sourceText(data, extension: suffix) else { return page("<p>Only UTF-8 text is supported.</p>") }
        if isMarkdown(ext) { return markdown(text, lineNumbers: lineNumbers) }
        switch filename {
        case "Dockerfile": return source(text, language: "dockerfile")
        case ".dockerignore", ".gitignore": return source(text, language: "ignore")
        case "flake.lock": return jsonSource(text, accepting: looksLikeFlakeLock)
        case "uv.lock":
            if looksLikeUVLock(text) { return source(text, language: "toml") }
            return literal(text, notice: "Unrecognized uv.lock format; showing literal text.")
        default: break
        }
        if let language = richSourceLanguage(suffix, text: text) { return source(text, language: language) }
        switch suffix {
        case "m", "mm":
            let reason = data.count > 128 * 1024 ? "Source exceeds the 128 KiB highlighting limit." :
                "No clear Objective-C or Objective-C++ declaration near the start of the file."
            return literal(text, notice: reason + " Showing literal text.")
        case "spec" where data.count > 128 * 1024:
            return literal(text, notice: "Source exceeds the 128 KiB highlighting limit. Showing literal text.")
        case "json":
            guard let result = JSONFormatter.format(text) else { return literal(text, notice: "Invalid JSON or formatting limit exceeded; showing Literal text.") }
            return page("<pre data-language=\"json\">\(sourceContent(result))</pre>")
        case "jsonb": return jsonSource(text)
        case "jsonl", "ndjson":
            let lines = normalizedLines(text)
            guard lines.count <= 2000 else { return literal(text, notice: "JSON Lines exceeds 2,000 lines; showing Literal text.") }
            var formatted = [String]()
            var total = 0
            for (index, line) in lines.enumerated() {
                if line.trimmingCharacters(in: .whitespaces).isEmpty { continue }
                let result: String
                let record: String
                if let value = JSONFormatter.format(line, outputLimit: 2_097_152 - total) {
                    result = "Line \(index + 1)\n\(value)"
                    record = "<p>Line \(index + 1)</p><pre data-language=\"json\">\(sourceContent(value))</pre>"
                } else {
                    result = "Line \(index + 1): invalid JSON or formatting limit exceeded\n\(line)"
                    record = "<p>Line \(index + 1): invalid JSON or formatting limit exceeded</p><pre>\(sourceContent(line))</pre>"
                }
                total += result.utf8.count + 2
                guard total <= 2_097_152 else { return literal(text, notice: "JSON Lines exceeds output limit; showing Literal text.") }
                formatted.append(record)
            }
            return page("<p class=\"notice\">JSON Lines</p>\(formatted.joined(separator: "\n"))")
        case "xml":
            if let formatted = SimpleXMLFormatter.format(text) {
                return page("<p class=\"notice\">Formatted XML (element-only subset)</p><pre data-language=\"xml\">\(sourceContent(formatted))</pre>")
            }
            return literal(text, notice: "Literal text; XML is invalid or outside the supported element-only subset.", language: "xml")
        case "plist":
            return literal(text, notice: "Unrecognized XML property list; showing literal text.")
        case "yaml", "yml":
            if let formatted = formatSimpleYAML(text) {
                return page("<p class=\"notice\">Formatted YAML (block mapping/list subset; syntax not validated)</p><pre data-language=\"yaml\">\(sourceContent(formatted))</pre>")
            }
            return literal(text, notice: "Literal text; quotes, block scalars, anchors, aliases, flow collections and other YAML constructs are not formatted.", language: "yaml")
        // Headers are ambiguous; treat .h as C without inferring its contents.
        case "h": return source(text, language: "c")
        case "cpp": return source(text, language: "cpp")
        case "js", "mjs": return source(text, language: "javascript")
        case "ts", "tsx": return source(text, language: "typescript")
        case "ps1": return source(text, language: "powershell")
        case "bat": return source(text, language: "dos")
        case "py": return source(text, language: "python")
        case "sql": return source(text, language: "sql")
        case "toml": return source(text, language: "toml")
        case "mk", "mak": return source(text, language: "makefile")
        case "" where ["makefile", "gnumakefile"].contains(filename?.lowercased() ?? ""):
            return source(text, language: "makefile")
        default: return literal(text, notice: "Unsupported file type; showing literal text.")
        }
    }

    static func richSourceLanguage(_ ext: String, text: String) -> String? {
        switch ext.lowercased() {
        case "c": return "c"
        case "spec":
            // The provider tries RTF before render(). Qualify both paths here.
            guard text.utf8.count <= 128 * 1024, !text.utf8.contains(where: isBinaryControl),
                  hasRPMPreamble(text) else { return nil }
            return "finder-rpmspec"
        case "m", "mm":
            // This path is also called before render() for selectable RTF.
            guard text.utf8.count <= 128 * 1024, !text.utf8.contains(where: isBinaryControl) else { return nil }
            return objectiveSourceLanguage(ext.lowercased(), text: text)
        case "rs": return "rust"
        case "swift": return "swift"
        case "sh", "bash": return "bash"
        case "css": return "css"
        case "plist" where hasXMLPlistHeader(text): return "xml"
        default: return nil
        }
    }

    private static func isBinaryControl(_ byte: UInt8) -> Bool {
        (byte < 32 && byte != 9 && byte != 10 && byte != 13) || byte == 127
    }

    // A narrow, literal subset. Never search past an unknown line, script,
    // directive or continuation for headers that might belong to its body.
    private static func hasRPMPreamble(_ text: String) -> Bool {
        var prefix = text.utf8.prefix(4096)
        if prefix.endIndex != text.utf8.endIndex {
            // Even an exact section name at the cut may be part of a longer line.
            if prefix.last == 13 { prefix = prefix.dropLast() } // May split CRLF.
            guard let end = prefix.lastIndex(where: { $0 == 10 || $0 == 13 }) else { return false }
            prefix = prefix[..<end]
        }
        let whitespace = CharacterSet(charactersIn: " \t")
        let required: Set<String> = ["name", "version", "release"]
        var seen = Set<String>()
        for raw in normalizedLines(String(decoding: prefix, as: UTF8.self)) {
            let line = raw.trimmingCharacters(in: whitespace)
            if line.isEmpty { continue }
            if line.hasPrefix("#!") || line.hasSuffix("\\") { return false }
            if line.hasPrefix("#") {
                // A macro in an RPM comment can consume subsequent lines.
                if line.contains("%{") || line.contains("%(") || line.contains("%[") { return false }
                continue
            }
            // Indented examples and YAML block strings can look like preambles.
            guard raw.first != " ", raw.first != "\t" else { return false }
            if line == "%description" || line == "%build" { return required.isSubset(of: seen) }
            guard let colon = line.firstIndex(of: ":") else { return false }
            let key = line[..<colon].lowercased()
            let value = line[line.index(after: colon)...].trimmingCharacters(in: whitespace)
            guard seen.insert(key).inserted else { return false }
            if required.contains(key) {
                let dist = "%{?dist}"
                let plain = key == "release" && value.hasSuffix(dist) ? String(value.dropLast(dist.count)) : value
                guard plain.range(of: #"\A[A-Za-z0-9_][A-Za-z0-9_+.~^-]*\z"#, options: .regularExpression) != nil else { return false }
            } else {
                // Allow ordinary metadata and simple references, not shell or nested macros.
                guard ["summary", "license", "url", "source", "source0"].contains(key),
                      !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      value.range(of: #"\A(?:[^|%{}$`<>\\]|%\{[A-Za-z_][A-Za-z_0-9]*\})+\z"#,
                                  options: .regularExpression) != nil else { return false }
            }
        }
        return false
    }

    // .m may also be MATLAB and .mm may be a mind map. Look for a source
    // directive or declaration at a line boundary, never arbitrary keywords
    // in prose. Explicit Markdown labels do not need filename detection.
    private static func objectiveSourceLanguage(_ suffix: String, text: String) -> String? {
        let header = String(decoding: text.utf8.prefix(4096), as: UTF8.self)
        let line = #"(?m)^\uFEFF?[ \t]*"#
        let objc = line + #"(?:#[ \t]*import[ \t]*[<"]|@(?:interface|implementation|protocol|class|import)[ \t]+\w|"#
            + #"@autoreleasepool\b|NSLog[ \t]*\([ \t]*@"|NSString[ \t]*\*|[-+][ \t]*\([\w \t*]+\)[ \t]*\w+[:; \t{])"#
        if header.range(of: objc, options: .regularExpression) != nil {
            return suffix == "mm" ? "objectivecpp" : "objectivec"
        }
        let cpp = line + #"(?:#[ \t]*include[ \t]*[<"]|constexpr[ \t]+\w|namespace[ \t]+\w+[ \t]*\{|"#
            + #"using[ \t]+(?:namespace[ \t]+\w|\w+[ \t]*(?:::|=))|template[ \t]*<|std::\w)"#
        if suffix == "mm", header.range(of: cpp, options: .regularExpression) != nil { return "objectivecpp" }
        return nil
    }

    static func declinesExtension(_ ext: String) -> Bool {
        // Installed apps may give these suffixes a UTType this extension handles.
        // Other providers may also map script modules or alternate script suffixes.
        ["cfg", "config", "psm1", "psd1", "cmd"].contains(ext.lowercased())
    }

    static func isMarkdown(_ ext: String) -> Bool {
        ["md", "markdown", "mdown", "mkd"].contains(ext.lowercased())
    }

    private static func escapedSource(_ text: String) -> String {
        let preserved = escape(text).replacingOccurrences(of: "\r", with: "&#13;")
        // An HTML parser otherwise drops the first newline immediately after <pre>.
        let firstLine = text.utf8.first.map { $0 == 10 || $0 == 13 } == true ? "<!---->" : ""
        return firstLine + preserved
    }

    // Long runs can overprint across WebKit's text nodes, or lose their
    // tail at a syntax style change even before the parser splits a node.
    // Break before escaping, between graphemes, without adding characters.
    private static func sourceContent(_ text: String) -> String {
        let interval = 4096
        guard text.utf8.count > interval else { return escapedSource(text) }
        var start = text.startIndex
        var runBytes = 0
        var result = ""
        for index in text.indices {
            let character = text[index]
            if character.isNewline || character == " " || character == "\t" {
                runBytes = 0
                continue
            }
            if runBytes >= interval {
                result += escapedSource(String(text[start..<index])) + "<wbr>"
                start = index
                runBytes = 0
            }
            runBytes += character.utf8.count
        }
        return result + escapedSource(String(text[start...]))
    }

    private static func source(_ text: String, language: String) -> String {
        page("<pre data-language=\"\(language)\">\(sourceContent(text))</pre>")
    }

    private static func jsonSource(_ text: String, accepting: (Any) -> Bool = { _ in true }) -> String {
        let json = text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
        guard JSONFormatter.format(json, accepting: accepting) != nil else {
            return literal(text, notice: "Unrecognized JSON or validation limit exceeded; showing literal text.")
        }
        return source(text, language: "json")
    }

    private static func looksLikeFlakeLock(_ value: Any) -> Bool {
        guard let lock = value as? [String: Any], let version = lock["version"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID(), version as? Int != nil,
              let root = lock["root"] as? String, let nodes = lock["nodes"] as? [String: Any] else { return false }
        return nodes[root] is [String: Any]
    }

    private static func looksLikeUVLock(_ text: String) -> Bool {
        let header = String(decoding: text.utf8.prefix(4096), as: UTF8.self)
        let lines = normalizedLines(header).map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("#") }
        guard let first = lines.first,
              first.range(of: #"^version\s*=\s*[0-9]+\s*(?:#.*)?$"#, options: .regularExpression) != nil else { return false }
        return lines.dropFirst().contains {
            $0 == "[[package]]" || $0.range(of: #"^(?:revision|requires-python)\s*="#,
                                            options: .regularExpression) != nil
        }
    }

    private static func hasXMLPlistHeader(_ text: String) -> Bool {
        // Recognize the header for lexical color. The XML is always rendered as text.
        let header = String(decoding: text.utf8.prefix(4096), as: UTF8.self)
        return header.range(of: #"^\uFEFF?\s*(?:<\?xml\b[^?]*\?>\s*)?(?:<!DOCTYPE\s+plist\b[^>]*>\s*)?<plist[\s>]"#,
                            options: .regularExpression) != nil
    }

    private static func normalizedLines(_ text: String) -> [String] {
        text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").components(separatedBy: "\n")
    }

    // Formats a narrow block-style subset, without parsing or resolving values.
    // Source indentation and every scalar lexeme are preserved.
    private static func formatSimpleYAML(_ text: String) -> String? {
        let lines = normalizedLines(text)
        guard lines.count <= 5000 else { return nil }
        let keyChars = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")
        let valueChars = CharacterSet.letters.union(.decimalDigits).union(.nonBaseCharacters)
            .union(CharacterSet(charactersIn: "_-. "))
        var result: [String] = []
        var group: [(String, String, String)] = []
        var groupPrefix: String?
        var formattedAny = false
        var outputBytes = 0
        func emit(_ line: String) -> Bool {
            outputBytes += line.utf8.count + 1
            guard outputBytes <= 2_097_152 else { return false }
            result.append(line)
            return true
        }
        func flush() -> Bool {
            let width = group.map { $0.1.utf8.count }.max() ?? 0
            for (prefix, key, value) in group {
                guard emit(prefix + key + String(repeating: " ", count: width - key.utf8.count) + ":" + value) else { return false }
            }
            group.removeAll(); groupPrefix = nil
            return true
        }
        for line in lines {
            let indentCount = line.prefix(while: { $0 == " " }).count
            guard indentCount <= 128 else { return nil }
            let indent = String(line.prefix(indentCount))
            let rest = String(line.dropFirst(indentCount))
            if rest.isEmpty || (indentCount == 0 && (rest == "---" || rest == "...")) {
                guard flush(), emit(line) else { return nil }
                continue
            }
            let listItem = rest == "-" || rest.hasPrefix("- ")
            let content = listItem ? String(rest.dropFirst(min(2, rest.count))) : rest
            let prefix = indent + (listItem ? "- " : "")
            if listItem && !content.contains(":") {
                guard content.unicodeScalars.allSatisfy({ valueChars.contains($0) }), flush(), emit(line) else { return nil }
                formattedAny = true
                continue
            }
            guard let colon = content.firstIndex(of: ":") else { return nil }
            let key = String(content[..<colon]).trimmingCharacters(in: CharacterSet(charactersIn: " "))
            let value = String(content[content.index(after: colon)...])
            guard !key.isEmpty, key != "-", key != "---", key.utf8.count <= 64,
                  key.unicodeScalars.allSatisfy({ keyChars.contains($0) }),
                  value.isEmpty || value.first == " ",
                  value.unicodeScalars.allSatisfy({ valueChars.contains($0) }) else { return nil }
            if let existing = groupPrefix, existing != prefix { guard flush() else { return nil } }
            groupPrefix = prefix
            group.append((prefix, key, value)); formattedAny = true
        }
        guard flush(), formattedAny else { return nil }
        return result.joined(separator: "\n")
    }

    private static func marker(_ line: Int, kind: String = "source") -> String {
        "<span aria-hidden=\"true\" data-ql-kind=\"\(kind)\" data-ql-line=\"\(line)\"></span>"
    }

    private static func numberedSource(_ text: String, notice: String) -> String {
        let lines = normalizedLines(text)
        let numbered = lines.prefix(4096).enumerated().map { marker($0.offset + 1) + sourceContent($0.element) }
        let extra = lines.count > 4096 ? "\n" + sourceContent(lines.dropFirst(4096).joined(separator: "\n")) : ""
        return page("<p class=\"notice\">\(escape(notice))</p><pre>\(numbered.joined(separator: "\n"))\(extra)</pre>", numberedLines: lines.count)
    }

    private static func markdown(_ text: String, lineNumbers: Bool) -> String {
        let lines = normalizedLines(text)
        if lineNumbers && lines.count > 4096 {
            return numberedSource(text, notice: "Large Markdown preview. Showing source with line numbers for the first 4,096 lines.")
        }
        func label(_ line: Int, kind: String = "source") -> String { lineNumbers ? marker(line, kind: kind) : "" }
        var codeStart = 0
        var body = "<p class=\"notice\">Basic Markdown preview. Tables, inline formatting and diagrams appear as source.</p>"
        var code: [String] = []
        var paragraph: [String] = []
        var fence: Character? = nil
        var fenceLength = 0
        var fenceInfo = ""
        func codeBlock(terminalNewline: Bool = false) -> String {
            let attribute = fenceInfo.isEmpty ? "" : " data-language=\"\(escape(fenceInfo))\""
            let rows = code.enumerated().map { label(codeStart + $0.offset, kind: "block") + sourceContent($0.element) }
            let end = terminalNewline && !rows.isEmpty ? "\n" : ""
            return "<pre><code\(attribute)>\(rows.joined(separator: "\n"))\(end)</code></pre>"
        }
        func flushParagraph() {
            if !paragraph.isEmpty { body += "<p>\(paragraph.joined(separator: "\n"))</p>"; paragraph.removeAll() }
        }
        for (index, line) in lines.enumerated() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            let marker = trimmed.first
            let run = marker.map { c in trimmed.prefix(while: { $0 == c }).count } ?? 0
            if let current = fence {
                if marker == current && run >= fenceLength && trimmed.dropFirst(run).trimmingCharacters(in: .whitespaces).isEmpty {
                    body += codeBlock(); code.removeAll(); fence = nil
                } else { code.append(line) }
            } else if (marker == "`" || marker == "~") && run >= 3 {
                flushParagraph()
                fence = marker
                fenceLength = run
                codeStart = index + 2
                fenceInfo = trimmed.dropFirst(run).split(whereSeparator: \.isWhitespace).first.map { String($0.prefix(64)).lowercased() } ?? ""
            } else if trimmed.isEmpty { flushParagraph() }
            else {
                let hashes = line.prefix(while: { $0 == "#" }).count
                if hashes > 0 && hashes <= 6 && line.dropFirst(hashes).first == " " {
                    flushParagraph(); body += "<h\(hashes)>\(label(index + 1))\(sourceContent(String(line.dropFirst(hashes + 1))))</h\(hashes)>"
                } else { paragraph.append(label(index + 1) + sourceContent(line)) }
            }
        }
        if fence != nil {
            // The final separator terminates the last code row. The empty
            // element from splitting at EOF has no separate source anchor.
            let terminalNewline = code.last == ""
            if terminalNewline { code.removeLast() }
            body += codeBlock(terminalNewline: terminalNewline)
        }
        flushParagraph()
        return page(body, numberedLines: lineNumbers ? lines.count : 0)
    }
}
