import { describe, expect, it } from 'vitest'
import { createCodeHighlighter, highlightCode, highlightedHtml, CODE_LIMIT, AUTO_LIMIT } from './codeHighlight'

const examples: [string, string][] = [
  ['c', '#include <stdio.h>\nint main(void) { return 0; }'],
  ['c++', '#include <iostream>\nclass Example { public: int value = 42; };'],
  ['c#', 'using System;\npublic class Example { public static void Main() { Console.WriteLine("ok"); } }'],
  ['objective-c', '#import <Foundation/Foundation.h>\n@interface Example : NSObject\n@end'],
  ['sql', 'SELECT name FROM users WHERE id = 42;'],
  ['bash', '#!/bin/bash\nexport NAME="value"\necho "$NAME"'],
  ['zsh', '#!/bin/zsh\nexport NAME="value"\necho "$NAME"'],
  ['rust', 'fn main() { let value: u32 = 42; println!("{}", value); }'],
  ['python', 'def greet(name):\n    return "hello " + name'],
  ['go', 'package main\nfunc main() { var value int = 42 }'],
  ['yaml', 'name: example\nenabled: true\nitems:\n  - value'],
  ['json', '{"name": "example", "enabled": true, "value": 42}'],
  ['xml', '<?xml version="1.0"?>\n<example key="value">text</example>'],
  ['javascript', 'const greet = (name) => console.log("hello", name);'],
  ['typescript', 'interface Example { value: number }\nconst value: Example = { value: 42 };'],
  ['dockerfile', 'FROM alpine:3.22\nRUN echo "hello"\nCMD ["sh"]'],
  ['css', 'body { font-family: sans-serif; background: #f5f5f5; }\n.user span { color: #666; }'],
  ['swift', 'let sum = (1...10).reduce(0, +)\nprint("Hello, World! Sum = \\(sum)")'],
  ['makefile', 'CC = gcc\nCFLAGS = -Wall -O2\napp: main.o util.o\n\t$(CC) $(CFLAGS) -o app main.o util.o\n.PHONY: clean'],
]
const cFence = '#include <stdio.h>\n_Static_assert(sizeof(int) >= 2, "int support");\nint main(void) {\n  puts("hello");\n  return 0;\n}\n'
const cppFence = '#include <iostream>\n#include <vector>\nint main() {\n  std::vector<int> values{1, 2};\n  std::cout << values.front();\n}\n'

