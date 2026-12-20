import Foundation
import UniformTypeIdentifiers

func check(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() { fputs("FAIL: \(message)\n", stderr); exit(1) }
}
let previewDeclarations = [UTType.data.identifier, UTType.json.identifier]
for name in FinderFileRoute.exactNames {
    check(FinderFileRoute.accepts(.data, filename: name, declarations: previewDeclarations), "named generic file accepted")
}
check(!FinderFileRoute.accepts(.data, filename: "OtherFile", declarations: previewDeclarations), "other generic file declined")
check(!FinderFileRoute.accepts(.png, filename: "Dockerfile", declarations: previewDeclarations), "image with an allowed name declined")
check(!FinderFileRoute.accepts(.movie, filename: "example.mov", declarations: previewDeclarations), "media declined before reading")
check(FinderFileRoute.accepts(.json, filename: "compact.json", declarations: previewDeclarations), "narrow declaration preserved")
let markdown = PreviewRenderer.render(data: Data("# Title\n\n<script>alert(1)</script>\n\n```js\nx < y\n```".utf8), extension: "md")
check(markdown.contains("<h1>Title</h1>"), "Markdown heading")
check(markdown.contains("&lt;script&gt;"), "HTML escaped")
check(markdown.contains("<pre><code data-language=\"js\">x &lt; y"), "fenced code")
check(!markdown.contains("<script>"), "no active script")
let json = PreviewRenderer.render(data: Data("{\"b\":2,\"a\":1}".utf8), extension: "json")
check(json.contains("&quot;a&quot; : 1"), "formatted JSON")
let jsonl = PreviewRenderer.render(data: Data("{\"a\":1}\n[1,2]".utf8), extension: "jsonl")
check(jsonl.contains("JSON Lines") && jsonl.contains("&quot;a&quot; : 1"), "formatted JSONL")
check(PreviewRenderer.render(data: Data("{broken".utf8), extension: "json").contains("Invalid JSON"), "invalid JSON fallback")
check(PreviewRenderer.render(data: Data("a: &lt;".utf8), extension: "yaml").contains("Literal text"), "YAML literal fallback")
check(PreviewRenderer.render(data: Data(repeating: 65, count: 1_048_577), extension: "md").contains("1 MiB"), "size limit")
let oversizedPrefix = "```dbml\nTable example {\n name text // <script>&\n}\n" + String(repeating: "x", count: 65_536)
let oversizedPage = PreviewRenderer.render(data: Data(oversizedPrefix.utf8) + Data(repeating: 65, count: PreviewRenderer.limit), extension: "md")
check(oversizedPage.contains("truncated") && oversizedPage.contains("Table example") && oversizedPage.contains("&lt;script&gt;&amp;"), "oversized Markdown shows escaped and explicitly truncated source")
check(!oversizedPage.contains("data-language=") && !oversizedPage.contains("<script>"), "oversized Markdown never enriches a partial fence")
let boundaryPrefix = String(repeating: "a", count: 65_535) + "€" + String(repeating: "z", count: PreviewRenderer.limit)
let boundaryPage = PreviewRenderer.render(data: Data(boundaryPrefix.utf8), extension: "md")
check(boundaryPage.contains("truncated") && boundaryPage.replacingOccurrences(of: "<wbr>", with: "").contains(String(repeating: "a", count: 65_535) + "</pre>"), "UTF-8 prefix ends safely at a multibyte boundary")
var invalidPrefix = Data([0xff]); invalidPrefix.append(Data(repeating: 65, count: PreviewRenderer.limit))
check(PreviewRenderer.render(data: invalidPrefix, extension: "md").contains("UTF-8"), "invalid oversized Markdown is not decoded lossily")
check(PreviewRenderer.render(data: Data([0xff]), extension: "md").contains("UTF-8"), "encoding fallback")
check(PreviewRenderer.render(data: Data("x".utf8), extension: "other").contains("Unsupported"), "unknown type fallback")
let xml = PreviewRenderer.render(data: Data("<root><item>value</item><empty/></root>".utf8), extension: "xml")
check(xml.contains("Formatted XML") && xml.contains("  &lt;item&gt;value&lt;/item&gt;"), "element-only XML formatting")
let mixed = PreviewRenderer.render(data: Data("<p>hello <b>world</b></p>".utf8), extension: "xml")
check(mixed.contains("Literal text"), "mixed XML falls back")
let entity = PreviewRenderer.render(data: Data("<!DOCTYPE a [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><a>&x;</a>".utf8), extension: "xml")
check(entity.contains("Literal text") && !entity.contains("Formatted XML"), "DTD falls back")
check(PreviewRenderer.render(data: Data("<a><b></a>".utf8), extension: "xml").contains("Literal text"), "invalid XML falls back")
check(PreviewRenderer.render(data: Data("<a x=\"1\"/>".utf8), extension: "xml").contains("Literal text"), "attributes fall back")
check(PreviewRenderer.render(data: Data((String(repeating: "<a>", count: 65) + String(repeating: "</a>", count: 65)).utf8), extension: "xml").contains("Literal text"), "deep XML falls back")
check(PreviewRenderer.render(data: Data("<?xml version=\"1.0\"?><a/>".utf8), extension: "xml").contains("Literal text"), "XML declaration falls back")
print("Quick Look renderer tests passed")
let faithful = PreviewRenderer.render(data: Data("{\"n\":9007199254740993,\"n\":1.234567890123456789}".utf8), extension: "json")
check(faithful.contains("9007199254740993") && faithful.contains("1.234567890123456789") && faithful.components(separatedBy: "&quot;n&quot;").count == 3, "JSON lexemes and duplicate keys retained")
let deepJSON = String(repeating: "[", count: 40) + "0" + String(repeating: "]", count: 40)
check(PreviewRenderer.render(data: Data(deepJSON.utf8), extension: "json").contains("Literal text"), "deep JSON falls back")
let partial = PreviewRenderer.render(data: Data("{\"x\":1}\r\nBAD\n[2]\r3".utf8), extension: "jsonl")
check(partial.contains("Line 2: invalid JSON") && partial.contains("Line 3") && partial.contains("Line 4"), "JSONL independent records and line numbers")
let crlf = PreviewRenderer.render(data: Data("first\r\nsecond\r\n\r\nthird".utf8), extension: "md")
check(crlf.contains("first\nsecond</p><p>third"), "CRLF Markdown has no extra paragraph")
let testDir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: testDir, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: testDir) }
let ordinary = testDir.appendingPathComponent("file.md")
try Data("hello".utf8).write(to: ordinary)
let readResult = try SafeFileReader.read(ordinary)
check(readResult == Data("hello".utf8), "regular file read")
let symlink = testDir.appendingPathComponent("link.md")
try FileManager.default.createSymbolicLink(at: symlink, withDestinationURL: ordinary)
check((try? SafeFileReader.read(symlink)) == nil, "symlink rejected")
let fifo = testDir.appendingPathComponent("fifo.md")
check(mkfifo(fifo.path, 0o600) == 0, "create FIFO fixture")
check((try? SafeFileReader.read(fifo)) == nil, "FIFO rejected without blocking")
print("Additional fidelity and file safety tests passed")
check(JSONFormatter.format("[1,2,3]", outputLimit: 5) == nil, "JSON output cap")
check(JSONFormatter.format("[1,] ") == nil, "invalid JSON syntax rejected")
let unicodeLines = PreviewRenderer.render(data: Data("\"a\u{2028}b\"\ntrue".utf8), extension: "jsonl")
check(unicodeLines.contains("Line 2") && !unicodeLines.contains("Line 3"), "JSONL splits only CR and LF")
let largeFile = testDir.appendingPathComponent("large.md")
try Data(repeating: 65, count: PreviewRenderer.limit + 100).write(to: largeFile)
let largeRead = try SafeFileReader.read(largeFile)
check(largeRead.count == PreviewRenderer.limit + 1, "bounded file read")
print("Additional boundary tests passed")
let simpleYAML = PreviewRenderer.render(data: Data("short: 0001\nlonger_key: false\n---\nthird: 12.30\nlongest_key: text\n".utf8), extension: "yaml")
check(simpleYAML.contains("Formatted YAML") && simpleYAML.contains("short     : 0001") && simpleYAML.contains("third      : 12.30"), "YAML simple mappings aligned without scalar conversion across documents")
let aliasesYAML = PreviewRenderer.render(data: Data("base: &base value\ncopy: *base".utf8), extension: "yml")
check(aliasesYAML.contains("Literal text") && aliasesYAML.contains("aliases"), "YAML anchors and aliases explicit fallback")
let blockYAML = PreviewRenderer.render(data: Data("text: |\n  untouched".utf8), extension: "yaml")
check(blockYAML.contains("Literal text") && blockYAML.contains("  untouched"), "YAML block scalar literal fallback")
let nestedYAML = PreviewRenderer.render(data: Data("outer:\n  inner: value".utf8), extension: "yaml")
check(nestedYAML.contains("Formatted YAML"), "nested YAML supported")
print("YAML tests passed")

