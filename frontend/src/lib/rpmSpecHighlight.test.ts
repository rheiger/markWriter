import { readFileSync } from 'node:fs'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'
import { createCodeHighlighter, createQuickLookHighlighter, highlightCode } from './codeHighlight'
import { HighlightedCodeBlock, sourceCodeHighlighting } from './editorCodeHighlight'
import { createHtmlExport } from './htmlExport'
import { renderMappedMarkdown, toWysiwygHtml } from './markdown'
import { quickLookRender } from './quickLookRender'
import { quickLookSourceRTF } from './quickLookSourceRTF'

const rpm = 'Name: sample\nVersion: 1\nRelease: 1\n# 😀\n%description\n%{name}\n%build\necho "%{name}" <script>&\n'
const expected = [
  ['hljs-attr', 'Name'], ['hljs-attr', 'Version'], ['hljs-attr', 'Release'], ['hljs-comment', '# 😀'],
  ['hljs-keyword', '%description'], ['hljs-variable', '%{name}'], ['hljs-keyword', '%build'],
]

describe('explicit RPM spec fences', () => {
  it('colors only supported metadata and simple references, preserving CRLF offsets', () => {
    const code = rpm.replaceAll('\n', '\r\n')
    const tokens = highlightCode(code, 'RPMspec example').ranges
    expect(tokens.map(({ from, to, className }) => [className, code.slice(from, to)])).toEqual(expected)
    for (const label of ['spec', '.spec', 'rpm', 'plain', 'unknown']) expect(highlightCode(code, label).ranges).toEqual([])
    expect(highlightCode(code).language).not.toBe('rpmspec')
    expect(createQuickLookHighlighter(true)(code, 'rpmspec').ranges).toEqual([])
    expect(createCodeHighlighter(false)(code, 'rpmspec').ranges).toEqual([])
    for (const detect of [false, true]) expect(createCodeHighlighter(true, 'editor', detect)(code, 'rpmspec').ranges).toEqual(tokens)
  })

  it('leaves escapes, URLs, incomplete and nested expressions and shell bodies inert', () => {
    const code = [
      '%%{name}', '\\%{name}', '%{name', '%{}', '%{?foo:%{name}}', '%(echo %{name})',
      'https://example.invalid/%{name}#anchor', '$(echo %{name})', '%prep', 'echo "%{name}"', 'Name: shell',
    ].join('\n')
    expect(highlightCode(code, 'rpmspec').ranges).toEqual([])
    expect(highlightCode('%'.repeat(2046) + '{}', 'rpmspec').ranges).toEqual([])
  })

  it.each([
    '%[1 + %{name}]', '%{?cond:\n%{name}\n}', '%(echo\n%{name}\n)',
    '%{?cond:%{inner}\n%{name}\n}', '%{unfinished\n%{name}', '%global foo %{?cond:\n%{name}\n}',
    '  %prep\ncp %{name} /tmp/',
  ])('leaves nested or unsupported input plain in %j', code => {
    expect(highlightCode(code, 'rpmspec').ranges).toEqual([])
  })

  it('resumes after a balanced expression and ignores openers in comments', () => {
    const code = '# %{\n%{?cond:\n%{hidden}\n}\n%{visible}'
    const tokens = highlightCode(code, 'rpmspec').ranges
    expect(tokens.map(({ from, to }) => code.slice(from, to))).toEqual(['# %{', '%{visible}'])
  })

  it('applies independent line, block, document and Finder span limits', () => {
    const highlight = createCodeHighlighter(true)
    const line = '#' + 'a'.repeat(2047)
    const block = line + '\n' + line.slice(1)
    expect(highlight(block + '\n', 'rpmspec').ranges).toEqual([])
    expect(highlight(line + 'a', 'rpmspec').ranges).toEqual([])
    for (let i = 0; i < 4; i++) expect(highlight(block, 'rpmspec').ranges).toHaveLength(1)
    expect(highlight(rpm, 'rpmspec').ranges).toEqual([])
    const finder = createQuickLookHighlighter()
    expect(finder('%{x}\n'.repeat(24577), 'rpmspec').ranges).toEqual([])
    expect(finder(rpm, 'rpmspec').ranges).toHaveLength(expected.length)
  })

  it('preserves interleaved text and token classes across both editors, Preview, HTML and Quick Look', async () => {
    const sed = 's/example/replacement/g\n'
    const substitution = [['hljs-keyword', 's'], ['hljs-regexp', 'example'], ['hljs-symbol', 'replacement'], ['hljs-meta', 'g']]
    const blocks = [
      { label: 'sed', code: sed, tokens: substitution },
      { label: 'RpMsPeC', code: rpm, tokens: expected },
      {
        label: 'rpmspec', indent: '  ', code: 'Name: sample\n%description\n%{name}\n%build\ncp %{name} /tmp/\n',
        tokens: [['hljs-attr', 'Name'], ['hljs-keyword', '%description'], ['hljs-variable', '%{name}'], ['hljs-keyword', '%build']],
      },
      { label: 'spec', code: rpm, tokens: [] },
      { label: 'plain', code: rpm, tokens: [] },
      { label: 'rpmspec', code: '#' + 'a'.repeat(16384) + '\n', tokens: [] },
      { label: 'sed', code: sed, tokens: substitution },
      { label: 'rpmspec', code: rpm, tokens: expected },
    ]
    const source = blocks.map(({ label, code, indent = '' }) => ('```' + label + '\n' + code + '```\n').replace(/^(?=.)/gm, indent)).join('\n')
    const initial = EditorState.create({ doc: source, extensions: [markdown(), sourceCodeHighlighting] })
    ensureSyntaxTree(initial, source.length, 1000)
    const state = initial.update({}).state
    const tokens: string[][] = []
    state.field(sourceCodeHighlighting).decorations.between(0, source.length, (from, to, mark) => {
      tokens.push([mark.spec.class, state.sliceDoc(from, to)])
    })
    expect(tokens).toEqual(blocks.flatMap(block => block.tokens))
    expect(state.doc.toString()).toBe(source)

    const editor = new Editor({
      extensions: [StarterKit.configure({ codeBlock: false }), HighlightedCodeBlock],
      content: toWysiwygHtml(source),
    })
    try {
      const html = [
        renderMappedMarkdown(source, { documentId: 'rpm', revision: 0, generation: 1 }).html,
        await createHtmlExport(source, 'rpm', true, false),
        await quickLookRender('<html><body></body></html>', source),
      ]
      for (const output of [editor.view.dom, ...html.map(page => new DOMParser().parseFromString(page, 'text/html'))]) {
        const fences = [...output.querySelectorAll('pre > code')]
        expect(fences).toHaveLength(blocks.length)
        fences.forEach((fence, i) => {
          expect(fence.textContent).toBe(blocks[i].code)
          expect(fence.querySelector('script, a')).toBeNull()
          expect([...fence.querySelectorAll('[class^=hljs-]')].map(el => [el.className, el.textContent])).toEqual(blocks[i].tokens)
        })
      }
    } finally { editor.destroy() }
  })
})

