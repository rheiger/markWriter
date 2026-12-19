import { createRef } from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { RectangleMarker } from '@codemirror/view'
import { foldedRanges } from '@codemirror/language'
import type { Editor } from '@tiptap/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { codeHighlightKey } from '../lib/editorCodeHighlight'
import { defaultConfig } from '../lib/preferences'
import { renderedLineMarkers } from '../lib/renderedLineNumbers'
import { useAppStore } from '../store/useAppStore'
import { EditorView, type EditorViewRef } from './EditorView'

const lines = [
  '# Heading', '',
  'Wrapped ☃ &amp; text', '**across** two physical lines.', '',
  '- Outer', '  - Inner', '',
  '```tsx', 'const card = <span>Example</span>', '// another row', '```', '',
  '```mermaid', 'graph TD', 'A --> B', '```', '',
  '## Resumes', '',
  '| A | B |', '|---|---|', '| left | right |', '',
  '```unrecognized', 'Plain fallback', '```',
]

async function mount(content: string) {
  useAppStore.getState().setCurrentDocument({
    id: 'gutters', title: 'Editor gutters', path: '/editor-gutters.md',
    content, isDirty: false, lastModified: new Date(),
  })
  const ref = createRef<EditorViewRef>()
  const result = render(<EditorView ref={ref} />)
  const editor = await waitFor(() => {
    const element = result.container.querySelector<HTMLElement & { editor: Editor }>('.tiptap')
    expect(element?.editor?.isInitialized).toBe(true)
    return element!.editor
  })
  return { ...result, ref, editor }
}

function positions(editor: Editor, source: string) {
  const highlighted = codeHighlightKey.getState(editor.state)?.highlightedNodes ?? new Set()
  return renderedLineMarkers(editor.state.doc, source, highlighted)
}

function copyText(content: HTMLElement) {
  const clipboard = new Map<string, string>()
  const event = new Event('copy', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: {
    clearData: () => clipboard.clear(),
    setData: (format: string, value: string) => clipboard.set(format, value),
  } })
  fireEvent(content, event)
  return clipboard.get('text/plain')
}

