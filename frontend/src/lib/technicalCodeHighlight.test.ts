import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { describe, expect, it } from 'vitest'
import { AUTO_LIMIT, CODE_LIMIT, createCodeHighlighter, highlightCode } from './codeHighlight'
import { HighlightedCodeBlock, sourceCodeHighlighting } from './editorCodeHighlight'
import { quickLookRender } from './quickLookRender'
import { createHtmlExport } from './htmlExport'
import { renderMappedMarkdown, toWysiwygHtml } from './markdown'

const owner = { documentId: 'fixture', revision: 0, generation: 1 }
const fixtures = [
  { label: 'sed', keyword: 's', code: 's/example/replacement/g' },
  { label: 'SeD', keyword: 's', code: String.raw`2,$ s/世界😀\/x/<tag>\/y&/gp` },
  { label: 'java', keyword: 'class', code: 'public class Example { String text = "世界😀<tag>&"; }' },
  { label: 'pl', keyword: 'my', code: 'my $message = "Welt😀<tag>&";\nprint $message;' },
  { label: 'awk', keyword: 'BEGIN', code: 'BEGIN { print "Welt😀<tag>&"; }\n$1 ~ /test/ { print $0; }' },
  { label: 'CMake', keyword: 'message', code: 'cmake_minimum_required(VERSION 3.24)\nmessage(STATUS "Welt😀<tag>&")' },
  { label: 'ps1', keyword: 'if', code: 'if ($ready) { Write-Output "Welt😀<tag>&" }' },
  { label: 'bat', keyword: 'if', code: 'if defined READY echo Welt😀<tag>&' },
  { label: 'gitignore', keyword: '!', code: '# Welt😀<tag>&\n!keep/**' },
]

describe('explicit technical code fences', () => {
  it.each(fixtures)('styles $label in both editors, Preview and offline HTML', async ({ label, keyword, code }) => {
    const source = `\`\`\`${label}\n${code}\n\`\`\`\n`
    const state = EditorState.create({ doc: source, extensions: [markdown(), sourceCodeHighlighting] })
    const keywordStart = source.indexOf(keyword, source.indexOf('\n'))
    let sourceKeyword = false
    state.field(sourceCodeHighlighting).decorations.between(keywordStart, keywordStart + keyword.length, (from, to, decoration) => {
      if (decoration.spec.class === 'hljs-keyword' && state.sliceDoc(from, to) === keyword) sourceKeyword = true
    })
    expect(sourceKeyword).toBe(true)
    expect(state.doc.toString()).toBe(source)

    const editor = new Editor({
      extensions: [StarterKit.configure({ codeBlock: false }), HighlightedCodeBlock],
      content: toWysiwygHtml(source),
    })
    try {
      const preview = renderMappedMarkdown(source, owner)
      const exported = await createHtmlExport(source)
      const outputs = [editor.view.dom, ...[preview.html, exported].map(html => new DOMParser().parseFromString(html, 'text/html'))]
      for (const output of outputs) {
        const fence = output.querySelector('pre > code')!
        expect(fence.textContent).toBe(`${code}\n`)
        expect([...fence.querySelectorAll('.hljs-keyword')].map(token => token.textContent)).toContain(keyword)
        expect(fence.querySelector('tag')).toBeNull()
      }
    } finally {
      editor.destroy()
    }
  })

  it('keeps the existing automatic candidates and plain fallback', () => {
    const perl = 'my $message = "Welt";'
    expect(highlightCode(perl, 'perl title="example"').ranges).toEqual(highlightCode(perl, 'pl').ranges)
    expect(highlightCode(perl, 'perl').ranges.length).toBeGreaterThan(0)
    for (const { label, code } of fixtures) {
      expect(['java', 'perl', 'awk', 'cmake', 'powershell', 'dos', 'ignore', 'sed']).not.toContain(highlightCode(code).language)
      expect(highlightCode(code, 'unknown').ranges).toEqual([])
      expect(createCodeHighlighter(false)(code, label).ranges).toEqual([])
    }
    const code = 'class Example {}\n'.repeat(Math.ceil(CODE_LIMIT / 17) + 1)
    const source = `\`\`\`java\n${code}\`\`\`\n`
    const preview = new DOMParser().parseFromString(renderMappedMarkdown(source, owner).html, 'text/html')
    expect(preview.querySelector('pre > code')?.textContent).toBe(code)
    expect(preview.querySelector('[class*="hljs-"]')).toBeNull()
  })
})