describe('Finder standalone RPM source', () => {
  const marker = 'finder-rpmspec'
  const fixture = readFileSync('../native/quicklook/tests/fixtures/source/colors.spec', 'utf8')
  const preamble = 'Name: sample\nVersion: 1\nRelease: 1\n%description\n'
  const render = async (source: string) => {
    const pre = document.createElement('pre')
    pre.dataset.language = marker
    pre.textContent = source
    return new DOMParser().parseFromString(await quickLookRender(pre.outerHTML.replace(/\r/g, '&#13;')), 'text/html')
  }

  it('requires the native standalone marker and leaves ordinary fence labels and guesses unchanged', () => {
    expect(createQuickLookHighlighter()(fixture, marker).ranges).toEqual([])
    expect(highlightCode(fixture, marker).ranges).toEqual([])
    expect(highlightCode(fixture).language).not.toBe('rpmspec')
    for (const label of ['spec', 'rpmspec', 'sed', marker + ' extra', '']) {
      expect(createQuickLookHighlighter(true)(fixture, label).ranges).toEqual([])
      expect(quickLookSourceRTF(fixture, label)).toBeNull()
    }
  })

  it('preserves exact ranges, UTF-16 offsets, CRLF and inert shell and RTF text', async () => {
    const source = fixture.replace(/\r?\n/g, '\r\n') + '\t🧪 </pre><script>test()</script>\r\n'
    const tokens = [
      ['hljs-comment', '# RPM preview · café'], ['hljs-attr', 'Name'], ['hljs-attr', 'Version'],
      ['hljs-attr', 'Release'], ['hljs-variable', '%{name}'], ['hljs-keyword', '%description'],
      ['hljs-variable', '%{name}'], ['hljs-keyword', '%build'],
    ]
    let cursor = 0
    const ranges = tokens.map(([className, token]) => {
      const from = source.indexOf(token, cursor)
      cursor = from + token.length
      return { from, to: cursor, className }
    })
    expect(createQuickLookHighlighter(true)(source, marker).ranges).toEqual(ranges)
    const rtf = quickLookSourceRTF(source, marker)
    expect(rtf).toContain('\\u13?\\u10?')
    expect(rtf).toContain('\\{\\\\rtf1\\}')
    expect(rtf).toContain('\\u-10178?\\u-8726?')
    const html = await render(source)
    expect(html.querySelector('pre')?.textContent).toBe(source)
    expect(html.querySelector('script, tag')).toBeNull()
    expect([...html.querySelectorAll('pre span')].map(el => [el.className, el.textContent])).toEqual(tokens)
  })

  it('does not color nested, shell or unfinished macro references', () => {
    const source = preamble + '%{?cond:%{nested}}\n$(echo %{shell})\n%{broken\n%{hidden}'
    const ranges = createQuickLookHighlighter(true)(source, marker).ranges
    expect(ranges.map(({ from, to }) => source.slice(from, to))).toEqual(['Name', 'Version', 'Release', '%description'])
  })

  it('enforces byte, line and token limits without partial color or lost text', async () => {
    const line = preamble + 'x'.repeat(16_384)
    const tokens = preamble + '%{x}\n'.repeat(24_576 - 4)
    const bytes = preamble + ('é'.repeat(8191) + '\n').repeat(7)
    const exact = bytes + 'x'.repeat(128 * 1024 - new TextEncoder().encode(bytes).length - 1) + '\n'
    expect(createQuickLookHighlighter(true)(line, marker).ranges).toHaveLength(4)
    expect(createQuickLookHighlighter(true)(tokens, marker).ranges).toHaveLength(24_576)
    expect(createQuickLookHighlighter(true)(exact, marker).ranges).toHaveLength(4)
    for (const source of [line + 'x', tokens + '%{x}', exact + 'x']) {
      expect(quickLookSourceRTF(source, marker)).toBeNull()
      const html = await render(source)
      expect(html.querySelector('pre')?.textContent).toBe(source)
      expect(html.querySelector('pre span')).toBeNull()
      expect(html.querySelector('.notice')?.textContent).toContain('Source highlighting limit')
    }
  })

  it('retains literal text if adding spans would exceed the Finder HTML output limit', async () => {
    const source = preamble + '%{x}\n'.repeat(8192)
    const nearLimit = '<body><!--' + 'a'.repeat(4 * 1024 * 1024 - 128 * 1024) + '-->'
    const output = await quickLookRender(nearLimit + '<pre data-language="' + marker + '">' + source + '</pre>')
    expect(output.includes('>' + source + '</pre>')).toBe(true)
    expect(output.includes('<span class="hljs-')).toBe(false)
    expect(new TextEncoder().encode(output).length).toBeLessThanOrEqual(4 * 1024 * 1024)
  })
})