describe('ordinary code highlighting', () => {
  it.each(examples)('highlights explicit %s without changing its text', (language, code) => {
    const result = highlightCode(code, language)
    expect(result.language).toBeTruthy()
    expect(result.ranges.length).toBeGreaterThan(0)
    const element = document.createElement('code'); element.innerHTML = highlightedHtml(code, result)
    expect(element.textContent).toBe(code)
    expect(element.querySelector('span')).not.toBeNull()
  })
  it.each(['py', 'js', 'ts', 'objc', 'm', 'golang', 'yml', 'docker', 'C++', 'cs', 'sh', 'mjs', 'cjs', 'mts', 'cts', 'h', 'hh', 'hxx', 'jsonc'])('accepts the %s alias and trailing fence metadata', alias => {
    expect(highlightCode('return "value"; # value\n42', alias + ' title="example"').language).toBeTruthy()
  })
  it.each(['text', 'plain', 'plaintext', 'txt', 'nohighlight', 'no-highlight', 'unknown', 'mermaid', 'dot', 'graphviz', 'dbml', 'plantuml'])('never auto-detects explicit %s', info => {
    expect(highlightCode('def example():\n  return True\n', info).ranges).toEqual([])
  })
  it('detects convincing unlabeled code and leaves prose or ambiguous input plain', () => {
    expect(highlightCode('def greet(name):\n    print("hello", name)\n    return None\n').language).toBe('python')
    expect(highlightCode('ordinary words with no syntax').language).toBeNull()
    expect(highlightCode('x = 1').language).toBeNull()
  })

  it('uses distinctive C and C++ fence evidence without changing the legacy automatic paths or cache', () => {
    const highlight = createCodeHighlighter(true)
    expect(highlightCode(cFence).language).toBeNull()
    expect(highlight(cFence)).toEqual(highlightCode(cFence, 'c'))
    expect(highlight(cppFence)).toEqual(highlightCode(cppFence, 'cpp'))
    expect(highlight(cppFence, '', 'indented').language).toBeNull()
    expect(highlightCode(cppFence).language).toBeNull()
    expect(highlight(cFence, '', 'indented').language).toBeNull()
    expect(createCodeHighlighter(true, 'rendered', false)(cFence).language).toBeNull()
    expect(createCodeHighlighter(false)(cFence, 'c').language).toBeNull()
  })

  it.each([
    '#include <stdio.h>\nint main(void) { puts("shared"); return 0; }\n',
    '#include <stdio.h>\n// _Static_assert(1, "comment");\nint main(void) { puts("_Generic(x)"); return 0; }\n',
    '#include <iostream>\n/* std::cout */\nint main() { return 0; }\n',
  ])('leaves inconclusive C-family code plain: %j', code => {
    expect(createCodeHighlighter(true)(code)).toEqual({ language: null, ranges: [] })
  })

  it('charges cached C-family guesses to the attempt and byte budgets', () => {
    const highlight = createCodeHighlighter(true)
    const exact = cFence + '// ' + 'a'.repeat(AUTO_LIMIT - cFence.length - 4) + '\n'
    const oversized = cFence + '// ' + 'é'.repeat(AUTO_LIMIT / 2) + '\n'
    for (let index = 0; index < 8; index++) expect(highlight(oversized).language).toBeNull()
    for (let index = 0; index < 4; index++) expect(highlight(exact).language).toBe('c')
    expect(highlight(cFence).language).toBeNull()

    const fresh = createCodeHighlighter(true)
    for (let index = 0; index < 8; index++) expect(fresh(cFence).language).toBe('c')
    expect(fresh(cppFence).language).toBeNull()
    expect(fresh(cppFence, 'c++').language).toBe('cpp')
  })
  it('escapes hostile markup and preserves UTF-16 offsets', () => {
    const code = 'const value = "😀<script>alert(1)</script>&";'
    const html = highlightedHtml(code, highlightCode(code, 'js'))
    const element = document.createElement('code'); element.innerHTML = html
    expect(element.textContent).toBe(code)
    expect(element.querySelector('script')).toBeNull()
    expect(html).toContain('&lt;script&gt;')
  })
  it('bounds each block and document work, leaving the rest plain', () => {
    expect(highlightCode('a '.repeat(8192), 'cpp').ranges).toEqual([])
    expect(highlightCode('a '.repeat(8192), 'cpp').language).toBeNull()
    expect(highlightCode('x'.repeat(CODE_LIMIT + 1), 'js').ranges).toEqual([])
    expect(highlightCode('x'.repeat(AUTO_LIMIT + 1)).ranges).toEqual([])
    const highlight = createCodeHighlighter(true)
    for (let n=0;n<64;n++) highlight('const value = 42;', 'js')
    expect(highlight('const extra = 42;', 'js').ranges).toEqual([])
    expect(createCodeHighlighter(false)('const value = 42;', 'js').ranges).toEqual([])
  })

  it('tries eight eligible unlabeled fences, including cached work, without changing the legacy indented budget', () => {
    const code = 'def greet(name):\n    print("hello", name)\n    return None\n'
    const highlight = createCodeHighlighter(true)
    for (let index = 0; index < 8; index++) expect(highlight(code).language).toBe('python')
    expect(highlight(code).language).toBeNull()
    expect(highlight(code, 'py').language).toBe('python')

    const disabled = createCodeHighlighter(true, 'rendered', false)
    expect(disabled(code).ranges).toEqual([])
    for (let index = 0; index < 3; index++) expect(disabled(code, '', 'indented').language).toBe('python')
    expect(disabled(code, '', 'indented').language).toBeNull()
    expect(disabled(code, 'py').language).toBe('python')
    expect(createCodeHighlighter(false)(code, '', 'indented').language).toBeNull()
  })

  it('bounds UTF-8 bytes per fence and per pass, without charging oversize blocks as detector attempts', () => {
    const code = 'def greet(name):\n    print("hello", name)\n    return None\n'
    const exact = code + '#' + 'a'.repeat(AUTO_LIMIT - code.length - 2) + '\n'
    const oversized = code + '#' + 'é'.repeat(1024) + '\n'
    expect(new TextEncoder().encode(exact)).toHaveLength(AUTO_LIMIT)
    expect(oversized.length).toBeLessThan(AUTO_LIMIT)
    const highlight = createCodeHighlighter(true)
    for (let index = 0; index < 8; index++) expect(highlight(oversized).language).toBeNull()
    for (let index = 0; index < 4; index++) expect(highlight(exact).language).toBe('python')
    expect(highlight(code).language).toBeNull()
    expect(highlight(code, 'py').language).toBe('python')
  })
})