describe('editor line numbers', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, config: defaultConfig, error: null }))

  it.each([
    ['LF with final newline', '\n', true],
    ['LF without final newline', '\n', false],
    ['CRLF with final newline', '\r\n', true],
    ['CRLF without final newline', '\r\n', false],
  ])('maps actual rendered model positions against %s', async (_name, newline, finalNewline) => {
    const source = lines.join(newline) + (finalNewline ? newline : '')
    const { ref, container, editor } = await mount(source)
    const markers = positions(editor, source)
    expect(markers.map(({ number, kind }) => [number, kind])).toEqual([
      [1, 'source'], [3, 'source'], [4, 'source'], [6, 'source'], [7, 'source'],
      [1, 'snippet'], [2, 'snippet'], [19, 'source'], [21, 'block'], [23, 'block'], [26, 'source'],
    ])
    const continuation = markers.find(marker => marker.continuation)!
    expect(editor.state.doc.textBetween(continuation.pos, continuation.pos + 6)).toBe('across')
    expect(container.querySelector('.tiptap .rendered-line-numbers')).toBeNull()

    act(() => ref.current!.setMode('source'))
    const cm = await waitFor(() => {
      expect(ref.current!.getEditorView()).toBeTruthy()
      return ref.current!.getEditorView()!
    })
    expect(cm.state.doc.lines).toBe(lines.length + Number(finalNewline))
    expect(container.querySelector('.cm-lineNumbers')).toBeVisible()

    act(() => ref.current!.setMode('markdown'))
    await waitFor(() => expect(container.querySelector('.markwriter-preview')).toBeVisible())
    expect(container.querySelector('.markwriter-preview .rendered-line-numbers, .markwriter-preview .cm-lineNumbers')).toBeNull()
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('anchors highlighted code to its first visual row across indents, wraps and blank lines', async () => {
    const source = ['```python', 'def example():', '    score = 1234567890', '', '\treturn score', '🧭', '```'].join('\n')
    const { container, editor, ref } = await mount(source)
    const scroller = editor.view.dom.closest<HTMLElement>('.rendered-gutter-enabled')!
    const code = editor.view.dom.querySelector('pre code')!
    expect(code.querySelector('[class*=hljs-]')).toBeTruthy()
    const bounds = vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300))
    const ranges = vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
      const boxes: DOMRect[] = []
      if (code.contains(this.startContainer)) {
        const prefix = document.createRange()
        prefix.selectNodeContents(code)
        prefix.setEnd(this.startContainer, this.startOffset)
        const line = prefix.toString().split('\n').length - 1
        // The score line wraps once. The next physical line is empty.
        const top = [0, 20, 60, 80, 100][line]
        if (line && !this.collapsed) boxes.push(new DOMRect(180, top - 20, 0, 16))
        if (this.collapsed || this.toString() !== '\n') boxes.push(new DOMRect(0, top, this.collapsed ? 0 : 8, 16))
      }
      return Object.assign(boxes, { item: (i: number) => boxes[i] ?? null })
    })
    try {
      fireEvent.scroll(scroller)
      await waitFor(() => expect([...container.querySelectorAll<HTMLElement>('.rendered-line-number-snippet')]
        .map(label => [label.textContent, label.style.top])).toEqual([
        ['1', '8px'], ['2', '28px'], ['3', '68px'], ['4', '88px'], ['5', '108px'],
      ]))
      expect(ref.current!.getMarkdown()).toBe(source)
    } finally {
      ranges.mockRestore()
      bounds.mockRestore()
    }
  })

  it('tracks a revised document with Undo/Redo and leaves visual toggles out of both editor histories', async () => {
    const source = lines.join('\r\n') + '\r\n'
    const { ref, container, editor, rerender } = await mount(source)
    act(() => { editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'New block.' }] }) })
    const edited = ref.current!.getMarkdown()
    expect(edited).toBe('New block.\r\n\r\n' + source)
    expect(positions(editor, edited).filter(marker => marker.kind === 'source').map(marker => marker.number))
      .toEqual([1, 3, 5, 6, 8, 9, 21, 28])

    act(() => editor.commands.setTextSelection({ from: 1, to: 11 }))
    const renderedSelection = editor.state.selection
    expect(copyText(editor.view.dom)).toBe('New block.')
    rerender(<EditorView ref={ref} lineNumbers={false} />)
    expect(container.querySelector('.rendered-line-numbers')).toBeNull()
    expect(editor.state.selection.eq(renderedSelection)).toBe(true)
    expect(copyText(editor.view.dom)).toBe('New block.')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(positions(editor, source).some(marker => marker.kind === 'source' && marker.number === 19)).toBe(true)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(edited)

    act(() => ref.current!.setMode('source'))
    const cm = await waitFor(() => {
      expect(ref.current!.getEditorView()).toBeTruthy()
      return ref.current!.getEditorView()!
    })
    expect(container.querySelector('.cm-lineNumbers')).toBeNull()
    act(() => cm.dispatch({ changes: { from: 0, insert: 'Source ' }, selection: { anchor: 5 } }))
    const revision = useAppStore.getState().currentDocument?.revision
    const selection = cm.state.selection
    rerender(<EditorView ref={ref} lineNumbers />)
    expect(ref.current!.getEditorView()).toBe(cm)
    expect(container.querySelector('.cm-lineNumbers')).toBeVisible()
    expect(cm.state.selection.eq(selection)).toBe(true)
    expect(useAppStore.getState().currentDocument?.revision).toBe(revision)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(edited)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('Source ' + edited)
  })

  it.each([
    ['source', '\n'], ['source', '\r\n'], ['markdown', '\n'], ['markdown', '\r\n'],
  ] as const)('repositions an active %s selection with %j when the gutter moves', async (mode, newline) => {
    const source = '# Heading' + newline.repeat(2) + 'Wrapping text '.repeat(24) + (newline === '\n' ? newline : '')
    const { ref, container, rerender } = await mount(source)
    act(() => ref.current!.setMode(mode))
    await waitFor(() => expect(ref.current!.getEditorView()).toBeTruthy())
    const cm = ref.current!.getEditorView()!
    // jsdom has no layout. Supply only the range bounds and let CodeMirror
    // schedule the measurement and paint its real selection layer.
    const measure = vi.spyOn(RectangleMarker, 'forRange').mockImplementation((view, name) =>
      [new RectangleMarker(name, view.dom.querySelector('.cm-lineNumbers') ? 29 : 4, 0, 120, 18)])
    try {
      act(() => {
        cm.focus()
        cm.dispatch({ changes: { from: 2, insert: 'Edited ' } })
        ref.current!.selectAll()
      })
      const edited = source.replace('Heading', 'Edited Heading')
      const edge = () => container.querySelector<HTMLElement>('.cm-selectionBackground')?.style.left
      await waitFor(() => expect(edge()).toBe('29px'))
      const selection = cm.state.selection
      const revision = useAppStore.getState().currentDocument?.revision
      for (const enabled of [false, true]) {
        rerender(<EditorView ref={ref} lineNumbers={enabled} />)
        await waitFor(() => expect(edge()).toBe(enabled ? '29px' : '4px'))
        const continuationLayer = cm.scrollDOM.querySelector<HTMLElement>('.wrap-continuation-layer')!
        const selectionLayer = cm.scrollDOM.querySelector<HTMLElement>('.cm-selectionLayer')!
        expect(Number(continuationLayer.style.zIndex)).toBeGreaterThan(Number(selectionLayer.style.zIndex))
        expect(ref.current!.getEditorView()).toBe(cm)
        expect(cm.state.selection.eq(selection)).toBe(true)
        expect(cm.hasFocus).toBe(true)
        expect(useAppStore.getState().currentDocument?.revision).toBe(revision)
        expect(copyText(cm.contentDOM)).toBe(edited)
        expect(ref.current!.getMarkdown()).toBe(edited)
      }
      act(() => ref.current!.undo())
      expect(ref.current!.getMarkdown()).toBe(source)
      act(() => ref.current!.redo())
      expect(ref.current!.getMarkdown()).toBe(edited)
    } finally {
      measure.mockRestore()
    }
  })

  it.each([9, 99])('reserves and releases gutter width after adding a line to %i lines', async boundary => {
    const source = Array.from({ length: boundary }, (_, index) => index === 1 ? '' : String(index + 1)).join('\r\n')
    const { ref, container } = await mount(source)
    const renderedDigits = (selector: string) => container.querySelector<HTMLElement>(selector)
      ?.style.getPropertyValue('--rendered-number-digits')
    const wysiwyg = '.rendered-gutter-enabled:has(.tiptap)'
    const preview = '.standalone-preview.rendered-gutter-enabled'
    expect(renderedDigits(wysiwyg)).toBe(String(String(boundary).length))
    act(() => ref.current!.setMode('source'))
    const cm = await waitFor(() => {
      expect(ref.current!.getEditorView()).toBeTruthy()
      return ref.current!.getEditorView()!
    })
    const spacer = () => container.querySelector('.cm-lineNumbers .cm-gutterElement')?.textContent
    expect(spacer()).toBe(String(boundary))
    act(() => cm.dispatch({ changes: { from: cm.state.doc.length, insert: '\n' } }))
    const next = '9'.repeat(String(boundary + 1).length)
    expect(spacer()).toBe(next)
    expect(ref.current!.getMarkdown()).toBe(source + '\r\n')
    act(() => ref.current!.undo())
    expect(spacer()).toBe(String(boundary))
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => ref.current!.redo())
    expect(spacer()).toBe(next)
    act(() => ref.current!.setMode('preview'))
    await waitFor(() => expect(renderedDigits(preview)).toBe(String(next.length)))
    act(() => ref.current!.setMode('wysiwyg'))
    await waitFor(() => expect(renderedDigits(wysiwyg)).toBe(String(next.length)))
    expect(ref.current!.getMarkdown()).toBe(source + '\r\n')
  })

  it('keeps the physical labels and exact copied range across a folded Source block and Split', async () => {
    useAppStore.getState().updateConfig({ collapseSource: true })
    const eol = '\r\n'
    const source = lines.join(eol)
    const { ref, container, rerender } = await mount(source)
    act(() => ref.current!.setMode('source'))
    const cm = await waitFor(() => {
      expect(ref.current!.getEditorView()).toBeTruthy()
      return ref.current!.getEditorView()!
    })
    const visibleRows = () => [...container.querySelectorAll('.cm-lineNumbers .cm-gutterElement')]
      .slice(1).map(element => element.textContent).filter(Boolean)
    const fold = () => foldedRanges(cm.state).size
    expect(fold()).toBe(1)
    expect(visibleRows()).toContain('14')
    expect(visibleRows()).not.toContain('15')
    expect(visibleRows()).not.toContain('16')
    expect(visibleRows()).toContain('17')
    expect(visibleRows()).toContain('19')
    expect(visibleRows().slice(0, 8)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])

    act(() => cm.dispatch({ selection: { anchor: cm.state.doc.line(17).to, head: cm.state.doc.line(18).from } }))
    const viewSelection = cm.state.selection
    expect(copyText(cm.contentDOM)).toBe(eol)
    rerender(<EditorView ref={ref} lineNumbers={false} />)
    expect(container.querySelector('.cm-lineNumbers')).toBeNull()
    expect(fold()).toBe(1)
    expect(cm.state.selection.eq(viewSelection)).toBe(true)
    expect(copyText(cm.contentDOM)).toBe(eol)
    rerender(<EditorView ref={ref} lineNumbers />)
    act(() => ref.current!.setMode('markdown'))
    await waitFor(() => expect(container.querySelector('.markwriter-preview')).toBeVisible())
    expect(container.querySelector('.markwriter-preview .rendered-line-numbers')).toBeNull()
    const placeholder = container.querySelector('.source-fold')
    expect(placeholder).toHaveTextContent('Mermaid')
    fireEvent.click(placeholder!)
    await waitFor(() => expect(fold()).toBe(0))
    expect(visibleRows()).toEqual(expect.arrayContaining(['14', '15', '16', '17', '19']))
    expect(cm.state.selection.eq(viewSelection)).toBe(true)
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('numbers the text after an empty block in a nested list', async () => {
    const source = '- First\n  -\n  - Nested\n\n## After nested list'
    const { editor, ref } = await mount(source)
    expect(positions(editor, source).map(marker => marker.number)).toEqual([1, 3, 5])
    expect(ref.current!.getMarkdown()).toBe(source)
  })
})