describe('normalized automatic fence input', () => {
  const python = 'def greet(name):\n    print("Grüezi 😀", name)\n    return None\n'
  const padding = AUTO_LIMIT - new TextEncoder().encode(python).length - 2
  const exact = `${python}#${'a'.repeat(padding)}\n`
  const padded = `\`\`\`\n${exact}\`\`\``.replace(/^(?=.)/gm, '  ')

  it.each([
    ['after blank fences', '```\n\n```\n\n'.repeat(8) + '```\n' + python + '```', python, true],
    ['padded root', padded, exact, true],
    ['padded quote', padded.replace(/^(?=.)/gm, '> '), exact, true],
    ['padded list continuation', '- item\n\n' + padded.replace(/^(?=.)/gm, '  '), exact, true],
    ['unclosed with no final newline at 2 KiB', '```\n' + exact.slice(0, -1) + 'a', exact.slice(0, -1) + 'a', true],
    ['unclosed with no final newline over 2 KiB', '```\n' + exact.slice(0, -1) + 'aa', exact.slice(0, -1) + 'aa', false],
  ] as const)('agrees across all surfaces %s', async (_name, source, code, highlighted) => {
    const state = EditorState.create({ doc: source, extensions: [markdown(), sourceCodeHighlighting] })
    const offset = source.indexOf('def greet')
    let sourceKeyword = false
    state.field(sourceCodeHighlighting).decorations.between(offset, offset + 3, (from, to, decoration) => {
      if (decoration.spec.class === 'hljs-keyword' && state.sliceDoc(from, to) === 'def') sourceKeyword = true
    })
    expect(sourceKeyword).toBe(highlighted)
    expect(state.doc.toString()).toBe(source)

    const editor = new Editor({
      extensions: [StarterKit.configure({ codeBlock: false }), HighlightedCodeBlock], content: toWysiwygHtml(source),
    })
    try {
      const preview = renderMappedMarkdown(source, owner)
      const exported = await createHtmlExport(source)
      for (const output of [editor.view.dom, ...[preview.html, exported].map(html => new DOMParser().parseFromString(html, 'text/html'))]) {
        const fence = [...output.querySelectorAll('pre > code')].at(-1)!
        expect(fence.textContent).toBe(code)
        expect(!!fence.querySelector('.hljs-keyword')).toBe(highlighted)
      }
    } finally { editor.destroy() }
  })
})

describe('explicit sed substitutions', () => {
  const code = 's/example/replacement/g'
  it('separates the command, pattern, replacement and flags in Markdown and Finder', async () => {
    expect(highlightCode(code, 'SeD sample').ranges).toEqual([
      { from: 0, to: 1, className: 'hljs-keyword' },
      { from: 2, to: 9, className: 'hljs-regexp' },
      { from: 10, to: 21, className: 'hljs-symbol' },
      { from: 22, to: 23, className: 'hljs-meta' },
    ])
    const html = await quickLookRender('<html><body></body></html>', '```sed\n' + code + '\n```')
    const fence = new DOMParser().parseFromString(html, 'text/html').querySelector('pre code')!
    expect(fence.textContent).toBe(code + '\n')
    expect([...fence.querySelectorAll('[class^=hljs-]')].map(el => el.textContent))
      .toEqual(['s', 'example', 'replacement', 'g'])
  })

  it('handles comments, addresses and escaped delimiters without evaluating text', () => {
    const input = '# 😀\r\n' + String.raw`/a\/b/,$ s#x\#y#$(echo 😀)\#z#2p`
    const tokens = highlightCode(input, 'sed').ranges.map(({ from, to, className }) => [className, input.slice(from, to)])
    expect(tokens).toEqual([
      ['hljs-comment', '# 😀'], ['hljs-number', '/a\\/b/'], ['hljs-number', '$'],
      ['hljs-keyword', 's'], ['hljs-regexp', 'x\\#y'], ['hljs-symbol', '$(echo 😀)\\#z'], ['hljs-meta', '2p'],
    ])
    const escapes = '\\'.repeat(2000)
    expect(highlightCode('s/' + escapes + '/y/g', 'sed').ranges[1].to).toBe(2002)
  })

  it('declines bracket expressions in patterns and addresses without splitting on their delimiters', () => {
    for (const input of ['s/[^/]/g', 's#[^#]#p', 's/[ab]/x/g', '/[^/s/x/y/g', '1,/[^/s/x/y/g', '/[ab]/s/x/y/g']) {
      expect(highlightCode(input, 'sed').ranges).toEqual([])
    }
    expect(highlightCode(String.raw`/\[/s/\[/[x]/g`, 'sed').ranges).toHaveLength(5)
  })

  it('leaves unsupported, incomplete and oversized lines plain and preserves later fences', () => {
    const highlight = createCodeHighlighter(true)
    for (const input of ['s/a/b', 's/a/b\\/', 's/a/b/e', 'echo "$HOME"', 'sed s/a/b/g', 's/' + '\\'.repeat(2001) + '/y/g',
      's/' + 'x'.repeat(2048) + '/y/g', (code + '\n').repeat(180)]) {
      expect(highlight(input, 'sed').ranges).toEqual([])
    }
    expect(highlight(code, 'sed').ranges).toHaveLength(4)
  })
})