let yamlIndicator = PreviewRenderer.render(data: Data("-: a\nlong: b".utf8), extension: "yaml")
check(yamlIndicator.contains("Literal text"), "YAML sequence indicator key falls back")
let yamlMarkerKey = PreviewRenderer.render(data: Data("---: a\nlong: b".utf8), extension: "yaml")
check(yamlMarkerKey.contains("Literal text"), "YAML document indicator key falls back")
let yamlTooMany = Array(repeating: "key: value", count: 5001).joined(separator: "\n")
check(PreviewRenderer.render(data: Data(yamlTooMany.utf8), extension: "yaml").contains("Literal text"), "YAML line bound")
print("YAML boundary tests passed")
let nestedCommon = "service:\n  name: web\n  enabled: true\n  ports:\n    - 080\n    - 443\n  labels:\n    env: prod\n    region_code: eu\nworkers:\n  - name: first\n    retries: 0002\n  - name: second\n    retries: 3\n"
let nestedPage = PreviewRenderer.render(data: Data(nestedCommon.utf8), extension: "yaml")
check(nestedPage.contains("Formatted YAML") && nestedPage.contains("    env        : prod") && nestedPage.contains("    - 080"), "nested mappings and lists")
let yamlFlow = PreviewRenderer.render(data: Data("options: [one, two]".utf8), extension: "yaml")
check(yamlFlow.contains("Literal text"), "flow YAML falls back")
let quotedYAML = PreviewRenderer.render(data: Data("name: \\\"quoted\\\"".utf8), extension: "yaml")
check(quotedYAML.contains("Literal text"), "quoted YAML falls back")
print("Nested YAML tests passed")

// Reuse the synthetic Finder acceptance fixtures at the Swift renderer layer.
let structuredFixtures = URL(fileURLWithPath: "native/quicklook/tests/fixtures/structured", isDirectory: true)
let expectedStructuredFragments: [(name: String, fragments: [String])] = [
    ("compact.json", ["data-language=\"json\"", "\n  &quot;key&quot; : 9007199254740993",
                      "\n    &quot;ready&quot; : true", "JSON-FINAL Grüße &lt;item&gt; &amp; 日本語"]),
    ("partial.jsonl", ["JSON Lines", "Line 2: invalid JSON", "broken &lt;record&gt;&amp;",
                       "Line 3</p><pre data-language=\"json\">", "JSONL-FINAL Grüße &lt;item&gt; &amp; 日本語"]),
    ("element.xml", ["Formatted XML", "data-language=\"xml\"", "\n  &lt;first&gt;ready&lt;/first&gt;",
                     "XML-ELEMENT-FINAL Grüße 日本語"]),
    ("mixed.xml", ["Literal text", "data-language=\"xml\"", "&lt;node&gt;inside&lt;/node&gt;",
                   "XML-MIXED-FINAL Grüße &amp;amp; 日本語"]),
    ("multi-document.yaml", ["Formatted YAML", "data-language=\"yaml\"", "short : 0001",
                             "\n---\n", "  ready   : true", "YAML-BLOCK-FINAL 日本語", "  - Café"]),
    ("flow-anchor.yml", ["Literal text", "data-language=\"yaml\"", "\nbase: &amp;base [one, two]",
                         "\ncopy: *base\n---\n", "YAML-LITERAL-FINAL Grüße &lt;item&gt; &amp; 日本語"]),
]
for (name, fragments) in expectedStructuredFragments {
    let fixture = structuredFixtures.appendingPathComponent(name)
    let data = try Data(contentsOf: fixture)
    let suffixes = name == "partial.jsonl" ? ["jsonl", "ndjson"] : [fixture.pathExtension]
    for suffix in suffixes {
        let page = PreviewRenderer.render(data: data, extension: suffix)
        for fragment in fragments {
            check(page.contains(fragment), "\(name) as \(suffix) retains expected preview fragment: \(fragment)")
        }
    }
}
let overBudgetJSONLines = String(repeating: "{}\n", count: 2_000) + #"{"final":"JSONL-LIMIT-FINAL"}"#
let overBudgetJSONLinesPage = PreviewRenderer.render(data: Data(overBudgetJSONLines.utf8), extension: "jsonl")
check(overBudgetJSONLinesPage.contains("JSON Lines exceeds 2,000 lines; showing Literal text.") &&
      overBudgetJSONLinesPage.contains("JSONL-LIMIT-FINAL") &&
      !overBudgetJSONLinesPage.contains("data-language="), "over-budget JSONL stays literal with its final record")
