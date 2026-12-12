import { describe, expect, it, vi } from 'vitest'
import { CODE_LIMIT, createCodeHighlighter, highlightCode, highlightedHtml } from './codeHighlight'
import { renderMarkdownHtml } from './markdown'
import { quickLookRender } from './quickLookRender'
import { quickLookSourceRTF } from './quickLookSourceRTF'

vi.mock('mermaid', () => ({ default: { initialize: vi.fn() } }))

const objc = '@interface Marker : NSObject\n- (void)show:(id)sender;\n@end\n'
const mixed = 'template<typename T> constexpr T limit(T n) { return n; }\n' +
  'std::array<int, 2> values;\n@implementation Marker\n- (void)show:(id)sender { NSLog(@"constexpr 🧪 <script>&"); }\n@end\n'
const keywords = (node: Element) => [...node.querySelectorAll('.hljs-keyword')].map(span => span.textContent)
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

describe('Objective-C family lexical color', () => {
  it.each(['mm', 'MM', 'objc++', 'obj-c++', 'objective-c++', 'objectivecpp'])('recognizes both sets of keywords for %s', label => {
    const result = createCodeHighlighter(true, 'editor', false)(mixed, label + ' title="sample"')
    expect(result.language).toBe('objectivecpp')
    const body = parse(highlightedHtml(mixed, result)).body
    expect(keywords(body)).toEqual(expect.arrayContaining(['template', 'constexpr', '@implementation', '@end']))
    expect(body.querySelector('.hljs-built_in')?.textContent).toBe('std::array')
    expect(body.querySelector('.hljs-string')?.textContent).toBe('@"constexpr 🧪 <script>&"')
    expect(body.querySelector('script')).toBeNull()
    expect(body.textContent).toBe(mixed)
  })

  it('keeps the Objective-C grammar, size bounds and explicit opt-out independent', () => {
    expect(highlightCode(objc, 'm').language).toBe('objectivec')
    expect(keywords(parse(highlightedHtml(mixed, highlightCode(mixed, 'm'))).body)).not.toContain('constexpr')
    expect(highlightCode(mixed + ' '.repeat(CODE_LIMIT), 'mm').ranges).toEqual([])
    expect(createCodeHighlighter(false)(mixed, 'mm').ranges).toEqual([])
  })

  it('retains mixed source and explicit m and mm color in rendered Markdown and Finder', async () => {
    const source = '~~~m\n' + objc + '~~~\n\n~~~mm\n' + mixed + '~~~\n'
    for (const html of [renderMarkdownHtml(source, true, false), await quickLookRender('<body></body>', source)]) {
      const blocks = parse(html).querySelectorAll('pre code')
      expect([...blocks].map(block => block.textContent)).toEqual([objc, mixed])
      expect(keywords(blocks[0])).toContain('@interface')
      expect(keywords(blocks[1])).toEqual(expect.arrayContaining(['constexpr', '@implementation']))
    }
  })

  it('offers selectable RTF and explains the long-line fallback without losing text', async () => {
    expect(quickLookSourceRTF(objc, 'objectivec')).toContain('@interface')
    expect(quickLookSourceRTF(mixed, 'objectivecpp')).toContain('constexpr')
    const long = '@interface Marker\n//' + 'a'.repeat(16 * 1024) + '\n@end\n'
    expect(quickLookSourceRTF(long, 'objectivecpp')).toBeNull()
    const doc = parse(await quickLookRender('<pre data-language="objectivecpp">' + long + '</pre>'))
    expect(doc.querySelector('pre')?.textContent).toBe(long)
    expect(doc.querySelector('.notice')?.textContent).toContain('highlighting limit')
  })
})
