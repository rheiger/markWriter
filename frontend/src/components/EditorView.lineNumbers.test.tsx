import { createRef } from 'react'
import { act, render, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { codeHighlightKey } from '../lib/editorCodeHighlight'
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

describe('editor line numbers', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))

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

  it('tracks a revised document with Undo/Redo and leaves visual toggles out of both editor histories', async () => {
    const source = lines.join('\r\n') + '\r\n'
    const { ref, container, editor, rerender } = await mount(source)
    act(() => { editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'New block.' }] }) })
    const edited = ref.current!.getMarkdown()
    expect(edited).toBe('New block.\r\n\r\n' + source)
    expect(positions(editor, edited).filter(marker => marker.kind === 'source').map(marker => marker.number))
      .toEqual([1, 3, 5, 6, 8, 9, 21, 28])

    rerender(<EditorView ref={ref} lineNumbers={false} />)
    expect(container.querySelector('.rendered-line-numbers')).toBeNull()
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

  it('reserves source width for the full document at a digit transition', async () => {
    const source = '1\n\n3\n4\n5\n6\n7\n8\n9'
    const { ref, container } = await mount(source)
    act(() => ref.current!.setMode('source'))
    const cm = await waitFor(() => {
      expect(ref.current!.getEditorView()).toBeTruthy()
      return ref.current!.getEditorView()!
    })
    const spacer = () => container.querySelector('.cm-lineNumbers .cm-gutterElement')?.textContent
    expect(spacer()).toBe('9')
    act(() => cm.dispatch({ changes: { from: cm.state.doc.length, insert: '\n' } }))
    expect(spacer()).toBe('99')
    act(() => ref.current!.undo())
    expect(spacer()).toBe('9')
    expect(ref.current!.getMarkdown()).toBe(source)
  })
})