print("Structured Finder fixture renderer tests passed")

let alignedUnicodeYAML = PreviewRenderer.render(data: Data("key  : café\nlonger: 漢字".utf8), extension: "yml")
check(alignedUnicodeYAML.contains("Formatted YAML") && alignedUnicodeYAML.contains("key   : café") && alignedUnicodeYAML.contains("longer: 漢字"), "already aligned keys and Unicode words retain scalar text")

let displayXML = "<?xml version=\"1.0\"?><root type=\"demo\">&amp;</root>"
let displayXMLPage = PreviewRenderer.render(data: Data(displayXML.utf8), extension: "xml")
check(displayXMLPage.contains("<pre data-language=\"xml\">&lt;?xml"), "XML literal fallback remains eligible for lexical highlighting")
check(displayXMLPage.contains("&amp;amp;"), "XML fallback preserves entity spelling")

for (ext, filename, language) in [("SH", "example.SH", "bash"), ("py", "example.py", "python"),
                                 ("sql", "example.sql", "sql"), ("mk", "rules.mk", "makefile"),
                                 ("", "Makefile", "makefile"), ("", "GNUmakefile", "makefile")] {
    let page = PreviewRenderer.render(data: Data("<script>&".utf8), extension: ext, filename: filename)
    check(page.contains("<pre data-language=\"\(language)\">&lt;script&gt;&amp;"), "escaped standalone \(filename)")
}
check(PreviewRenderer.render(data: Data("hello".utf8), extension: "", filename: "README").contains("Unsupported"), "unrelated extensionless file")

let exactCSS = "\r\n\t/* keep spaces */  \r\n\r\n.sample{height:10px} \t \r\n"
let exactCSSPage = PreviewRenderer.render(data: Data(exactCSS.utf8), extension: "css")
check(exactCSSPage.contains("<pre data-language=\"css\"><!---->&#13;\n\t/* keep spaces */  &#13;\n&#13;\n.sample{height:10px} \t &#13;\n</pre>"),
      "standalone source preserves first blank line, CRLF, tabs and trailing spaces in its HTML")
let malformedTOML = PreviewRenderer.render(data: Data("[broken\nvalue = \"<script>&\"".utf8), extension: "TOML", filename: "bad.TOML")
check(malformedTOML.contains("<pre data-language=\"toml\">[broken") && malformedTOML.contains("&lt;script&gt;&amp;") && !malformedTOML.contains("<script>"), "malformed TOML stays escaped and eligible for highlighting")
let longTOML = String(repeating: "key = 12345\n", count: 4096) + "final_sentinel = true\n"
let longTOMLPage = PreviewRenderer.render(data: Data(longTOML.utf8), extension: "toml")
check(longTOMLPage.contains("data-language=\"toml\"") && longTOMLPage.contains("final_sentinel = true"), "long standalone TOML retains final sentinel")
check(PreviewRenderer.render(data: Data(repeating: 65, count: PreviewRenderer.limit + 1), extension: "toml").contains("1 MiB"), "oversized TOML is bounded")

for (ext, language) in [("h", "c"), ("c", "c"), ("RS", "rust"), ("swift", "swift"), ("cpp", "cpp"),
                        ("js", "javascript"), ("css", "css")] {
    let page = PreviewRenderer.render(data: Data("<tag>& final_sentinel".utf8), extension: ext)
    check(page.contains("data-language=\"\(language)\"") && page.contains("&lt;tag&gt;&amp; final_sentinel"), "\(ext) source is escaped and requests \(language)")
}

