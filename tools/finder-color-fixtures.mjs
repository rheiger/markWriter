import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [output, bashArchive] = process.argv.slice(2)
if (!output || !bashArchive) throw Error('Usage: node tools/finder-color-fixtures.mjs OUTPUT V2.32.3_SAMPLE_ZIP')

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const archiveSHA256 = '376ecb025f5d6d7bd507c524a389d3f39dc0eeb3e206dcbdb23af924167088fc'
if (sha256(await readFile(bashArchive)) !== archiveSHA256) throw Error('Expected the published v2.32.3 sample ZIP')
const bash = execFileSync('/usr/bin/unzip', ['-p', bashArchive, 'example.bash'])
if (sha256(bash) !== '7ad9dc19560877c580f299bf80ed08251fc9e8593f814f9074e2ca8e20ab029e') throw Error('Wrong Bash sample bytes')

const catalog = JSON.parse(await readFile(new URL('./samples/fixtures.json', import.meta.url), 'utf8'))
const binaryRecord = catalog.find(item => item.name === 'binary.plist')
const textRecord = catalog.find(item => item.name === 'xml.plist')
const ruleGroup = Array.from({ length: 810 }, (_, index) => `.synthetic-${index}{padding:12px;color:#c43259}`).join('')
const cssRegions = [
  ['start', '10px'],
  ['middle', '20px'],
  ['finish', '30px'],
]
const minifiedCSS = '@import "http://127.0.0.1:9777/color-fixture.css";' + cssRegions.map(([label, value], index) =>
  `/* ${label} */.${label}{height:${value}}` + (index < 2 ? ruleGroup : ''),
).join('') + '\n'

const rust = `// WATCH THE BUILD INPUT
use std::path::Path;

fn main() {
    let count = 42;
    let input = Path::new("fixture.json");
    if input.exists() {
        println!("cargo:rerun-if-changed={}", input.display());
    }
    println!("Fixture count: {}", count);
}
`
const fixtures = [
  ['commented.c', 'c', 'public.c-source',
    '/*\n' + Array.from({ length: 18 }, (_, index) =>
      ` * ${index + 1}. Fixture notes about the bounded test data.`,
    ).join('\n') + '\n */\n\nstatic int limit = 42;\nconst char *label = "MARKWRITER_C";\n',
    [['.hljs-type', 'static'], ['.hljs-string', '"MARKWRITER_C"'], ['.hljs-number', '42']]],
  ['short.rs', 'rust', 'com.markwriter.rust-source', 'fn main() { println!("Café"); }\n',
    [['.hljs-keyword', 'fn'], ['.hljs-string', '"Café"']]],
  ['build.rs', 'rust', 'com.markwriter.rust-source', rust,
    [['.hljs-keyword', 'fn'], ['.hljs-string', '"fixture.json"'], ['.hljs-number', '42']]],
  ['format.swift', 'swift', 'public.swift-source',
    'import Foundation\n\n// Match source colors\nstruct Fixture {\n    let title = "MARKWRITER_SWIFT"\n    let count = 42\n}\n',
    [['.hljs-keyword', 'struct'], ['.hljs-string', '"MARKWRITER_SWIFT"'], ['.hljs-number', '42']]],
  ['xml.plist', 'xml', 'com.apple.property-list', textRecord.text,
    [['.hljs-name', 'plist'], ['.hljs-name', 'key'], ['.hljs-string', '"1.0"']]],
  ['binary.plist', null, 'com.apple.property-list', Buffer.from(binaryRecord.hex, 'hex'), [], undefined, ['Decoded binary property list', '&lt;key&gt;key&lt;/key&gt;', '&lt;string&gt;value&lt;/string&gt;']],
  ['archive-uid.plist', null, 'com.apple.property-list',
    Buffer.from('62706c6973743030d10102524944802a080b0e0000000000000101000000000000000300000000000000000000000000000010', 'hex'),
    [], undefined, ['Decoded binary property list', '&lt;key&gt;CF$UID&lt;/key&gt;', '&lt;integer&gt;42&lt;/integer&gt;']],
  ['formatted.css', 'css', 'public.css',
    '/* FORMATTED CONTROL */\n.fixture {\n  padding: 12px;\n  color: #c43259;\n}\n',
    [['.hljs-comment', '/* FORMATTED CONTROL */'], ['.hljs-selector-class', '.fixture'], ['.hljs-number', '12px']]],
  ['exact-whitespace.css', 'css', 'public.css',
    '\r\n\t/* exact spaces */  \r\n\r\n.source-example { color: #12c0ed; } \t \r\n',
    [['.hljs-comment', '/* exact spaces */'], ['.hljs-selector-class', '.source-example'], ['.hljs-number', '#12c0ed']]],
  ['minified.css', 'css', 'public.css', minifiedCSS,
    cssRegions.flatMap(([label, value]) => [['.hljs-selector-class', `.${label}`], ['.hljs-number', value]])],
  ['example.bash', 'bash', 'public.bash-script', bash,
    [['.hljs-meta', '#!/bin/bash'], ['.hljs-built_in', 'printf']]],
  ['notes.txt', null, 'public.plain-text', 'Preserve the existing plain text provider.\n', []],
  ['color-fences.md', 'markdown', 'net.daringfireball.markdown',
    '# Color comparison\n\n```rust\n' + rust + '```\n\n```swift\nlet label = "COMPARE"\n```\n',
    [['.hljs-keyword', 'fn'], ['.hljs-string', '"fixture.json"'], ['.hljs-string', '"COMPARE"']]],
]
const cssBefore = (lineLength, suffix = 'x') => `/*${'x'.repeat(lineLength - 4)}*/\n.${suffix}{height:40px}\n`
const bounds = [
  ['line-at-16k.css', 'css', 'public.css', cssBefore(16 * 1024, 'limit'),
    [['.hljs-selector-class', '.limit'], ['.hljs-number', '40px']]],
  ['line-over-16k.css', 'css', 'public.css', cssBefore(16 * 1024 + 1, 'limit'),
    [['.hljs-selector-class', '.limit'], ['.hljs-number', '40px']]],
  ['size-at-128k.css', 'css', 'public.css', cssBefore(128 * 1024 - 21, 'limit'),
    [['.hljs-selector-class', '.limit'], ['.hljs-number', '40px']]],
  ['size-over-128k.css', 'css', 'public.css', cssBefore(128 * 1024 - 20, 'limit'),
    [], 'CSS source size limit exceeded.'],
  ['token-over-budget.css', 'css', 'public.css', '.x{color:#abc}'.repeat(9_000),
    [], 'CSS token limit exceeded or tokenization failed.'],
]

const folder = async (name, inputs) => {
  await mkdir(join(output, name))
  const rows = []
  for (const [filename, language, expectedUTType, source, tokens, fallback, nativeMarkers] of inputs) {
    const bytes = Buffer.from(source)
    await writeFile(join(output, name, filename), bytes)
    rows.push({ filename, language, expectedUTType, digest: sha256(bytes), bytes: bytes.length, tokens, fallback, nativeMarkers })
  }
  return rows
}
await mkdir(output)
const visual = await folder('visual', fixtures)
const limits = await folder('limits', bounds)
await writeFile(join(output, 'manifest.json'), JSON.stringify({ bashArchiveSHA256: archiveSHA256, visual, limits }, null, 2) + '\n')