for (ext, language, source) in [
    ("TSX", "typescript", "export const label = <span>Grüße & 日本語</span>;"),
    ("mjs", "javascript", #"export const label = "<span>Grüße & 日本語</span>";"#)
] {
    let page = PreviewRenderer.render(data: Data(source.utf8), extension: ext)
    check(page.contains("data-language=\"\(language)\"") &&
        page.contains("&lt;span&gt;Grüße &amp; 日本語&lt;/span&gt;"), "\(ext) source is escaped and requests \(language)")
    check(PreviewRenderer.render(data: Data([0xff]), extension: ext).contains("UTF-8"), "\(ext) invalid UTF-8 notice")
    check(PreviewRenderer.render(data: Data(repeating: 65, count: PreviewRenderer.limit + 1), extension: ext).contains("1 MiB"),
        "\(ext) oversized input notice")
}
let extensionPlist = try PropertyListSerialization.propertyList(
    from: Data(contentsOf: URL(fileURLWithPath: "native/quicklook/Info.plist")), format: nil) as? [String: Any]
let qlExtension = extensionPlist?["NSExtension"] as? [String: Any]
let qlAttributes = qlExtension?["NSExtensionAttributes"] as? [String: Any]
let qlTypes = qlAttributes?["QLSupportedContentTypes"] as? [String] ?? []
for (suffix, type, language) in [("m", UTType.objectiveCSource, "objectivec"),
                                 ("MM", UTType.objectiveCPlusPlusSource, "objectivecpp")] {
    let name = "Example." + suffix
    check(FinderFileRoute.accepts(type, filename: name, declarations: qlTypes), "exact Objective-C UTI for \(name)")
    check(!FinderFileRoute.accepts(type, filename: name, declarations: previewDeclarations), "public.data does not cover \(name)")
    check(!FinderFileRoute.accepts(.cSource, filename: name, declarations: qlTypes), "competing UTI for \(name) declined")
    check(!FinderFileRoute.accepts(type, filename: "Other.h", declarations: qlTypes), "unrelated suffix declined")
    let sample = "\u{FEFF}\t#import <Foundation/Foundation.h>\r\n@interface Marker : NSObject\r\n@end\r\n"
    check(PreviewRenderer.richSourceLanguage(suffix, text: sample) == language, "selectable source route for \(name)")
    let malformed = "@implementation Marker\nNSString *s = @\"<script>& 🧪"
    let page = PreviewRenderer.render(data: Data(malformed.utf8), extension: suffix)
    check(page.contains("data-language=\"\(language)\"") && page.contains("&lt;script&gt;&amp; 🧪") && !page.contains("<script>"),
          "incomplete \(name) source remains inert")
    for control in ["\0", "\u{1b}", "\u{7f}"] {
        let binary = sample + control
        check(PreviewRenderer.richSourceLanguage(suffix, text: binary) == nil, "binary \(name) cannot take the RTF shortcut")
        check(PreviewRenderer.render(data: Data(binary.utf8), extension: suffix).contains("Binary data"), "binary \(name) notice")
    }
    check(PreviewRenderer.render(data: Data([0xff]), extension: suffix).contains("UTF-8"), "invalid UTF-8 \(name)")
    let oversized = sample + String(repeating: "x", count: 128 * 1024) + "FINAL"
    let literal = PreviewRenderer.render(data: Data(oversized.utf8), extension: suffix)
    check(literal.contains("128 KiB") && literal.contains("FINAL") && !literal.contains("data-language="), "large \(name) stays literal")
    let unwrapped = literal.replacingOccurrences(of: "<wbr>", with: "")
    check(literal.contains("<wbr>") && unwrapped.contains(String(repeating: "x", count: 128 * 1024) + "FINAL"),
          "large \(name) adds only soft breaks to the long token")
    check(PreviewRenderer.render(data: Data(repeating: 65, count: PreviewRenderer.limit + 1), extension: suffix).contains("1 MiB"),
          "oversized \(name) notice")
}
for (suffix, text) in [("m", "\r\n% @interface Marker\r\nfunction y = double(x)\r\ny = x*2;\r\nend"),
                       ("m", "ordinary prose with @implementation in it"),
                       ("mm", "using plain language to describe a mind map"),
                       ("mm", "<map version=\"1.0\"><node TEXT=\"@interface Marker\"/></map>"),
                       ("m", String(repeating: " ", count: 4096) + "\n@interface Marker")] {
    let page = PreviewRenderer.render(data: Data(text.utf8), extension: suffix)
    check(page.contains("Showing literal text") && !page.contains("data-language="), "ambiguous .\(suffix) stays literal")
    if text.hasPrefix("\r\n") { check(page.contains("<pre><!---->&#13;\n% @interface Marker"), "literal CRLF preserved") }
}
check(PreviewRenderer.richSourceLanguage("m", text: "- (NSString *)name { return @\"Title\"; }") == "objectivec", "standalone Objective-C method")
check(PreviewRenderer.richSourceLanguage("mm", text: "constexpr int count = 42;") == "objectivecpp", "C++ source in an .mm file")
check(PreviewRenderer.richSourceLanguage("m", text: "constexpr int count = 42;") == nil, "C++ alone is not an Objective-C declaration")
let edgeRun = String(repeating: "a", count: 4095)
let cluster = "👩‍🔬"
let hostile = "\r\n" + edgeRun + cluster + "<wbr>&\"</pre><script>\r\n" + edgeRun + "e\u{301}b\n"
let longLiteral = hostile + String(repeating: "z", count: 65_536) + "\r\nlast\n\n"
let longPage = PreviewRenderer.render(data: Data(longLiteral.utf8), extension: "mm")
check(longPage.contains("<pre><!---->&#13;\n" + edgeRun + cluster + "<wbr>&lt;wbr&gt;&amp;&quot;&lt;/pre&gt;&lt;script&gt;&#13;\n") &&
      longPage.contains("e\u{301}<wbr>b\n") && longPage.contains("&#13;\nlast\n\n</pre>"),
      "soft breaks preserve whole graphemes, escaped markup and original line endings")
for sample in [String(repeating: "x", count: 4_096), String(repeating: "🧪", count: 1_024),
               String(repeating: "word\tword word\r\n", count: 6000)] {
    check(!PreviewRenderer.render(data: Data(sample.utf8), extension: "m").contains("<wbr>"),
          "short and whitespace-bounded source keep the existing markup")
}
let longRun = String(repeating: "x", count: 70_000) + "FINAL"
let declaration = "@interface Marker : NSObject\n- (void)show;\n@end\n" +
    "@implementation Marker\n- (void)show { NSLog(@\"Café\"); }\n@end\n"
for (suffix, language) in [("m", "objectivec"), ("mm", "objectivecpp"), ("c", "c"), ("swift", "swift"), ("css", "css")] {
    let source = declaration + longRun
    let page = PreviewRenderer.render(data: Data(source.utf8), extension: suffix)
    check(page.contains("<pre data-language=\"\(language)\">") &&
          page.components(separatedBy: "<wbr>").count - 1 == 17 &&
          page.replacingOccurrences(of: "<wbr>", with: "").contains(longRun + "</pre>"),
          "recognized \(suffix) has a complete, wrappable HTML fallback even below the color limit")
}
for count in [4_095, 4_096, 4_097, 16_384, 65_535, 65_536, 65_537] {
    let token = String(repeating: "x", count: count)
    let source = declaration + token
    let page = PreviewRenderer.render(data: Data(source.utf8), extension: "m")
    check(page.components(separatedBy: "<wbr>").count - 1 == (count - 1) / 4096 &&
          page.replacingOccurrences(of: "<wbr>", with: "").contains(token + "</pre>"),
          "soft breaks follow the unbroken run at \(count) bytes")
}
for (suffix, source, marker) in [
    ("json", "{\"a\":\"\(longRun)\"}", "&quot;a&quot; : &quot;"),
    ("jsonl", "\"\(longRun)\"\ntrue", "Line 2</p>"),
    ("ndjson", longRun, "Line 1: invalid JSON"),
    ("xml", "<a>\(longRun)</a>", "Formatted XML"),
    ("xml", "<a b=\"\(longRun)\"/>", "Literal text"),
    ("yaml", "key: \(longRun)", "Formatted YAML"),
    ("yml", "key: \"\(longRun)\"", "Literal text")
] {
    let page = PreviewRenderer.render(data: Data(source.utf8), extension: suffix)
    check(page.contains(marker) && page.contains("<wbr>") &&
          page.replacingOccurrences(of: "<wbr>", with: "").contains(longRun),
          "\(suffix) preserves the long value in \(marker)")
}
let shorterWord = String(repeating: "x", count: 23_000)
let literalStyles = "**" + shorterWord + "**`" + shorterWord + "`FINAL"
for numbered in [false, true] {
    let page = PreviewRenderer.render(data: Data(literalStyles.utf8), extension: "md", lineNumbers: numbered)
    check(page.contains("<wbr>") && page.replacingOccurrences(of: "<wbr>", with: "").contains(literalStyles),
          "basic Markdown wraps long words before the parser split in both gutter modes")
}
let pairedLines = String(repeating: "a", count: 40_000) + "\n" + String(repeating: "b", count: 40_000)
for (markdown, numbered, expected) in [
    ("~~~c\n" + pairedLines + "\n~~~", false, pairedLines),
    ("~~~c\n" + longRun + "\n~~~", true, longRun),
    ("    " + longRun, false, longRun),
    ("# " + longRun, false, "<h1>" + longRun + "</h1>"),
    ("###### " + longRun, true, longRun + "</h6>"),
    ("intro\n\n" + longRun, true, longRun + "</p>"),
    (longRun + String(repeating: "\n", count: 4096) + longRun, true, longRun)
] {
    let page = PreviewRenderer.render(data: Data(markdown.utf8), extension: "md", lineNumbers: numbered)
    let unwrapped = page.replacingOccurrences(of: "<wbr>", with: "")
    check(page.contains("<wbr>") && unwrapped.contains(expected), "Markdown fallback preserves long text and code")
    if markdown.hasPrefix(longRun) {
        check(page.components(separatedBy: "<wbr>").count - 1 == 34 && page.contains("data-ql-line=\"4096\"") &&
              !page.contains("data-ql-line=\"4097\""), "wraps before and after the source gutter cap")
    }
}
print("Objective-C and Objective-C++ source tests passed")

let transportSubtype = UTType(filenameExtension: "markwriter-test-transport-subtype", conformingTo: .mpeg2TransportStream)!
check(transportSubtype != .mpeg2TransportStream && FinderFileRoute.usesNativeMediaFallback(transportSubtype, extension: "mts"),
      "a distinct conforming transport type uses the same native movie handoff")
check(!FinderFileRoute.usesNativeMediaFallback(.plainText, extension: "txt"), "ordinary text does not use the transport route")
check(FinderFileRoute.usesNativeMediaFallback(.sourceCode, extension: "TS"), "even a source UTI cannot bypass the shared .ts media checks")
check(!PreviewRenderer.declinesExtension("TS") && FinderFileRoute.isTransportSource(Data("export const π: number = 3.14;".utf8)), "UTF-8 TypeScript source")
check(!FinderFileRoute.isTransportSource(Data([0, 65, 66])) && !FinderFileRoute.isTransportSource(Data([255, 254])), "binary payload gets the native player")
for (offset, stride) in [(0, 188), (4, 192), (0, 204)] {
    var packets = Data(repeating: 65, count: 3 * stride)
    for index in 0..<3 { packets[offset + index * stride] = 0x47 }
    check(!FinderFileRoute.isTransportSource(packets), "transport framing wins even when all bytes are printable")
}
check(!FinderFileRoute.isTransportSource(Data(repeating: 65, count: PreviewRenderer.limit + 1)), "oversized transport input stays with Finder")
check(!PreviewRenderer.declinesExtension("tsx") && !PreviewRenderer.declinesExtension("mjs"), "accepted script suffixes are not declined")
check(["PSM1", "psd1", "cmd"].allSatisfy(PreviewRenderer.declinesExtension), "shared UTIs leave other script suffixes to the existing provider")
check(!PreviewRenderer.declinesExtension("ps1") && !PreviewRenderer.declinesExtension("bat"), "requested script suffixes are not declined")

for ext in ["yml", "yaml"] {
    let page = PreviewRenderer.render(data: Data("base: &anchor [<value>]\ncopy: *anchor".utf8), extension: ext)
    check(page.contains("Literal text") && page.contains("data-language=\"yaml\"") && page.contains("&amp;anchor [&lt;value&gt;]") && page.contains("*anchor"), "\(ext) literal fallback remains escaped and eligible for highlighting")
}
print("Source dispatch and YAML fallback tests passed")

for (ext, filename, language) in [
    ("", "Dockerfile", "dockerfile"), ("", ".dockerignore", "ignore"), ("", ".gitignore", "ignore"),
    ("PS1", "sample.PS1", "powershell"), ("bat", "sample.bat", "dos")
] {
    let page = PreviewRenderer.render(data: Data("Grüße <tag>& 日本語".utf8), extension: ext, filename: filename)
    check(page.contains("data-language=\"\(language)\"") && page.contains("Grüße &lt;tag&gt;&amp; 日本語"),
          "\(filename) is mapped to \(language) and preserved as inert source")
    check(!page.contains("<tag>"), "\(filename) markup stays escaped")
}
for filename in ["Dockerfile", ".dockerignore", ".gitignore"] {
    let page = PreviewRenderer.render(data: Data([0, 65]), extension: "", filename: filename)
    check(page.contains("Only UTF-8 text") && !page.contains("data-language="), "binary \(filename) is not rendered as text")
}

let validJSONB = #"{"value":"<tag>&","number":9007199254740993}"#
let jsonbPage = PreviewRenderer.render(data: Data(validJSONB.utf8), extension: "jsonb", filename: "row.jsonb")
check(jsonbPage.contains("data-language=\"json\"") && jsonbPage.contains("9007199254740993") &&
      jsonbPage.contains("&lt;tag&gt;&amp;"), "JSON text in jsonb gets language without changing lexemes")
let invalidJSONB = PreviewRenderer.render(data: Data("{broken".utf8), extension: "jsonb")
check(invalidJSONB.contains("{broken") && !invalidJSONB.contains("data-language="), "malformed JSONB text is literal")
let binaryJSONB = PreviewRenderer.render(data: Data([1]) + Data(validJSONB.utf8), extension: "jsonb")
check(binaryJSONB.contains("Binary JSONB") && !binaryJSONB.contains("9007199254740993"), "binary JSONB is not rendered as text")
let binaryLock = PreviewRenderer.render(data: Data([0, 65]), extension: "lock", filename: "other.lock")
check(binaryLock.contains("Only UTF-8 text") && !binaryLock.contains("data-language="), "binary lock file is not rendered as text")

let flakePage = PreviewRenderer.render(data: Data(#"{"nodes":{"root":{}},"root":"root","version":7}"#.utf8), extension: "lock", filename: "flake.lock")
check(flakePage.contains("data-language=\"json\""), "flake.lock JSON recognized")
for source in [#"{"unrelated":true}"#, #"{"nodes":{},"root":"root","version":7}"#,
               #"{"nodes":{"root":{}},"root":"root","version":true}"#] {
    let page = PreviewRenderer.render(data: Data(source.utf8), extension: "lock", filename: "flake.lock")
    check(page.contains("literal text") && !page.contains("data-language="), "other JSON in flake.lock is literal")
}
let uvPage = PreviewRenderer.render(data: Data("version = 1\nrevision = 3\nrequires-python = \">=3.12\"\n[[package]]\nname = \"Example\"".utf8), extension: "lock", filename: "uv.lock")
check(uvPage.contains("data-language=\"toml\"") && uvPage.contains("name = &quot;Example&quot;"), "uv.lock TOML recognized")
for (ext, filename, content) in [("lock", "other.lock", validJSONB), ("lock", "flake.lock", "{broken"),
                                 ("lock", "uv.lock", "version = other\n[[package]]"), ("spec", "binary.spec", "Label: value"),
                                 ("", "Dockerfile-backup", "FROM scratch"), ("", ".gitignore-copy", "!include")] {
    let page = PreviewRenderer.render(data: Data(content.utf8), extension: ext, filename: filename)
    check(page.contains("Literal text") || page.contains("literal text"), "\(filename) has a visible plain-text fallback")
    check(!page.contains("data-language="), "\(filename) has no speculative language")
}

let plistType = [UTType.propertyList.identifier]
check(FinderFileRoute.accepts(.propertyList, filename: "fixture.PLIST", declarations: plistType),
      "generic metadata is eligible for the exact .plist suffix")
check(!FinderFileRoute.accepts(.propertyList, filename: "fixture.other", declarations: plistType) &&
      !FinderFileRoute.accepts(.binaryPropertyList, filename: "fixture.other", declarations: plistType),
      "generic registration does not extend dispatch to other suffixes")
let xmlPlistSubtype = UTType(filenameExtension: "markwriter-xml-plist-subtype", conformingTo: .xmlPropertyList)!
check(FinderFileRoute.accepts(xmlPlistSubtype, filename: "fixture.xml", declarations: plistType + [UTType.xmlPropertyList.identifier]),
      "the existing XML plist declaration still matches XML plist subtypes with other suffixes")
if let entitlements = UTType("com.apple.xcode.entitlements-property-list"), entitlements.conforms(to: .xml) {
    check(FinderFileRoute.accepts(entitlements, filename: "Preview.entitlements", declarations: plistType + [UTType.xml.identifier]),
          "entitlements still match the existing XML declaration")
}
let plistXML = "<?xml version=\"1.0\"?><!DOCTYPE plist SYSTEM \"https://example.test/untrusted.dtd\"><plist version=\"1.0\"><string>Grüße &amp; 日本語</string></plist>"
let plistPage = PreviewRenderer.render(data: Data(plistXML.utf8), extension: "plist")
check(plistPage.contains("data-language=\"xml\"") && plistPage.contains("&lt;!DOCTYPE plist") &&
      plistPage.contains("Grüße &amp;amp; 日本語") && !plistPage.contains("<!DOCTYPE plist"), "XML plist remains inert escaped source")
let binaryPlist = try PropertyListSerialization.data(fromPropertyList: ["sample": "Grüße & 日本語"], format: .binary, options: 0)
let binaryPlistPage = PreviewRenderer.render(data: binaryPlist, extension: "plist")
check(binaryPlistPage.contains("Decoded binary property list") && binaryPlistPage.contains("data-language=\"xml\"") &&
      binaryPlistPage.contains("Grüße &amp;amp; 日本語"), "binary plist displays the decoded key/value data as inert XML")
// Synthetic binary plist dictionary ["ID": UID(42)].
let keyedArchive = Data([
    0x62, 0x70, 0x6c, 0x69, 0x73, 0x74, 0x30, 0x30, 0xd1, 0x01, 0x02,
    0x52, 0x49, 0x44, 0x80, 0x2a, 0x08, 0x0b, 0x0e,
    0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 3,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 16,
])
let keyedArchivePage = PreviewRenderer.render(data: keyedArchive, extension: "plist")
check(keyedArchivePage.contains("&lt;key&gt;CF$UID&lt;/key&gt;") &&
      keyedArchivePage.contains("&lt;integer&gt;42&lt;/integer&gt;"),
      "a keyed-archive UID is displayed as Foundation's XML dictionary")
let oversizedPlist = try PropertyListSerialization.data(fromPropertyList: ["sample": Data(repeating: 65, count: 129 * 1024)], format: .binary, options: 0)
let deepPlist = (0..<35).reduce("bottom" as Any) { value, _ in [value] }
let deepPlistData = try PropertyListSerialization.data(fromPropertyList: deepPlist, format: .binary, options: 0)
let arrayPlist = try PropertyListSerialization.data(fromPropertyList:
        [String](repeating: String(repeating: "&", count: 1000), count: 500), format: .binary, options: 0)
for failed in [oversizedPlist, deepPlistData, arrayPlist, binaryPlist.dropLast()] {
    check(PreviewRenderer.render(data: failed, extension: "plist").contains("Binary property list could not be displayed within the preview limits."),
          "binary plist input size, object nesting, expansion and malformed trailers are bounded")
}
print("Additional source format dispatch tests passed")

// Feed the fallback renderer the exact inputs used by the package type probe
// and sample pack. The assertions below verify dispatch and output fragments.
struct SampleRendererCase: Decodable {
    let name: String
    let fragments: [String]?
    let decline: Bool?
}

let sampleFixtures = testDir.appendingPathComponent("sample-fixtures", isDirectory: true)
let stageSampleFixtures = Process()
stageSampleFixtures.executableURL = URL(fileURLWithPath: "/usr/bin/env")
stageSampleFixtures.arguments = ["node", "tools/samples/fixtures.mjs", sampleFixtures.path]
try stageSampleFixtures.run()
stageSampleFixtures.waitUntilExit()
check(stageSampleFixtures.terminationStatus == 0, "stage shared sample fixtures")

let sampleCases = try JSONDecoder().decode([SampleRendererCase].self,
    from: Data(contentsOf: URL(fileURLWithPath: "tools/samples/fixtures.json")))
for fixture in sampleCases {
    let file = sampleFixtures.appendingPathComponent(fixture.name)
    let suffix = file.pathExtension
    check(PreviewRenderer.declinesExtension(suffix) == (fixture.decline == true),
          "shared sample provider decision: \(fixture.name)")
    if fixture.decline == true { continue }
    let data = try Data(contentsOf: file)
    let page = PreviewRenderer.render(data: data, extension: suffix, filename: fixture.name)
    for fragment in fixture.fragments ?? [] {
        check(page.contains(fragment), "shared sample \(fixture.name) preview contains \(fragment)")
    }
}
print("Shared sample renderer tests passed")

do {
    let fixture = try Data(contentsOf: URL(fileURLWithPath: "native/quicklook/tests/fixtures/source/colors.spec"))
    let text = String(decoding: fixture, as: UTF8.self)
    let sample = try Data(contentsOf: sampleFixtures.appendingPathComponent("example.spec"))
    check(sample == Data("Name: fixture\nVersion: 1\n".utf8), "literal two-line RPM control unchanged")
    check(qlTypes.contains("com.markwriter.rpm-spec"), "existing RPM declaration")
    let page = PreviewRenderer.render(data: fixture, extension: "spec")
    check(page.contains("café") && page.contains("日本語") && page.contains("&lt;tag&gt; &amp;"), "RPM source escaped")
    func routing(_ source: String, rich: Bool, suffix: String = "spec") {
        let data = Data(source.utf8)
        let decoded = PreviewRenderer.sourceText(data, extension: suffix)
        check(decoded?.utf8.elementsEqual(data) == true, "RPM provider retains exact source bytes")
        let language = decoded.flatMap { PreviewRenderer.richSourceLanguage(suffix, text: $0) }
        let html = PreviewRenderer.render(data: data, extension: suffix)
        let label = "RPM .\(suffix) with \(source.utf8.count) bytes, expected rich=\(rich)"
        check(language == (rich ? "finder-rpmspec" : nil), "RTF route: " + label)
        check(html.contains("data-language=\"finder-rpmspec\"") == rich, "HTML route: " + label)
        if !rich { check(html.contains("<pre>") && !html.contains("data-language="), "literal: " + label) }
    }
    routing(text, rich: true, suffix: "SPEC")
    for suffix in ["txt", "rpmspec", "sed"] { routing(text, rich: false, suffix: suffix) }
    let fields = "Name: demo\nVersion: 1\nRelease: 3\n"
    let minimal = fields + "%description"
    routing(" # Name: ignored\r\nversion: 1.0\r\nNAME: demo\r\nRelease: 1%{?dist}\r\n%build \t", rich: true)
    for ambiguous in [
        String(decoding: sample, as: UTF8.self), fields, "%description\n" + fields,
        "Name: \t\nVersion: 1\nRelease: 3\n%description", "Name: demo\nVersion: 1\nRelease: # missing\n%build",
        "Name: demo\n# Version: 1\nRelease: 3\n%description", fields + "# %build", fields + "%description -n extra",
        fields + "%buildscript", "name: again\n" + minimal, "Version : 1\n" + minimal, "Release:\n" + minimal,
        "Example package:\n" + minimal, "#!/bin/sh\n" + minimal, "cat <<EOF\n" + minimal + "\nEOF",
        "Summary: command \\\n" + minimal, "Summary: %{unfinished\n" + minimal + "\n}", "%prep\n" + minimal,
        "%(echo\n" + minimal + "\n)", "%global foo 1\n" + minimal, "%build\n" + minimal,
        fields + "\t%build", "    " + minimal, "# %{expand:\n" + minimal + "\n}",
        "# %(echo\n" + minimal + "\n)", "Summary: |\n" + minimal, "Summary: \u{a0}\n" + minimal,
    ] { routing(ambiguous, rich: false) }
    for indent in ["  ", "    ", "\t"] {
        let block = indent + minimal.replacingOccurrences(of: "\n", with: "\n" + indent) + "\n"
        for intro in ["", "# installation guide\n", "Summary: |\n", "Summary: >-\n", "License: |2+\n"] {
            routing(intro + block, rich: false)
        }
    }

    // At the byte boundary only EOF or a complete line separator seals a section.
    let prefix = "#é" + String(repeating: "x", count: 4096 - minimal.utf8.count - 4) + "\n"
    let edge = prefix + minimal
    check(edge.utf8.count == 4096, "RPM boundary fixture length")
    routing(edge, rich: true)
    // The UTF-8 BOM must count against the prefix even for the early RTF route.
    let lastComplete = "#" + String(repeating: "x", count: 4096 - minimal.utf8.count - 3) + "\n" + minimal + "\nEOF"
    routing(lastComplete, rich: true)
    for body in [minimal, lastComplete] {
        let bytes = Data([0xef, 0xbb, 0xbf]) + Data(body.utf8)
        let decoded = PreviewRenderer.sourceText(bytes, extension: "SPEC")
        check(decoded?.utf8.elementsEqual(bytes) == true, "strict decoding preserves the BOM")
        check(decoded.flatMap { PreviewRenderer.richSourceLanguage("SPEC", text: $0) } == nil, "BOM cannot bypass RTF gate")
        let html = PreviewRenderer.render(data: bytes, extension: "SPEC")
        check(!html.contains("data-language=") && html.contains("<pre>\u{feff}" + body + "</pre>"), "BOM stays in literal HTML")
    }
    routing(edge + "Suffix", rich: false)
    routing(edge + "🧪", rich: false)
    routing(edge + "\n", rich: false)
    routing("#" + edge, rich: false)
    let shorter = "#" + prefix.dropFirst(2) + minimal
    routing(shorter + "\r\nbody", rich: true)
    routing(" " + shorter + "\r\nbody", rich: false)
    routing((shorter + "\rbody").replacingOccurrences(of: "\n", with: "\r"), rich: true)
    routing("#" + String(repeating: "x", count: 4094) + "🧪\n" + minimal, rich: false)
    for control in ["\0", "\u{1b}", "\u{7f}"] {
        let binary = text + String(repeating: "x", count: 4096) + control
        check(PreviewRenderer.richSourceLanguage("spec", text: binary) == nil, "binary .spec cannot take early RTF")
        check(PreviewRenderer.render(data: Data(binary.utf8), extension: "spec").contains("Binary data"), "binary .spec notice")
    }
    for tail in [Data([0xff]), Data([0xe2, 0x82]), Data([0xc0, 0xaf]), Data([0xed, 0xa0, 0x80])] {
        let invalid = fixture + tail
        check(PreviewRenderer.sourceText(invalid, extension: "spec") == nil, "invalid UTF-8 cannot take early RTF")
        let html = PreviewRenderer.render(data: invalid, extension: "spec")
        check(html.contains("Only UTF-8") && !html.contains("<pre"), "invalid UTF-8 after a convincing spec")
    }
    routing(text + "\u{fffd}", rich: true) // A real replacement character is valid UTF-8.
    let exact = text + String(repeating: "x", count: 128 * 1024 - fixture.count)
    routing(exact, rich: true)
    routing(exact + "x", rich: false)
    let large = fixture + Data(repeating: 65, count: PreviewRenderer.limit - fixture.count - 4) + Data("TAIL".utf8)
    let literal = PreviewRenderer.render(data: large, extension: "spec")
    check(literal.contains("128 KiB") && literal.contains("TAIL") && !literal.contains("data-language="), "1 MiB RPM stays readable")
    check(PreviewRenderer.render(data: large + Data([65]), extension: "spec").contains("1 MiB"), "oversize RPM notice")
}
print("RPM registration, preamble, RTF and HTML routing tests passed")

let sharedMixedMarkdown = try Data(contentsOf: sampleFixtures.appendingPathComponent("editor-gutters.md"))
let overLimitMixedMarkdown = sharedMixedMarkdown + Data(repeating: 65, count: PreviewRenderer.limit)
let overLimitMixedPreview = PreviewRenderer.render(data: overLimitMixedMarkdown, extension: "md")
check(overLimitMixedPreview.contains("truncated source") &&
      overLimitMixedPreview.contains("Editor gutter sample") &&
      !overLimitMixedPreview.contains("data-language="),
      "oversized shared Markdown remains an explicitly truncated source preview")

let prefs = testDir.appendingPathComponent("preferences.json")
check(FinderPreferences.lineNumbers(at: prefs), "new profile defaults on")
for (record, wanted) in [
    (#"{"version":1,"config":{"defaultLineNumbers":false}}"#, false),
    (#"{"version":1,"config":{"defaultLineNumbers":true}}"#, true),
    (#"{"version":1,"config":{"theme":"dark"}}"#, true),
    (#"{"version":1,"config":{"defaultLineNumbers":"false"}}"#, true),
    (#"{"version":1,"config":{"defaultLineNumbers":0}}"#, true),
    (#"{"version":2,"config":{"defaultLineNumbers":false}}"#, true),
    ("invalid", true)
] {
    let original = Data(record.utf8)
    try original.write(to: prefs, options: .atomic)
    check(FinderPreferences.lineNumbers(at: prefs) == wanted, "app-closed preference and rollback")
    let after = try Data(contentsOf: prefs)
    check(after == original, "preference remains unchanged")
}
for eol in ["\n", "\r\n"] {
    let source = ["# Heading", "", "```mermaid", "flowchart LR", "```", "", "After"].joined(separator: eol)
    let numbered = PreviewRenderer.render(data: Data(source.utf8), extension: "md", lineNumbers: true)
    for row in [1, 4, 7] { check(numbered.contains("data-ql-line=\"\(row)\""), "native fallback source row \(row)") }
    let off = PreviewRenderer.render(data: Data(source.utf8), extension: "md", lineNumbers: false)
    check(!off.contains("data-ql-line=\""), "no native fallback labels for disabled preference")

    for finalNewline in [false, true] {
        // Put one fence across both digit boundaries and include an authored empty
        // row. An unclosed fence reaching EOF has no extra row at the terminator.
        let lines = Array(repeating: "", count: 7) + ["```unknown", "row nine", "", "row eleven"] +
            Array(repeating: "", count: 87) + ["row ninety-nine", "row one hundred"]
        let bytes = Data((lines.joined(separator: eol) + (finalNewline ? eol : "")).utf8)
        let page = PreviewRenderer.render(data: bytes, extension: "md", lineNumbers: true)
        let pattern = try NSRegularExpression(pattern: #"data-ql-kind="block" data-ql-line="([0-9]+)""#)
        let labels = pattern.matches(in: page, range: NSRange(page.startIndex..., in: page)).map {
            Int((page as NSString).substring(with: $0.range(at: 1)))!
        }
        check(labels == Array(9...100), "native unclosed code labels every authored row once, including blank rows")
        check(page.contains("--ql-digits:3"), "native three-digit gutter reserve")
        let unnumbered = PreviewRenderer.render(data: bytes, extension: "md", lineNumbers: false)
        check(!unnumbered.contains("data-ql-line=\""), "native fallback numbering can be disabled")
        let withoutMarkers = page.replacingOccurrences(of: #"<span aria-hidden="true" data-ql-kind="block" data-ql-line="[0-9]+"></span>"#, with: "", options: .regularExpression)
        let expected = lines.dropFirst(8).joined(separator: "\n") + (finalNewline ? "\n" : "")
        for html in [withoutMarkers, unnumbered] {
            check(html.contains("<code data-language=\"unknown\">" + expected + "</code>"),
                  "native fallback preserves authored text with either numbering state")
        }
    }
}
