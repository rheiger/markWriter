import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { readFileSync } from 'node:fs'
import { foldedRanges } from '@codemirror/language'
import { EditorView as CMView } from '@codemirror/view'
import { SearchQuery, setSearchQuery, findNext, openSearchPanel } from '@codemirror/search'
import { createRef } from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { EditorView, restoreSourcePatch, type EditorViewRef } from './EditorView'
import { toWysiwygHtml } from '../lib/markdown'
import { saveWithDialog, useAppStore } from '../store/useAppStore'
import mermaid from 'mermaid'

it('keeps malformed and oversized fences readable across views and preserves the mixed document through Undo', async () => {
  useAppStore.setState({ documents: [], currentDocument: null, error: null })
  const oversized = 'flowchart LR\n  A["LEFTBOUNDARY' + 'x'.repeat(50_000) + 'RIGHTBOUNDARY"] --> B\n'
  const fixture = readFileSync('../tools/fixtures/mixed-fences/adversarial.md', 'utf8')
  const source = fixture.replace('## Late Mermaid', '```mermaid\n' + oversized + '```\n\n## Late Mermaid').replaceAll('\n', '\r\n')
  const before = vi.mocked(mermaid.render).getMockImplementation()
  vi.mocked(mermaid.render).mockImplementation(async (_id, chart) => {
    if (chart.includes('Draft --> [')) throw new Error('Invalid diagram')
    const label = chart.includes('Recovered --> Complete') ? 'Final recovered diagram' : 'Other diagram'
    return { svg: `<svg><text>${label}</text></svg>`, diagramType: 'flowchart' }
  })
  try {
    const { ref, editor, container } = await mount(source)
    const check = async (surface: string) => {
      const bad = `${surface} [data-type="mermaid"]`
      // Raw source is visible while the async renderer is still pending.
      // Require the final diagnostic, fallback and later SVG in the same render.
      await waitFor(() => {
        const [malformed, middle, tooLarge, final] = container.querySelectorAll(bad)
        expect(malformed?.querySelector('pre')?.textContent).toBe('flowchart LR\n  Draft --> [\n')
        expect(malformed?.querySelector('[role=status]')?.textContent).toContain('Invalid diagram')
        expect(middle?.querySelector('svg')?.textContent).toBe('Other diagram')
        expect(tooLarge?.querySelector('[role=status]')?.textContent).toContain('50,000 UTF-16 code units')
        expect(tooLarge?.querySelector('pre code')?.textContent).toBe(oversized)
        expect(tooLarge?.querySelector('svg')).toBeNull()
        expect(final?.querySelector('svg')?.textContent).toBe('Final recovered diagram')
      })
      expect(ref.current!.getMarkdown()).toBe(source)
    }
    await check('.tiptap')
    act(() => editor.commands.insertContentAt(1, 'Edited '))
    act(() => ref.current!.undo())
    await markdown(ref)
    await check('.markwriter-preview')
    act(() => ref.current!.setMode('preview'))
    await check('.standalone-preview .markwriter-preview')
    expect(container.querySelector('.markwriter-preview a')?.getAttribute('title')).toBe('https://example.com/')
    expect(container.querySelector('.markwriter-preview a')?.hasAttribute('href')).toBe(false)
    await markdown(ref)
    act(() => ref.current!.selectAll())
    expect(ref.current!.getSelection()).toBe(source)
    expect(useAppStore.getState().currentDocument).toMatchObject({ content: source, isDirty: false })
    expect(vi.mocked(mermaid.render).mock.calls.some(([, chart]) => chart === oversized)).toBe(false)
  } finally {
    if (before) vi.mocked(mermaid.render).mockImplementation(before)
    else vi.mocked(mermaid.render).mockReset()
  }
})

const chart = 'flowchart TD\n  A["<b>Start</b> & finish"] --> B[End]'
const fixture = '# Document\n\nA paragraph.\n\n```mermaid\n' + chart + '\n```\n\n| Name | Value |\n| --- | --- |\n| **Bold** | a \\| b |\n\n- [x] Done\n- [ ] Pending\n'

async function mount(content = fixture) {
  useAppStore.getState().setCurrentDocument({
    id: 'doc-1', title: 'Test', content, path: '/test.md', isDirty: false, lastModified: new Date(),
  })
  const ref = createRef<EditorViewRef>()
  const result = render(<EditorView ref={ref} />)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  const editor = (result.container.querySelector('[data-active="true"] .tiptap') as HTMLElement & { editor: Editor }).editor
  return { ...result, ref, editor }
}

async function markdown(ref: React.RefObject<EditorViewRef>) {
  act(() => ref.current!.setMode('markdown'))
  await waitFor(() => expect(ref.current?.getEditorView()).toBeTruthy())
}
async function wysiwyg(ref: React.RefObject<EditorViewRef>) {
  act(() => ref.current!.setMode('wysiwyg'))
  await waitFor(() => expect(document.querySelector('[data-active="true"] .tiptap')).toBeVisible())
}

describe('document fidelity with real editors', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))

  it.each([[6, 14], [14, 6], [11, 11]])('restores a native source range reset on focus (%d → %d)', async (anchor, head) => {
    const source = 'draft existing text'
    const { ref } = await mount(source)
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    act(() => {
      view.dispatch({ changes: { from: source.length, insert: '!' }, selection: { anchor, head } })
      view.contentDOM.blur()
    })
    // Model Chromium's dialog teardown. The browser collapses its selection
    // even though CodeMirror retained the correct anchor and head.
    const focus = view.focus.bind(view)
    const reset = vi.spyOn(view, 'focus').mockImplementationOnce(() => {
      focus()
      const first = view.domAtPos(0)
      document.getSelection()!.collapse(first.node, first.offset)
    })
    const dirty = useAppStore.getState().currentDocument
    act(() => ref.current!.focus())
    reset.mockRestore()
    const selection = document.getSelection()!
    expect(view.posAtDOM(selection.anchorNode!, selection.anchorOffset)).toBe(anchor)
    expect(view.posAtDOM(selection.focusNode!, selection.focusOffset)).toBe(head)
    expect(view.state.selection.main).toMatchObject({ anchor, head })
    expect(useAppStore.getState().currentDocument).toBe(dirty)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('preserves the untouched paragraph and final LF in the #201 reproduction', async () => {
    const source = 'Intro paragraph.\n\nFirst wrapped line\ncontinues on the second line\nand ends on the third.\n'
    const { ref, editor } = await mount(source)
    act(() => editor.commands.insertContentAt(1, 'Edited '))
    expect(ref.current!.getMarkdown()).toBe('Edited ' + source)
    expect(useAppStore.getState().currentDocument?.content).toBe('Edited ' + source)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('Edited ' + source)
  })

  it.each([
    ['Heading 2', (view: EditorViewRef) => view.setHeadingLevel(2), (text: string) => '## ' + text],
    ['Ordered list', (view: EditorViewRef) => view.toggleOrderedList(), (text: string) => '1.  ' + text],
    ['Unordered list', (view: EditorViewRef) => view.toggleBulletList(), (text: string) => '-   ' + text],
    ['Code block', (view: EditorViewRef) => view.toggleCodeBlock(), (text: string) => '```\n' + text + '\n```'],
    ['Paragraph', (view: EditorViewRef) => view.setHeadingLevel(0), (text: string) => text],
  ] as const)('commits the first and subsequent input in a new %s without formatting review', async (_name, format, serialize) => {
    const title = '# Sample title'
    const source = title + '\n\n'
    const { ref, editor } = await mount(source)
    const { closeHistory } = await import('@tiptap/pm/history')
    const revision = () => useAppStore.getState().currentDocument?.revision ?? 0
    const initialRevision = revision()
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
      editor.commands.splitBlock()
      format(ref.current!)
    })
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(revision()).toBe(initialRevision)
    expect(editor.state.selection.$from.parent.content.size).toBe(0)
    const caret = editor.state.selection.from

    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('O'))))
    const expected = (text: string) => title + '\n\n' + serialize(text) + '\n\n'
    expect(ref.current!.getMarkdown()).toBe(expected('O'))
    expect(revision()).toBe(initialRevision + 1)
    expect(editor.state.selection.from).toBe(caret + 1)
    expect(editor.isEditable).toBe(true)
    expect(screen.queryByRole('group', { name: 'Review Markdown formatting' })).toBeNull()

    act(() => editor.view.dispatch(editor.state.tr.insertText('ne')))
    expect(ref.current!.getMarkdown()).toBe(expected('One'))
    expect(revision()).toBe(initialRevision + 2)
    expect(editor.state.selection.from).toBe(caret + 3)

    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(expected('One'))
    await markdown(ref)
    await wysiwyg(ref)
    expect(ref.current!.getMarkdown()).toBe(expected('One'))
  })

  it('keeps source-backed empty blocks and an inactive document when inserting a toolbar heading in CRLF source', async () => {
    const other = { id: 'other', title: 'Other tab', content: '# Other\r\n', isDirty: false, lastModified: new Date(), revision: 9 }
    useAppStore.getState().setCurrentDocument(other)
    const title = '# Tïtle 😀  '
    const gap = '\r\n\r\n[site]: https://example.com\r\n\r\n\r\n'
    const rest = '###\r\n\r\n```js\r\n```\r\n\r\nKeep  [site].'
    const source = title + gap + rest
    const { ref, editor } = await mount(source)
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
      expect(editor.commands.splitBlock()).toBe(true)
      expect(editor.state.selection.$from.parent.type.name).toBe('paragraph')
      expect(editor.state.selection.$from.parent.content.size).toBe(0)
      ref.current!.setHeadingLevel(2)
    })
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(editor.state.selection.$from.parent.content.size).toBe(0)
    act(() => editor.view.dispatch(editor.state.tr.insertText('Ö')))

    const expected = title + gap + '## Ö\r\n\r\n' + rest
    expect(ref.current!.getMarkdown()).toBe(expected)
    expect(useAppStore.getState().currentDocument).toMatchObject({ id: 'doc-1', content: expected, isDirty: true, revision: 1 })
    expect(useAppStore.getState().documents.find(doc => doc.id === other.id)).toMatchObject({ content: other.content, isDirty: false, revision: 9 })
    expect(editor.isEditable).toBe(true)
  })

  it('inserts a toolbar heading after a live edit to repeated spaces', async () => {
    const source = 'Two words.\r\n\r\n# Sample title\r\n'
    const { ref, editor } = await mount(source)
    act(() => editor.view.dispatch(editor.state.tr.insertText(' ', 5)))
    expect(editor.state.doc.firstChild!.textContent).toBe('Two  words.')
    expect(ref.current!.getMarkdown()).toBe('Two  words.\r\n\r\n# Sample title\r\n')
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1)
      editor.commands.splitBlock()
      ref.current!.setHeadingLevel(2)
    })
    act(() => editor.view.dispatch(editor.state.tr.insertText('O')))
    expect(ref.current!.getMarkdown()).toBe('Two  words.\r\n\r\n# Sample title\r\n\r\n## O\r\n')
  })

  it('inserts a toolbar code block before an authored empty fence with a language', async () => {
    const title = '# Sample title\n\n'
    const suffix = '```js\n```\n\nAfter\n'
    const source = title + suffix
    const { ref, editor } = await mount(source)
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
      editor.commands.splitBlock()
      ref.current!.toggleCodeBlock()
    })
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock')
    expect(editor.state.selection.$from.parent.content.size).toBe(0)
    act(() => editor.view.dispatch(editor.state.tr.insertText('O')))
    expect(ref.current!.getMarkdown()).toBe(title + '```\nO\n```\n\n' + suffix)
    expect(editor.isEditable).toBe(true)
    act(() => editor.view.dispatch(editor.state.tr.insertText('ne')))
    const expected = title + '```\nOne\n```\n\n' + suffix
    expect(ref.current!.getMarkdown()).toBe(expected)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(expected)
  })

  it.each([1, 3])('preserves byte-only whitespace edits and further typing (%i original spaces)', async existing => {
    const source = 'Two' + ' '.repeat(existing) + 'words.\r\n\r\nKeep wrap\r\nnext.\r\n'
    const { ref, editor } = await mount(source)
    const { closeHistory } = await import('@tiptap/pm/history')
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText(' ', 5))))
    const spaced = source.replace('words.', ' words.')
    expect(editor.getText()).toContain('Two  words.')
    expect(ref.current!.getMarkdown()).toBe(spaced)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(true)

    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('W', 6, 7))))
    const typed = spaced.replace('words.', 'Words.')
    expect(ref.current!.getMarkdown()).toBe(typed)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(spaced)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(spaced)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(typed)
    await markdown(ref)
    await wysiwyg(ref)
    expect(ref.current!.getMarkdown()).toBe(typed)
  })

  it('removes one typed space from a partly collapsed source run', async () => {
    const source = 'Two   words.\n\nKeep wrap\nnext.\n'
    const { ref, editor } = await mount(source)
    const { closeHistory } = await import('@tiptap/pm/history')
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText(' ', 5))))
    const spaced = source.replace('words.', ' words.')
    expect(ref.current!.getMarkdown()).toBe(spaced)
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.delete(5, 6))))
    expect(editor.getText()).toContain('Two words.')
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(spaced)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it.each(['', '\n', '\r\n'])('retains the original suffix after deleting the final block (%j)', async finalNewline => {
    const newline = finalNewline || '\n'
    const remaining = 'Keep wraps' + newline + 'right here.'
    const source = remaining + newline + newline + 'Remove the last block.' + finalNewline
    const { ref, editor } = await mount(source)
    act(() => editor.view.dispatch(editor.state.tr.delete(editor.state.doc.child(0).nodeSize, editor.state.doc.content.size)))
    expect(ref.current!.getMarkdown()).toBe(remaining + finalNewline)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('keeps a source-only reference before a deleted final block', async () => {
    const remaining = 'Keep wraps\nright here.\n\n[ref]: https://example.com'
    const source = remaining + '\n\nRemove the last block.'
    const { ref, editor } = await mount(source)
    act(() => editor.view.dispatch(editor.state.tr.delete(editor.state.doc.child(0).nodeSize, editor.state.doc.content.size)))
    expect(ref.current!.getMarkdown()).toBe(remaining)
  })

  it.each(['', '\n', '\r\n'])('preserves only the original final ending after clear-all (%j)', async finalNewline => {
    const newline = finalNewline || '\n'
    const source = 'First paragraph.' + newline + newline + 'Second paragraph.' + finalNewline
    const { ref, editor } = await mount(source)
    act(() => { editor.commands.selectAll(); editor.commands.deleteSelection() })
    expect(editor.getText()).toBe('')
    expect(ref.current!.getMarkdown()).toBe(finalNewline)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('keeps source-only reference definitions when all rendered text is deleted', async () => {
    const leading = '[leading]: https://example.com'
    const middle = '[middle]: https://example.org'
    const source = leading + '\r\n\r\nFirst paragraph.\r\n\r\n' + middle + '\r\n\r\nLast paragraph.'
    const { ref, editor } = await mount(source)
    act(() => { editor.commands.selectAll(); editor.commands.deleteSelection() })
    expect(editor.getText()).toBe('')
    expect(ref.current!.getMarkdown()).toBe(leading + '\r\n\r\n' + middle)
  })

  it('keeps the literal bytes of the installed Ubuntu dirty-owner edit as each character is typed', async () => {
    const source = 'AssociationOwnerSentinel\n'
    const { ref, editor } = await mount(source)
    for (const character of ' dirty-draft') {
      act(() => editor.view.dispatch(editor.state.tr.insertText(character, editor.state.doc.child(0).content.size + 1)))
    }
    expect(editor.getText()).toBe('AssociationOwnerSentinel dirty-draft')
    expect(ref.current!.getMarkdown()).toBe('AssociationOwnerSentinel dirty-draft\n')
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(true)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('escapes a literal edit when its raw Markdown would create formatting', async () => {
    const source = 'Intro.\n'
    const { ref, editor } = await mount(source)
    act(() => editor.view.dispatch(editor.state.tr.insertText(' **literal**', 7)))
    expect(editor.getText()).toBe('Intro. **literal**')
    const canonical = ref.current!.getMarkdown()
    expect(canonical).toBe('Intro. \\*\\*literal\\*\\*\n')
    expect(toWysiwygHtml(canonical)).toBe('<p>Intro. **literal**</p>\n')
  })

  it('places an edit in the selected occurrence of wrapped repeated text', async () => {
    const source = 'repeat\r\nrepeat\r\n'
    const { ref, editor } = await mount(source)
    act(() => editor.view.dispatch(editor.state.tr.insertText('repeat ', 1)))
    expect(ref.current!.getMarkdown()).toBe('repeat repeat\r\nrepeat\r\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('preserves wraps, mixed line endings, hard breaks and indent inside a changed block', async () => {
    const source = '> First line.  \r\n> Middle wrapped\n>   and continued.\\\r\n> Last line.'
    const { ref, editor } = await mount(source)
    let position = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.startsWith('Middle')) position = pos
    })
    expect(position).toBeGreaterThan(0)
    act(() => editor.view.dispatch(editor.state.tr.insertText('Edited ', position)))
    const edited = source.replace('Middle wrapped', 'Edited Middle wrapped')
    expect(ref.current!.getMarkdown()).toBe(edited)
    await markdown(ref)
    await wysiwyg(ref)
    expect(ref.current!.getMarkdown()).toBe(edited)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('preserves list markers, sibling wraps and blank lines during inline formatting', async () => {
    const source = '*   Format this line\n    and keep the wrap.\n\n*   Keep this item\n    with its spacing.\n'
    const { ref, editor } = await mount(source)
    let position = 0
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.startsWith('Format')) position = pos
    })
    expect(position).toBeGreaterThan(0)
    act(() => editor.view.dispatch(editor.state.tr.addMark(position, position + 6, editor.schema.marks.bold.create())))
    expect(ref.current!.getMarkdown()).toBe(source.replace('Format', '**Format**'))
  })

  it('inserts the first rendered paragraph without consuming unrendered source', async () => {
    const source = '[site]: https://example.com\r\n'
    const { ref, editor } = await mount(source)
    act(() => editor.commands.insertContentAt(1, 'New paragraph.'))
    expect(ref.current!.getMarkdown()).toBe('New paragraph.\r\n\r\n' + source)
  })

  it('rewrites only the touched block when a replacement crosses a source wrap', async () => {
    const source = 'Alpha first\r\n  continuation beta.\r\n\r\n[site]: https://example.com\r\n\r\nUnchanged\r\n  [site].\r\n'
    const { ref, editor } = await mount(source)
    act(() => editor.view.dispatch(editor.state.tr.insertText('edited', 7, 25)))
    expect(ref.current!.getMarkdown()).toBe(
      'Alpha edited beta.\r\n\r\n[site]: https://example.com\r\n\r\nUnchanged\r\n  [site].\r\n',
    )
    expect(useAppStore.getState().error).toBeNull()
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('stages an unprovable edit until explicitly applied or discarded', async () => {
    const source = 'Before.\n\n- List item.\n\n  [inside]: https://example.com\n\n  Its next paragraph.\n\nOutside keeps\n[inside].\n'
    const { ref, editor } = await mount(source)
    const { closeHistory } = await import('@tiptap/pm/history')
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('Prior ', 1))))
    const prior = 'Prior ' + source
    expect(ref.current!.getMarkdown()).toBe(prior)
    const replaceList = () => act(() => {
      const first = editor.state.doc.child(0), list = editor.state.doc.child(1)
      const paragraph = editor.schema.nodes.paragraph.create(null, editor.schema.text('New paragraph.'))
      editor.view.dispatch(closeHistory(editor.state.tr.replaceWith(first.nodeSize, first.nodeSize + list.nodeSize, paragraph)))
    })
    replaceList()
    expect(screen.getByRole('group', { name: 'Review Markdown formatting' })).toBeVisible()
    expect(editor.getText()).toContain('New paragraph.')
    expect(ref.current!.getMarkdown()).toBe(prior)
    expect(editor.isEditable).toBe(false)
    const store = useAppStore.getState()
    await act(async () => {
      expect(await store.saveDocument()).toBe(false)
      expect(await store.saveDocumentAs('/copy.md')).toBe(false)
      expect(await store.saveAll()).toBe(false)
      expect(await store.closeDocument('doc-1')).toBe(false)
    })
    act(() => ref.current!.setMode('markdown'))
    expect(ref.current!.getEditorView()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Discard rendered edit' }))
    expect(editor.getText()).not.toContain('New paragraph.')
    expect(ref.current!.getMarkdown()).toBe(prior)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(prior)

    replaceList()
    fireEvent.click(screen.getByRole('button', { name: 'Apply edit and formatting changes' }))
    expect(ref.current!.getMarkdown()).toBe('Prior Before.\n\nNew paragraph.\n\nOutside keeps [inside](https://example.com).')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(prior)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toContain('New paragraph.')
  })

  it('saves captured exact bytes through desktop IPC, preserves newer edits, and reopens Save As', async () => {
    const path = '/test.md', copy = '/copy.md'
    const source = 'Intro paragraph.\r\n\r\nKeep these\r\nwrapped lines.'
    const disk = new Map([[path, source]])
    let finishWrite: (() => void) | undefined
    vi.stubGlobal('isTauri', true)
    mockIPC(async (command, raw) => {
      const args = raw as { id: string; content: string; path: string; expected?: string }
      if (command === 'save_document') {
        if (disk.get(args.path) !== args.expected) throw { diskState: 'changed' }
        await new Promise<void>(resolve => { finishWrite = resolve })
        disk.set(args.path, args.content)
        return { path: args.path }
      }
      if (command === 'plugin:dialog|save') return copy
      if (command === 'canonical_document_path') return args.path
      if (command === 'prepare_document_save_as') return { exists: false, token: 'prepared' }
      if (command === 'save_document_as') {
        disk.set(args.path, args.content)
        return { path: args.path }
      }
      if (command === 'open_owned_document') return {
        owner: { id: 'reopened', label: 'main' },
        document: { id: 'reopened', path: args.path, content: disk.get(args.path) },
      }
      if (command === 'save_workspace' || command === 'release_document_claim') return undefined
      throw new Error('Unexpected desktop command ' + command)
    })
    try {
      const { ref, editor } = await mount(source)
      act(() => editor.commands.insertContentAt(1, 'Edited '))
      const captured = 'Edited ' + source
      let write: Promise<boolean>
      act(() => { write = useAppStore.getState().saveDocument() })
      await waitFor(() => expect(finishWrite).toBeTypeOf('function'))

      await markdown(ref)
      act(() => ref.current!.getEditorView()!.dispatch({ changes: { from: 0, insert: 'Source ' } }))
      const newer = 'Source ' + captured
      expect(ref.current!.getMarkdown()).toBe(newer)
      act(() => useAppStore.getState().setCurrentDocument({
        id: 'separate', path: '/separate.md', title: 'Separate', content: 'Other\n', isDirty: false, lastModified: new Date(),
      }))
      await act(async () => { finishWrite!(); expect(await write!).toBe(true) })
      expect(disk.get(path)).toBe(captured)
      expect(ref.current!.getMarkdown()).toBe('Other\n')
      expect(useAppStore.getState().documents.find(doc => doc.id === 'doc-1')).toMatchObject({
        content: newer, savedContent: captured, isDirty: true,
      })

      act(() => useAppStore.getState().activateDocument('doc-1'))
      disk.set(path, 'External change.\r\n')
      await act(async () => { expect(await useAppStore.getState().saveDocument()).toBe(false) })
      expect(disk.get(path)).toBe('External change.\r\n')
      expect(ref.current!.getMarkdown()).toBe(newer)
      expect(useAppStore.getState().currentDocument?.diskIssue).toBe('changed')

      await act(async () => { expect(await saveWithDialog(useAppStore.getState().currentDocument!, true)).toBe(true) })
      expect(disk.get(copy)).toBe(newer)
      await act(async () => { expect(await useAppStore.getState().closeDocument('doc-1')).toBe(true) })
      await act(async () => useAppStore.getState().openDocument(copy))
      expect(ref.current!.getMarkdown()).toBe(newer)
      expect(useAppStore.getState().currentDocument).toMatchObject({ path: copy, isDirty: false })
    } finally {
      clearMocks()
      vi.unstubAllGlobals()
    }
  })

  it('keeps PlantUML source and Undo across WYSIWYG and Preview fallbacks', async () => {
    const { plantumlRenderer } = await import('../lib/plantumlRenderer')
    const spy = vi.spyOn(plantumlRenderer, 'render').mockRejectedValue(new Error('Unsupported syntax'))
    try {
      const source = 'Before\r\n\r\n~~~~plantuml\r\n@startuml\r\n!theme missing\r\n@enduml\r\n~~~~\r\n'
      const { ref, editor, container } = await mount(source)
      await waitFor(() => expect(container.querySelector('.tiptap [data-type="plantuml"] pre')?.textContent).toContain('!theme missing'))
      expect(ref.current!.getMarkdown()).toBe(source)
      act(() => editor.commands.insertContentAt(1, 'Edited '))
      act(() => ref.current!.undo())
      expect(ref.current!.getMarkdown()).toBe(source)
      await markdown(ref)
      await waitFor(() => expect(container.querySelector('.markwriter-preview [data-type="plantuml"] pre')?.textContent).toContain('!theme missing'))
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    } finally { spy.mockRestore() }
  })

  it('enforces the same document block budget in WYSIWYG and Preview after mode changes', async () => {
    const { plantumlRenderer } = await import('../lib/plantumlRenderer')
    const spy = vi.spyOn(plantumlRenderer, 'render').mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>rendered</text></svg>')
    try {
      const oversized = '```plantuml\n' + '漢'.repeat(6000) + '\n```'
      const controls = Array.from({ length: 5 }, (_, i) => `\`\`\`plantuml\n@startuml\nAlice -> Bob : ${i}\n@enduml\n\`\`\``)
      const source = [oversized, ...controls].join('\n\n')
      const { ref, container } = await mount(source)
      await waitFor(() => expect(container.querySelectorAll('.tiptap [data-type="plantuml"] svg')).toHaveLength(4))
      expect(container.querySelector('.tiptap [data-type="plantuml"] [role=status]')?.textContent).toContain('PlantUML input limit exceeded')
      expect(container.querySelectorAll('.tiptap [data-type="plantuml"]')[5].querySelector('pre')?.textContent).toContain('Alice -> Bob : 4')
      await markdown(ref)
      await waitFor(() => expect(container.querySelectorAll('.markwriter-preview [data-type="plantuml"] svg')).toHaveLength(4))
      expect(container.querySelector('.markwriter-preview [data-type="plantuml"] [role=status]')?.textContent).toContain('PlantUML input limit exceeded')
      expect(container.querySelectorAll('.markwriter-preview [data-type="plantuml"]')[5].querySelector('pre')?.textContent).toContain('Alice -> Bob : 4')
      await wysiwyg(ref)
      await waitFor(() => expect(container.querySelectorAll('.tiptap [data-type="plantuml"] svg')).toHaveLength(4))
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    } finally { spy.mockRestore() }
  })

  it('keeps live math source edits across mode/tab navigation and supports Undo', async () => {
    const {mathRenderer}=await import('../lib/mathRenderer')
    const spy=vi.spyOn(mathRenderer,'render').mockImplementation(async()=>({html:'<span class="katex">ready</span>',release:()=>{}}))
    try {
      const source='Before\r\n\r\n~~~~math\r\nE=mc^2\r\n~~~~\r\n'
      const {ref,editor,container}=await mount(source)
      await waitFor(()=>expect(container.querySelector('.math-node .katex')).not.toBeNull())
      const model=editor.getJSON()
      fireEvent.click(screen.getByRole('button',{name:'Edit math source'}))
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
      fireEvent.click(screen.getByRole('button',{name:'Done',exact:true}))
      expect(editor.getJSON()).toEqual(model)
      fireEvent.click(screen.getByRole('button',{name:'Edit math source'}))
      fireEvent.change(screen.getByRole('textbox',{name:'Math source'}),{target:{value:'\\frac{1}{2}'}})
      expect(ref.current!.getMarkdown()).toContain('\\frac{1}{2}')
      expect(useAppStore.getState().currentDocument?.isDirty).toBe(true)
      await markdown(ref)
      expect(ref.current!.getMarkdown()).toContain('\\frac{1}{2}')
      await wysiwyg(ref)
      expect(editor.state.doc.content.toString()).toContain('math')
      act(()=>useAppStore.getState().setCurrentDocument({id:'other',title:'Other',content:'Other',isDirty:false,lastModified:new Date()}))
      act(()=>useAppStore.getState().activateDocument('doc-1'))
      await wysiwyg(ref)
      expect(ref.current!.getMarkdown()).toContain('\\frac{1}{2}')
      act(()=>ref.current!.undo())
      expect(editor.getJSON()).toEqual(model)
      expect(ref.current!.getMarkdown()).toContain('~~~~math\r\nE=mc^2\r\n~~~~')
    } finally {spy.mockRestore()}
  })

  it('retains nested DBML bytes through a rendered edit and restores the canonical document on Undo', async () => {
    const source = 'Before\r\n\r\n> ~~~~dbml\r\n> Table t { id int }\r\n> ~~~~\r\n\r\nAfter\r\n'
    const { ref, editor } = await mount(source)
    act(() => editor.commands.insertContentAt(1, 'Edited '))
    const edited = ref.current!.getMarkdown()
    expect(edited).toContain('Edited Before')
    expect(edited).toContain('> ~~~~dbml\r\n> Table t { id int }\r\n> ~~~~')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(edited)
  })

  it('preserves actual inline code whitespace through rendered edits, source sync and Undo', async () => {
    const source = 'Prose  normalizes. ` a  b ` and `a\tb` and `   `\n\n`  tail  `'
    const { ref, editor } = await mount(source)
    const codes = () => { const result: string[] = []; editor.state.doc.descendants(node => { if (node.isText && node.marks.some(mark => mark.type.name === 'code')) result.push(node.text!)}); return result }
    expect(codes()).toEqual(['a  b','a\tb','   ',' tail '])
    const original = editor.getJSON()
    act(() => editor.commands.insertContentAt(1, 'Edited '))
    const saved = ref.current!.getMarkdown()
    expect(toWysiwygHtml(saved)).toContain('a  b')
    await markdown(ref)
    await wysiwyg(ref)
    expect(codes()).toEqual(['a  b','a\tb','   ',' tail '])
    act(() => ref.current!.undo())
    expect(editor.getJSON()).toEqual(original)
    expect(ref.current!.getMarkdown()).not.toContain('Edited ')
  })

  it('keeps source synchronization out of rendered Undo history', async () => {
    let historyTime = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => historyTime)
    const source = '# History\n\nBefore paragraph.\n\n```js\nconst value = 42;\n```\n'
    const { ref, editor } = await mount(source)
    try {
      await markdown(ref)
      act(() => {
        const cm = ref.current!.getEditorView()!
        cm.dispatch({ selection: { anchor: cm.state.doc.length } })
        ref.current!.insertText('Source history probe.')
      })
      await wysiwyg(ref)
      await waitFor(() => expect(editor.getText()).toContain('Source history probe.'))
      historyTime += 1000 // Separate first sync; second sync and user input share one history window.
      await markdown(ref)
      act(() => ref.current!.undo())
      expect(ref.current!.getMarkdown()).toBe(source)
      await wysiwyg(ref)
      await waitFor(() => expect(editor.getText()).not.toContain('Source history probe.'))
      const before = editor.getJSON()
      let position = 0
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph' && node.textContent === 'Before paragraph.') position = pos + 1
      })
      act(() => editor.view.dispatch(editor.state.tr.insertText('Edited ', position)))
      expect(editor.getText()).toContain('Edited Before paragraph.')
      act(() => {
        useAppStore.getState().updateConfig({ syntaxHighlighting: false })
        useAppStore.getState().updateConfig({ syntaxHighlighting: true })
      })
      act(() => ref.current!.undo())
      expect(editor.getJSON()).toEqual(before)
      expect(ref.current!.getMarkdown()).not.toContain('Source history probe.')
    } finally { clock.mockRestore() }
  })

  it('updates Auto editor themes when the OS appearance changes without document writes', async () => {
    const prior = useAppStore.getState().config
    const listeners = new Set<() => void>()
    const media = { matches: false, addEventListener: (_event: string, fn: () => void) => listeners.add(fn), removeEventListener: (_event: string, fn: () => void) => listeners.delete(fn) }
    const originalMatchMedia = window.matchMedia
    window.matchMedia = query => query === '(prefers-color-scheme: dark)' ? media as unknown as MediaQueryList : originalMatchMedia(query)
    useAppStore.getState().updateConfig({ theme: 'system' })
    const { ref, unmount } = await mount('```js\nconst value = 42;\n```')
    try {
      await markdown(ref)
      const cm = ref.current!.getEditorView()!
      expect(cm.state.facet(CMView.darkTheme)).toBe(false)
      act(() => { media.matches = true; listeners.forEach(fn => fn()) })
      await waitFor(() => expect(cm.state.facet(CMView.darkTheme)).toBe(true))
      act(() => useAppStore.getState().updateConfig({ theme: 'light' }))
      expect(cm.state.facet(CMView.darkTheme)).toBe(false)
      expect(ref.current!.getMarkdown()).toBe('```js\nconst value = 42;\n```')
      expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    } finally { unmount(); window.matchMedia = originalMatchMedia; useAppStore.setState({ config: prior }) }
  })

  it('projects fenced syntax tokens across quote/list chunks without coloring prefixes', async () => {
    useAppStore.getState().updateConfig({ syntaxHighlighting: true })
    const source = '> - ```js\n>   const first = 1;\n>   const second = 2;\n>   ```'
    const { ref, container } = await mount(source)
    await markdown(ref)
    await waitFor(() => expect(Array.from(container.querySelectorAll('.cm-content .hljs-keyword'), span => span.textContent)).toEqual(['const','const']))
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('toggles both real code engines and Preview without source, history, selection or fold mutations', async () => {
    useAppStore.getState().updateConfig({ syntaxHighlighting: true, collapseSource: true })
    const source = '```js\r\nconst value = "😀<tag>";\r\n```\r\n\r\n```mermaid\r\nflowchart TD\r\n A --> B\r\n```\r\n'
    const { ref, editor, container } = await mount(source)
    expect(container.querySelector('.tiptap .hljs-keyword')).not.toBeNull()
    const json = editor.getJSON()
    act(() => useAppStore.getState().updateConfig({ syntaxHighlighting: false }))
    await waitFor(() => expect(container.querySelector('.tiptap [class*=hljs-]')).toBeNull())
    expect(editor.getJSON()).toEqual(json)
    await markdown(ref)
    const cm = ref.current!.getEditorView()!
    act(() => cm.dispatch({ selection: { anchor: 12, head: 17 } }))
    const selection = cm.state.selection, folds = foldedRanges(cm.state).size
    act(() => useAppStore.getState().updateConfig({ syntaxHighlighting: true }))
    await waitFor(() => expect(container.querySelector('.cm-content .hljs-keyword')).not.toBeNull())
    await waitFor(() => expect(container.querySelector('.markwriter-preview .hljs-keyword')).not.toBeNull())
    expect(cm.state.selection.eq(selection)).toBe(true)
    expect(foldedRanges(cm.state).size).toBe(folds)
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    act(() => { ref.current!.insertText('edited'); ref.current!.undo() })
    expect(ref.current!.getMarkdown()).toBe(source)
    await wysiwyg(ref)
    expect(editor.getJSON()).toEqual(json)
    act(() => { editor.commands.insertContentAt(editor.state.doc.content.size, '<p>Edited</p>'); editor.commands.undo() })
    // Real rendered edits use the existing serializer; Undo must restore the document model.
    // Exact original CRLF bytes above are required for all view-only operations.
    expect(editor.getJSON()).toEqual(json)
  })

  it.each([['LF', '\n'], ['CRLF', '\r\n']])('toggles unlabeled fences without changing %s source, selection or indented highlighting', async (_name, newline) => {
    const prior = useAppStore.getState().config
    useAppStore.getState().updateConfig({ syntaxHighlighting: true, detectUnlabeledCodeFences: true })
    const python = (name: string) => `def ${name}(value):\n    print("Grüezi 😀", value)\n    return None`
    const source = ['A hard break  \nnext line', python('indented').replace(/^/gm, '    '),
      `\`\`\`\n${python('unlabeled')}\n\`\`\``, `\`\`\`py\n${python('explicit')}\n\`\`\``,
      '```SeD\ns/example/replacement/g\n```', '```rpmspec\nName: sample\n%description\n%{name}\n```'].join('\n\n').replaceAll('\n', newline)
    const { ref, editor, container, unmount } = await mount(source)
    const paintedIn = (surface: string, text: string) => [...container.querySelectorAll(surface)]
      .find(block => block.textContent?.includes(`def ${text}`))?.querySelector('.hljs-keyword')?.textContent === 'def'
    const rendered = '.tiptap pre'
    const code = '.cm-line'
    const preview = '.markwriter-preview pre'
    const id = useAppStore.getState().currentDocument!.id
    const revision = useAppStore.getState().currentDocument!.revision
    try {
      const renderedDoc = editor.state.doc
      expect(paintedIn(rendered, 'unlabeled')).toBe(true)
      expect(editor.getHTML()).not.toContain('language-python')
      await markdown(ref)
      await waitFor(() => expect(paintedIn(code, 'unlabeled') && paintedIn(preview, 'unlabeled')).toBe(true))
      const cm = ref.current!.getEditorView()!
      act(() => cm.dispatch({ selection: { anchor: 2, head: 7 } }))
      const selection = cm.state.selection

      act(() => useAppStore.getState().updateConfig({ detectUnlabeledCodeFences: false }))
      await waitFor(() => {
        for (const surface of [code, rendered, preview]) {
          expect(paintedIn(surface, 'unlabeled')).toBe(false)
          expect(paintedIn(surface, 'explicit')).toBe(true)
          expect(paintedIn(surface, 'indented')).toBe(true)
          expect(container.querySelector(surface + ' .hljs-regexp')?.textContent).toBe('example')
          expect(container.querySelector(surface + ' .hljs-attr')?.textContent).toBe('Name')
        }
      })
      expect(cm.state.selection.eq(selection)).toBe(true)
      expect(editor.state.doc).toBe(renderedDoc)
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(useAppStore.getState().currentDocument).toMatchObject({ id, isDirty: false, content: source })
      expect(useAppStore.getState().currentDocument?.revision).toBe(revision)

      act(() => useAppStore.getState().updateConfig({ syntaxHighlighting: false, detectUnlabeledCodeFences: true }))
      await waitFor(() => expect(container.querySelector('.cm-content .hljs-keyword, .tiptap .hljs-keyword, .markwriter-preview .hljs-keyword')).toBeNull())
      await wysiwyg(ref)
      expect(editor.state.doc).toBe(renderedDoc)
      expect(ref.current!.getMarkdown()).toBe(source)
    } finally {
      unmount()
      useAppStore.setState({ config: prior })
    }
  })

  it('follows canonical fence origin after multiline rendered editing, Undo and Redo', async () => {
    const prior = useAppStore.getState().config
    useAppStore.getState().updateConfig({ syntaxHighlighting: true, detectUnlabeledCodeFences: false })
    const source = '    def hello(world):\n        print("hello", world)\n        return None'
    const { ref, editor, container, unmount } = await mount(source)
    try {
      expect(container.querySelector('.tiptap .hljs-keyword')).not.toBeNull()
      const position = editor.state.doc.firstChild!.textContent.indexOf('return None') + 1
      act(() => editor.view.dispatch(editor.state.tr.insertText('print("more", world)\n    ', position)))
      const fenced = '```\ndef hello(world):\n    print("hello", world)\n    print("more", world)\n    return None\n```'
      expect(ref.current!.getMarkdown()).toBe(fenced)
      expect(container.querySelector('.tiptap .hljs-keyword')).toBeNull()

      await markdown(ref)
      expect(container.querySelector('.cm-content .hljs-keyword, .markwriter-preview .hljs-keyword')).toBeNull()
      await wysiwyg(ref)
      act(() => ref.current!.undo())
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(container.querySelector('.tiptap .hljs-keyword')).not.toBeNull()
      act(() => ref.current!.redo())
      expect(ref.current!.getMarkdown()).toBe(fenced)
      expect(container.querySelector('.tiptap .hljs-keyword')).toBeNull()
    } finally {
      unmount()
      useAppStore.setState({ config: prior })
    }
  })

  it('completes DOT Preview for a clean opened document whose initial revision is implicit zero', async () => {
    const { dotRenderer } = await import('../lib/dotRenderer')
    const spy = vi.spyOn(dotRenderer, 'render').mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>ready</text></svg>')
    try {
      const source = '```dot\ndigraph {a -> b}\n```\n'
      const { ref, container } = await mount(source)
      await markdown(ref)
      await waitFor(() => expect(container.querySelector('.markwriter-preview [data-type="dot"] svg')).not.toBeNull())
      expect(screen.getByText('(1 diagram)')).toBeVisible()
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    } finally { spy.mockRestore() }
  })

  it('selects the DOT source block when its SVG is clicked after selecting Preview text', async () => {
    const { dotRenderer }=await import('../lib/dotRenderer')
    const spy=vi.spyOn(dotRenderer,'render').mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>ready</text></svg>')
    try {
      const source='Select this paragraph.\n\n```dot\ndigraph {a -> b}\n```\n'
      const {ref,container}=await mount(source)
      await markdown(ref)
      await waitFor(()=>expect(container.querySelector('.markwriter-preview [data-type=dot] svg')).not.toBeNull())
      const paragraph=container.querySelector('.markwriter-preview [data-mw-text]')!.firstChild!
      const range=document.createRange();range.setStart(paragraph,0);range.setEnd(paragraph,6)
      window.getSelection()!.removeAllRanges();window.getSelection()!.addRange(range)
      const svg=container.querySelector('.markwriter-preview [data-type=dot] svg')!
      fireEvent.pointerDown(svg);fireEvent.pointerUp(svg)
      expect(ref.current!.getEditorView()!.state.selection.main.from).toBe(source.indexOf('```dot'))
      expect(ref.current!.getMarkdown()).toBe(source)
      expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    } finally { window.getSelection()?.removeAllRanges();spy.mockRestore() }
  })

  it('retains an unmatched fence during view changes but safely closes it before a new rendered paragraph', async () => {
    const source='Before\n\nMore wrapped\ntext.\n\n~~~~graphviz\ndigraph {a -> b}\n'
    const {ref,editor}=await mount(source)
    await markdown(ref);await wysiwyg(ref)
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    act(()=>editor.commands.insertContentAt(editor.state.doc.content.size,'<p>After diagram.</p>'))
    expect(ref.current!.getMarkdown()).toBe(source + '~~~~\n\nAfter diagram.\n')
    const doc=new DOMParser().parseFromString(toWysiwygHtml(ref.current!.getMarkdown()),'text/html')
    expect(doc.querySelector('[data-type=dot]')?.getAttribute('data-chart')).toBe('digraph {a -> b}\n')
    expect(Array.from(doc.querySelectorAll('p')).map(p=>p.textContent)).toContain('After diagram.')
  })

  it('opens oversized unmatched DOT with many backtick runs as a recoverable error without rewriting source', async () => {
    const source='```dot\n'+'`a'.repeat(150000)
    const {ref,container}=await mount(source)
    await markdown(ref)
    await waitFor(()=>expect(container.querySelector('.markwriter-preview [data-type=dot]')?.textContent).toContain('64 KiB'))
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
  })

  it('formats selected source list lines without deleting text or inserting a marker below the line', async () => {
    const { ref } = await mount('first\nsecond\nuntouched')
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    act(() => view.dispatch({ selection: { anchor: 12, head: 0 } }))
    act(() => ref.current!.toggleBulletList())
    expect(ref.current!.getMarkdown()).toBe('- first\n- second\nuntouched')
    expect(view.state.selection.main.empty).toBe(true)
    expect(view.state.selection.main.head).toBe(16)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('first\nsecond\nuntouched')
    act(() => view.dispatch({ selection: { anchor: 0, head: 12 } }))
    act(() => ref.current!.toggleOrderedList())
    expect(ref.current!.getMarkdown()).toBe('1. first\n2. second\nuntouched')
  })

  it('sets Body inside safe fenced or indented source code with one undo', async () => {
    const source = '````lang\nwith ``` inside\n````\n\ntail'
    const { ref } = await mount(source)
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    act(() => view.dispatch({ selection: { anchor: 15 } }))
    act(() => ref.current!.setHeadingLevel(0))
    expect(ref.current!.getMarkdown()).toBe('with ``` inside\n\ntail')
    expect(view.state.selection.main.head).toBe(15)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '    first\n    second\n\ntail' }, selection: { anchor: 7 } }))
    act(() => ref.current!.setHeadingLevel(0))
    expect(ref.current!.getMarkdown()).toBe('first\nsecond\n\ntail')
  })

  it('searches folded canonical source without changing selection, replaces all once, and keeps queries tab-local', async () => {
    const { ref } = await mount('same same\n\n```mermaid\nflowchart TD\n A[same]\n```')
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    const source = ref.current!.getMarkdown()
    const initial = view.state.selection.main.anchor
    act(() => ref.current!.openFind(true))
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'same' } })
    expect(screen.getByText('3 matches · wraps')).toBeVisible()
    expect(view.state.selection.main.anchor).toBe(initial)
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(foldedRanges(view.state).size).toBe(0)
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'other' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replace All', exact: true }))
    expect(ref.current!.getMarkdown()).toBe(source.replaceAll('same', 'other'))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    act(() => useAppStore.getState().setCurrentDocument({ id: 'B', title: 'B', content: 'other', isDirty: false, lastModified: new Date() }))
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
    act(() => useAppStore.getState().activateDocument('doc-1'))
    expect(screen.getByLabelText('Find')).toHaveValue('same')
    fireEvent.keyDown(view.contentDOM, { key: 'Escape' })
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
  })

  it('replaces rendered marked and table text without searching diagram internals', async () => {
    const { ref, editor } = await mount('sa**me**\n\n| same | H |\n|---|---|\n| same | other |\n\n```mermaid\nflowchart TD\n A[same]\n```')
    act(() => ref.current!.openFind(true))
    fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'same' } })
    expect(screen.getByText('3 matches · wraps')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Replace All', exact: true }))
    expect(editor.getText()).toContain('new')
    expect(editor.getHTML()).toContain('<table')
    expect(ref.current!.getMarkdown()).toContain('A[same]')
    act(() => ref.current!.undo())
    expect(editor.getHTML()).toContain('<strong>me</strong>')
  })

  it('uses regex captures in both real editors with atomic undo and ignores stale workers', async () => {
    const { executeRegex } = await import('../lib/regexSearch')
    const jobs: { request: Parameters<typeof executeRegex>[0]; send: () => void; terminated: boolean }[] = []
    class WorkerStub {
      onmessage: ((event: { data: ReturnType<typeof executeRegex> }) => void) | null = null
      onerror = null
      postMessage(request: Parameters<typeof executeRegex>[0]) {
        const job = { request, terminated: false, send: () => this.onmessage?.({ data: executeRegex(request) }) }
        jobs.push(job)
      }
      terminate() { const job = jobs.find(j => j.send && !j.terminated); if (job) job.terminated = true }
    }
    vi.stubGlobal('Worker', WorkerStub)
    try {
      const source = 'ab ab'
      const { ref, editor } = await mount(source)
      await markdown(ref)
      act(() => ref.current!.openFind(true))
      fireEvent.click(screen.getByLabelText('Regex'))
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: '(a)(b)' } })
      const old = jobs[jobs.length - 1]
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: '(b)' } })
      act(() => old.send())
      expect(screen.getByText('Searching…')).toBeVisible()
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: '(a)(b)' } })
      act(() => jobs[jobs.length - 1].send())
      expect(screen.getByText('2 matches · wraps')).toBeVisible()
      expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
      fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: '$2$1' } })
      fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
      expect(ref.current!.getMarkdown()).toBe('ba ba')
      act(() => ref.current!.undo())
      expect(ref.current!.getMarkdown()).toBe(source)
      await wysiwyg(ref)
      act(() => jobs[jobs.length - 1].send())
      fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
      expect(editor.getText()).toBe('ba ba')
      act(() => ref.current!.undo())
      expect(editor.getText()).toBe(source)
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: '(ab)' } })
      const staleRevision = jobs[jobs.length - 1]
      act(() => editor.commands.insertContentAt(1, 'x'))
      act(() => staleRevision.send())
      expect(screen.getByText('Searching…')).toBeVisible()
      const staleTab = jobs[jobs.length - 1]
      act(() => useAppStore.getState().setCurrentDocument({ id: 'B', title: 'B', content: 'untouched', isDirty: false, lastModified: new Date() }))
      act(() => staleTab.send())
      expect(useAppStore.getState().currentDocument?.content).toBe('untouched')
    } finally { vi.unstubAllGlobals() }
  })

  it('preserves exact source during a rendered regex Replace All and restores the model with one Undo', async () => {
    const search = await import('../lib/regexSearch')
    const spy = vi.spyOn(search, 'startRegex').mockImplementation((request, complete) => { complete(search.executeRegex(request)); return () => {} })
    try {
      const source = '# Regex acceptance\n\n😀 same same\n'
      const { ref, editor } = await mount(source)
      const model = editor.getJSON()
      act(() => ref.current!.openFind(true))
      fireEvent.click(screen.getByLabelText('Regex'))
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: '(?<outer>s(?<inner>a))me' } })
      await waitFor(() => expect(screen.getByText('2 matches · wraps')).toBeVisible())
      fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: '$<inner>-$1' } })
      fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
      expect(editor.getText()).toContain('😀 a-sa a-sa')
      expect(ref.current!.getMarkdown()).toBe(source.replaceAll('same', 'a-sa'))
      act(() => ref.current!.undo())
      expect(editor.getJSON()).toEqual(model)
      expect(ref.current!.getMarkdown()).toBe(source)
    } finally { spy.mockRestore() }
  })

  it('rejects oversized replacement output without modifying either editor', async () => {
    const search = await import('../lib/regexSearch')
    const spy = vi.spyOn(search, 'startRegex').mockImplementation((request, complete) => { complete(search.executeRegex(request)); return () => {} })
    try {
      const source = 'x '.repeat(300)
      const { ref, editor } = await mount(source)
      const originalModel = editor.getJSON()
      for (const isMarkdown of [true, false]) {
        if (isMarkdown) await markdown(ref); else await wysiwyg(ref)
        act(() => ref.current!.openFind(true))
        if (!(screen.getByLabelText('Regex') as HTMLInputElement).checked) fireEvent.click(screen.getByLabelText('Regex'))
        fireEvent.change(screen.getByLabelText('Find'), { target: { value: '(x)' } })
        await waitFor(() => expect(screen.getByText('300 matches · wraps')).toBeVisible())
        fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'z'.repeat(64_000) } })
        fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
        expect(screen.getByRole('alert')).toHaveTextContent(/output exceeds/)
        expect(ref.current!.getMarkdown()).toBe(source)
        expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
        if (!isMarkdown) expect(editor.getJSON()).toEqual(originalModel)
        fireEvent.click(screen.getByRole('button', { name: 'Close Find' }))
      }
    } finally { spy.mockRestore() }
  })

  it('starts fresh source at zero and toggles multiline code with safe fences and one undo', async () => {
    const { ref } = await mount('first\nwith ``` inside\nlast\nnext')
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    expect(view.state.selection.main.head).toBe(0)
    act(() => view.dispatch({ selection: { anchor: 25, head: 0 } }))
    const original = ref.current!.getMarkdown()
    act(() => ref.current!.toggleCodeBlock())
    expect(ref.current!.getMarkdown()).toBe('````\nfirst\nwith ``` inside\nlast\n````\nnext')
    expect(view.state.selection.main.empty).toBe(true)
    act(() => ref.current!.toggleCodeBlock())
    expect(ref.current!.getMarkdown()).toBe(original)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toContain('````')
  })

  it('joins selected rendered paragraphs as one code block and collapses inline formatting at its content end', async () => {
    const { ref, editor } = await mount('one\n\ntwo\n\nend')
    act(() => editor.commands.setTextSelection({ from: 1, to: 9 }))
    act(() => ref.current!.toggleCodeBlock())
    expect(editor.getJSON().content!.filter(n => n.type === 'codeBlock')).toHaveLength(1)
    expect(editor.getJSON().content![0].content![0].text).toBe('one\ntwo')
    act(() => ref.current!.undo())
    act(() => editor.commands.setTextSelection({ from: 4, to: 1 }))
    act(() => ref.current!.toggleBold())
    expect(editor.state.selection.empty).toBe(true)
    expect(editor.state.selection.head).toBe(4)
    expect(editor.getHTML()).toContain('<strong>one</strong>')
  })

  it('keeps literal extension delimiters and Markdown prefixes literal after paste, serialize and reopen', async () => {
    const { ref } = await mount('')
    const literal = '# heading\n> quote\n- list\n1. item\n```\n**bold** ++under++ ~~strike~~ [link](url)'
    act(() => ref.current!.insertText(literal))
    const saved = ref.current!.getMarkdown()
    expect(toWysiwygHtml(saved)).not.toMatch(/<h1|<blockquote|<ul|<ol|<strong|<ins|<s>|<a /)
    const doc = new DOMParser().parseFromString(toWysiwygHtml(saved), 'text/html')
    expect(doc.body.textContent).toContain('++under++')
    expect(doc.body.textContent).toContain('~~strike~~')
    expect(doc.body.textContent).toContain('# heading')
  })

  it('reports source formatting from its own selection rather than the retained rendered caret', async () => {
    const { ref } = await mount('# Heading\n\nplain **bold** and ++under++\n\n| H |\n|---|\n| cell |')
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    act(() => view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('bold') + 2 } }))
    expect(ref.current!.getFormattingState!()).toMatchObject({ blockLabel: 'Body', bold: true, underline: false })
    act(() => view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('under') + 2 } }))
    expect(ref.current!.getFormattingState!()).toMatchObject({ blockLabel: 'Body', bold: false, underline: true })
    act(() => view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('cell') + 2 } }))
    expect(ref.current!.getFormattingState!().blockLabel).toBe('Table')
  })

  it('shows the welcome state without a document', () => {
    render(<EditorView />)
    expect(screen.getByText('Welcome to MarkWriter')).toBeVisible()
  })

  it('retains both histories and mode when switching A → B → A', async () => {
    const { ref, editor } = await mount('# First')
    act(() => editor.commands.insertContentAt(1, 'WYS '))
    await markdown(ref)
    act(() => ref.current!.insertText('Source '))
    const a = ref.current!.getMarkdown()
    act(() => useAppStore.getState().setCurrentDocument({ id: 'B', title: 'B', content: '# Second', isDirty: false, lastModified: new Date() }))
    act(() => ref.current!.insertText('B edit '))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('# Second')
    act(() => useAppStore.getState().activateDocument('doc-1'))
    expect(ref.current!.getMarkdown()).toBe(a)
    expect(document.querySelector('[data-active="true"] .cm-content')).toBeVisible()
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).not.toContain('Source ')
    await wysiwyg(ref)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).not.toContain('WYS ')
  })

  it('loads Mermaid source literally, including HTML-like labels', async () => {
    const { editor } = await mount()
    const charts: string[] = []
    editor.state.doc.descendants(node => { if (node.type.name === 'mermaid') charts.push(node.attrs.chart.trim()) })
    expect(charts).toEqual([chart])
  })

  it('preserves original Markdown and clean state through five unedited switches', async () => {
    const { ref } = await mount()
    for (let i = 0; i < 5; i++) {
      await markdown(ref)
      expect(useAppStore.getState().currentDocument?.content).toBe(fixture)
      expect(ref.current?.getMarkdown()).toBe(fixture)
      await wysiwyg(ref)
    }
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('preserves diagrams, formatted table cells and task state after a WYSIWYG edit', async () => {
    const { ref, editor } = await mount()
    act(() => { editor.commands.insertContentAt(1, 'Edited ') })
    const content = useAppStore.getState().currentDocument!.content
    expect(content).toContain(chart)
    expect(content).toContain('**Bold**')
    expect(content).toContain('a \\| b')
    expect(content).toContain('- [x] Done')
    expect(content).toContain('- [ ] Pending')
    for (let i = 0; i < 3; i++) { await markdown(ref); await wysiwyg(ref) }
    expect(useAppStore.getState().currentDocument?.content).toBe(content)
  })

  it('reads current WYSIWYG content through the public editor ref before Markdown is mounted', async () => {
    const { ref } = await mount()
    expect(ref.current?.getMarkdown()).toBe(fixture)
  })
  it('applies the editor API in WYSIWYG mode, including undo and redo', async () => {
    const { ref, editor } = await mount('# Original')
    act(() => ref.current!.insertText('New '))
    expect(editor.getText()).toContain('New ')
    act(() => ref.current!.undo())
    expect(editor.getText()).not.toContain('New ')
    act(() => ref.current!.redo())
    expect(editor.getText()).toContain('New ')
    act(() => ref.current!.setMarkdown('# Replacement'))
    expect(editor.getText().trim()).toBe('Replacement')
    expect(ref.current!.getMarkdown()).toBe('# Replacement')
  })

  it('shows current content after replacing a document and switching modes', async () => {
    const { ref } = await mount()
    await markdown(ref)
    act(() => useAppStore.getState().setCurrentDocument({
      ...useAppStore.getState().currentDocument!, id: 'doc-2', content: '# Second document',
    }))
    await wysiwyg(ref)
    expect(document.querySelector('[data-active="true"] .tiptap')).toHaveTextContent('Second document')
    await markdown(ref)
    expect(ref.current!.getEditorView()!.state.doc.toString()).toBe('# Second document')
  })

  it('retains fold choices across a WYSIWYG edit and re-synchronization', async () => {
    const { ref, editor } = await mount(fixture)
    await markdown(ref)
    expect(foldedRanges(ref.current!.getEditorView()!.state).size).toBe(1)
    await wysiwyg(ref)
    act(() => editor.commands.insertContentAt(1, 'Edited '))
    await markdown(ref)
    expect(foldedRanges(ref.current!.getEditorView()!.state).size).toBe(1)
  })

  it('copies complete folded source and expands a search match without dirtying text', async () => {
    const { ref } = await mount(fixture)
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    expect(foldedRanges(view.state).size).toBe(1)
    act(() => ref.current!.selectAll())
    expect(ref.current!.getSelection()).toBe(fixture)
    act(() => { openSearchPanel(view) })
    act(() => view.dispatch({ selection: { anchor: 0 }, effects: setSearchQuery.of(new SearchQuery({ search: 'finish' })) }))
    act(() => { findNext(view) })
    expect(foldedRanges(view.state).size).toBe(0)
    expect(useAppStore.getState().currentDocument).toMatchObject({ content: fixture, isDirty: false })
  })

  it('keeps exact source clean for table view attributes that do not change Markdown', async () => {
    const { closeHistory } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount(fixture)
    let position = 0
    editor.state.doc.descendants((node, pos) => { if (!position && node.type.name === 'tableCell') position = pos + 2 })
    act(() => editor.commands.setTextSelection(position))
    act(() => editor.commands.updateAttributes('tableCell', { colwidth: [120] }))
    expect(useAppStore.getState().currentDocument?.content).toBe(fixture)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('x', 1))))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(fixture)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('inserts ERD outside the current table so its source survives serialization', async () => {
    const { ref, editor } = await mount(fixture)
    const { mermaidErdTemplate } = await import('../lib/templates')
    let position = 0
    editor.state.doc.descendants((node, pos) => { if (!position && node.type.name === 'tableCell') position = pos + 2 })
    act(() => editor.commands.setTextSelection(position))
    act(() => ref.current!.insertMarkdown(mermaidErdTemplate))
    const html = toWysiwygHtml(ref.current!.getMarkdown())
    expect(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[data-type=mermaid]')).toHaveLength(2)
    expect(ref.current!.getMarkdown()).toContain('int customer_id FK')
  })

  it('inserts a valid DOT block within source prose without absorbing surrounding text and undoes once', async () => {
    const {dotTemplate}=await import('../lib/templates')
    const {ref}=await mount('Before after')
    await markdown(ref)
    act(()=>ref.current!.getEditorView()!.dispatch({selection:{anchor:7}}))
    act(()=>ref.current!.insertMarkdown(dotTemplate))
    const html=new DOMParser().parseFromString(toWysiwygHtml(ref.current!.getMarkdown()),'text/html')
    expect(html.querySelectorAll('[data-type=dot]')).toHaveLength(1)
    expect(html.querySelector('[data-type=dot]')!.getAttribute('data-chart')).not.toContain('after')
    expect(html.body.textContent).toContain('Before')
    expect(html.body.textContent).toContain('after')
    act(()=>ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Before after')
  })

  it('retains embedded image payloads after a WYSIWYG edit and mode cycles', async () => {
    const data = 'data:image/png;base64,' + 'ABCD'.repeat(100)
    const { ref, editor } = await mount(`Before\n\n![Embedded](${data})\n\nAfter`)
    expect(editor.getHTML()).toContain(data)
    act(() => editor.commands.insertContentAt(1, 'Edited '))
    await markdown(ref); await wysiwyg(ref)
    expect(ref.current!.getMarkdown()).toContain(data)
    const { createHtmlExport } = await import('../lib/htmlExport')
    expect(await createHtmlExport(ref.current!.getMarkdown())).toContain(data)
  })

  it('retains an image when editing surrounding WYSIWYG text', async () => {
    const { editor } = await mount('Before\n\n![Diagram](diagram.png "Caption")\n\nAfter')
    act(() => { editor.commands.insertContentAt(1, 'Edited ') })
    expect(useAppStore.getState().currentDocument!.content).toContain('![Diagram](diagram.png "Caption")')
  })

  it('does not undo into a previously opened document', async () => {
    const { ref, editor } = await mount('# First')
    act(() => { editor.commands.insertContentAt(1, 'Edited ') })
    await markdown(ref)
    act(() => { ref.current!.insertText('Markdown edit') })
    act(() => useAppStore.getState().setCurrentDocument({
      ...useAppStore.getState().currentDocument!, id: 'second', content: '# Second', isDirty: false,
    }))
    await wysiwyg(ref)
    act(() => { ref.current!.undo() })
    expect(useAppStore.getState().currentDocument!.content).toBe('# Second')
    await markdown(ref)
    act(() => { ref.current!.undo() })
    expect(useAppStore.getState().currentDocument!.content).toBe('# Second')
  })

  it('preserves table column alignment after a surrounding edit', async () => {
    const { editor } = await mount('Before\n\n| Left | Center | Right |\n| :--- | :---: | ---: |\n| a | b | c |')
    act(() => { editor.commands.insertContentAt(1, 'Edited ') })
    const content = useAppStore.getState().currentDocument!.content
    const doc = new DOMParser().parseFromString(toWysiwygHtml(content), 'text/html')
    expect(Array.from(doc.querySelectorAll('th'), cell => cell.style.textAlign)).toEqual(['left', 'center', 'right'])
  })

  it('preserves nested list structure and task formatting after a surrounding edit', async () => {
    const { editor } = await mount('Before\n\n- Parent\n  - Child **bold**\n  - Other\n\n- [x] Task **bold**\n  - [ ] Nested task')
    act(() => { editor.commands.insertContentAt(1, 'Edited ') })
    const doc = new DOMParser().parseFromString(toWysiwygHtml(useAppStore.getState().currentDocument!.content), 'text/html')
    expect(doc.querySelector('li ul li strong')?.textContent).toBe('bold')
    expect(doc.querySelector('li[data-checked="true"] strong')?.textContent).toBe('bold')
    expect(doc.querySelector('li[data-checked="true"] li[data-checked="false"]')).not.toBeNull()
  })

  it('preserves code language and literal fence content after a surrounding edit', async () => {
    const { editor } = await mount('Before\n\n````typescript\nconst literal = "```";\n````')
    act(() => { editor.commands.insertContentAt(1, 'Edited ') })
    const doc = new DOMParser().parseFromString(toWysiwygHtml(useAppStore.getState().currentDocument!.content), 'text/html')
    expect(doc.querySelector('code.language-typescript')?.textContent).toBe('const literal = "```";\n')
  })

  it('retains mixed document structure over an edited round-trip', async () => {
    const source = ['# Example', '', 'A **bold** paragraph and a [link](https://example.com).', '', '- First', '- Second', '', '| Name | Value |', '| --- | --- |', '| One | Two |', '', '```mermaid', 'graph TD', '  A --> B', '```', '', '> A quotation'].join('\n')
    const { editor } = await mount(source)
    act(() => { editor.commands.insertContentAt(1, 'Corpus edit ') })
    const expected = editor.getJSON()
    const serialized = useAppStore.getState().currentDocument!.content
    act(() => { editor.commands.setContent(toWysiwygHtml(serialized), { emitUpdate: false }) })
    expect(editor.getJSON()).toEqual(expected)
  })

  it('retains a newly inserted empty WYSIWYG table across a mode round-trip', async () => {
    const { ref, editor } = await mount('')
    act(() => ref.current!.insertTable!(3, 3))
    expect(editor.getJSON().content?.some(node => node.type === 'table')).toBe(true)
    await markdown(ref)
    expect(ref.current!.getMarkdown()).toContain('| --- | --- | --- |')
    await wysiwyg(ref)
    expect(document.querySelectorAll('.tiptap table tr')).toHaveLength(3)
    expect(document.querySelectorAll('.tiptap table th')).toHaveLength(3)
  })

  it('inserts a table through the same toolbar API in Markdown mode', async () => {
    const { ref } = await mount('')
    await markdown(ref)
    act(() => ref.current!.insertTable!(3, 3))
    const doc = new DOMParser().parseFromString(toWysiwygHtml(ref.current!.getMarkdown()), 'text/html')
    expect(doc.querySelectorAll('table tr')).toHaveLength(3)
    expect(doc.querySelectorAll('th')).toHaveLength(3)
  })

  it('deletes WYSIWYG selections through the Cut API without creating empty text nodes', async () => {
    const { ref, editor } = await mount('Selected text')
    act(() => ref.current!.selectAll())
    expect(() => act(() => ref.current!.insertText(''))).not.toThrow()
    expect(editor.getText().trim()).toBe('')
  })

  it('preserves literal multiline paste through a WYSIWYG round-trip', async () => {
    const { ref, editor } = await mount('')
    act(() => ref.current!.insertText('<b>literal</b>\nSecond line'))
    const serialized = ref.current!.getMarkdown()
    act(() => { editor.commands.setContent(toWysiwygHtml(serialized), { emitUpdate: false }) })
    expect(editor.getText().trim()).toBe('<b>literal</b>\nSecond line')
  })

  it('applies task and strike formatting in Markdown mode', async () => {
    const { ref } = await mount('Task text')
    await markdown(ref)
    act(() => ref.current!.toggleTask!())
    expect(ref.current!.getMarkdown()).toBe('- [ ] Task text')
    act(() => ref.current!.toggleTask!())
    expect(ref.current!.getMarkdown()).toBe('Task text')
    act(() => { ref.current!.selectAll(); ref.current!.toggleStrike!() })
    expect(ref.current!.getMarkdown()).toBe('~~Task text~~')
  })

  it('retains completed tasks when adding task formatting to mixed Markdown lines', async () => {
    const { ref } = await mount('- [x] Done\nPlain\n- Bullet')
    await markdown(ref)
    act(() => { ref.current!.selectAll(); ref.current!.toggleTask!() })
    expect(ref.current!.getMarkdown()).toBe('- [x] Done\n- [ ] Plain\n- [ ] Bullet')
  })

  it('cancels a pending WYSIWYG transition when Markdown is requested again', async () => {
    const { ref } = await mount()
    await markdown(ref)
    act(() => { ref.current!.setMode('wysiwyg'); ref.current!.setMode('markdown') })
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)) })
    expect(document.querySelector('.cm-content')).toBeVisible()
    expect(document.querySelector('.tiptap')).not.toBeVisible()
    expect(ref.current!.getMarkdown()).toBe(fixture)
  })

})

describe('technical text correction boundaries', () => {
  const source = 'Prose before.\n\n```js\nconst teh_block = "😀";\n```\n\nProse with `teh_inline` here.\n\n> teh_quote\n\nProse after.\n'
  const attributes = { autocorrect: 'off', spellcheck: 'false', autocapitalize: 'off', writingsuggestions: 'false' }
  const contexts = ['codeBlock', 'inlineCode', 'blockquote', 'storedCode'] as const
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))

  function position(editor: Editor, text: string) {
    let found = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes(text)) found = pos + node.text.indexOf(text)
    })
    expect(found).toBeGreaterThanOrEqual(0)
    return found
  }
  function selectContext(editor: Editor, context: typeof contexts[number], verify?: () => void) {
    const text = { codeBlock: 'teh_block', inlineCode: 'teh_inline', blockquote: 'teh_quote', storedCode: 'Prose after.' }[context]
    act(() => {
      editor.commands.setTextSelection(position(editor, text) + 2)
      if (context === 'storedCode') editor.commands.setMark('code')
      verify?.()
    })
  }
  function beforeInput(element: HTMLElement, inputType = 'insertReplacementText', data = 'the', isComposing = false, cancelable = true) {
    const event = new InputEvent('beforeinput', { bubbles: true, cancelable, inputType, data, isComposing })
    act(() => { element.dispatchEvent(event) })
    return event
  }

  it('synchronously scopes rendered host correction attributes to selection and stored inline-code marks without writes or Undo entries', async () => {
    const { editor, ref, container } = await mount(source)
    const host = container.querySelector<HTMLElement>('.tiptap')!
    for (const context of contexts) {
      selectContext(editor, context, () => {
        for (const [name, value] of Object.entries(attributes)) expect(host).toHaveAttribute(name, value)
      })
      act(() => {
        editor.commands.setTextSelection(position(editor, 'Prose after.') + 2)
        for (const [name, value] of Object.entries(attributes)) expect(host.getAttribute(name)).not.toBe(value)
      })
    }
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
    let undone = true
    act(() => { undone = editor.commands.undo() })
    expect(undone).toBe(false)
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('protects technical nodes explicitly and nested block code through ancestor and editing-host policies', async () => {
    const { container, editor, ref } = await mount(source)
    act(() => editor.commands.setTextSelection(position(editor, 'Prose before.') + 2))
    const nodes = container.querySelectorAll('.tiptap pre, .tiptap p code, .tiptap blockquote')
    expect(nodes).toHaveLength(3)
    for (const node of nodes) for (const [name, value] of Object.entries(attributes)) expect(node).toHaveAttribute(name, value)
    const host = container.querySelector<HTMLElement>('.tiptap')!, innerCode = host.querySelector('pre code')!
    // Spellcheck/writing suggestions inherit the nearest explicit ancestor policy.
    // Autocorrection/capitalization for an editable region use its editing host.
    // https://html.spec.whatwg.org/multipage/interaction.html#editing-2
    expect(innerCode.closest('[spellcheck]')).toHaveAttribute('spellcheck', 'false')
    expect(innerCode.closest('[writingsuggestions]')).toHaveAttribute('writingsuggestions', 'false')
    expect(innerCode.closest('[contenteditable]')).toBe(host)
    selectContext(editor, 'codeBlock', () => {
      expect(host).toHaveAttribute('autocorrect', 'off')
      expect(host).toHaveAttribute('autocapitalize', 'off')
    })
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it.each(contexts)('cancels cancelable noncomposing replacement input in rendered %s', async context => {
    const { container, editor, ref } = await mount(source)
    selectContext(editor, context)
    const event = beforeInput(container.querySelector<HTMLElement>('.tiptap')!)
    expect(event.defaultPrevented).toBe(true)
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it.each(contexts)('allows typing, Unicode, paste and composition input in rendered %s', async context => {
    const { container, editor, ref } = await mount(source)
    selectContext(editor, context)
    const host = container.querySelector<HTMLElement>('.tiptap')!
    for (const [type, data, composing] of [
      ['insertText', 'ordinary', false], ['insertText', '😀漢', false], ['insertFromPaste', 'literal <&> 😀', false],
      ['insertCompositionText', '漢', true], ['insertReplacementText', '漢', true],
    ] as const) expect(beforeInput(host, type, data, composing).defaultPrevented).toBe(false)
    expect(beforeInput(host, 'insertReplacementText', 'the', false, false).defaultPrevented).toBe(false)
    // Synthetic beforeinput has no OS editing default: this checks only local cancellation.
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it.each(['pre code', 'p code', 'blockquote'])('cancels a replacement targeting %s after the caret moved back to prose', async selector => {
    const { container, editor, ref } = await mount(source)
    act(() => editor.commands.setTextSelection(position(editor, 'Prose after.') + 2))
    const host = container.querySelector<HTMLElement>('.tiptap')!
    const walker = document.createTreeWalker(host.querySelector(selector)!, NodeFilter.SHOW_TEXT)
    let text = walker.nextNode() as Text | null
    while (text && !text.data.includes('teh_')) text = walker.nextNode() as Text | null
    expect(text).not.toBeNull()
    const range = document.createRange(), from = text!.data.indexOf('teh_')
    range.setStart(text!, from); range.setEnd(text!, from + 3)
    const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: 'the' })
    Object.defineProperty(event, 'getTargetRanges', { value: () => [range] })
    act(() => { host.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('leaves ordinary rendered prose replacement input available', async () => {
    const { container, editor, ref } = await mount(source)
    act(() => editor.commands.setTextSelection(position(editor, 'Prose after.') + 2))
    expect(beforeInput(container.querySelector<HTMLElement>('.tiptap')!).defaultPrevented).toBe(false)
    expect(ref.current!.getMarkdown()).toBe(source)
  })

  it('keeps the source editing host correction attributes off across technical and prose selections', async () => {
    const { ref } = await mount(source)
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    for (const text of ['teh_block', 'teh_inline', 'teh_quote', 'Prose after.']) {
      act(() => view.dispatch({ selection: { anchor: source.indexOf(text) + 2 } }))
      for (const [name, value] of Object.entries(attributes)) expect(view.contentDOM).toHaveAttribute(name, value)
    }
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it('cancels source replacement input without blocking ordinary input or changing its model/history', async () => {
    const { ref } = await mount(source)
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    act(() => view.dispatch({ selection: { anchor: source.indexOf('teh_block') + 2 } }))
    expect(beforeInput(view.contentDOM).defaultPrevented).toBe(true)
    for (const [type, data, composing] of [
      ['insertText', 'ordinary', false], ['insertText', '😀漢', false], ['insertFromPaste', 'literal <&> 😀', false],
      ['insertCompositionText', '漢', true], ['insertReplacementText', '漢', true],
    ] as const) expect(beforeInput(view.contentDOM, type, data, composing).defaultPrevented).toBe(false)
    expect(view.state.doc.toString()).toBe(source)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })
})

describe('canonical CRLF source editing', () => {
  it('copies and edits source without normalizing unaffected newlines', async () => {
    const { ref } = await mount('😀 first\r\nsecond\r\nlast')
    await markdown(ref)
    act(() => ref.current!.selectAll())
    expect(ref.current!.getSelection()).toBe('😀 first\r\nsecond\r\nlast')
    const view = ref.current!.getEditorView()!
    const from = view.state.doc.toString().indexOf('second')
    act(() => view.dispatch({ changes: { from, to: from + 6, insert: 'new' } }))
    expect(ref.current!.getMarkdown()).toBe('😀 first\r\nnew\r\nlast')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('😀 first\r\nsecond\r\nlast')
  })
})

describe('restored view state', () => {
  it('restores source range without resetting existing tabs or dirtying source', async () => {
    useAppStore.setState({ documents: [], currentDocument: null })
    useAppStore.getState().setCurrentDocument({ id: 'restore', title: 'Restore', content: 'one\ntwo\nthree', isDirty: false, lastModified: new Date(), viewState: { sourceAnchor: 8, sourceHead: 4 } })
    const ref = createRef<EditorViewRef>()
    render(<EditorView ref={ref} />)
    await markdown(ref)
    expect(ref.current!.getEditorView()!.state.selection.main).toMatchObject({ anchor: 8, head: 4 })
    expect(useAppStore.getState().currentDocument).toMatchObject({ isDirty: false, content: 'one\ntwo\nthree' })
    act(() => useAppStore.getState().rememberView('restore', { sourceScroll: 20 }))
    expect(useAppStore.getState().currentDocument!.revision).toBeUndefined()
  })
})

describe('large SQL preview scheduling', () => {
  it.each(['resolve', 'reject'] as const)('rejects obsolete Mermaid %s while the next Preview is coalesced', async outcome => {
    const { default: mermaid } = await import('mermaid')
    const jobs: { resolve: (value: { svg: string; diagramType: string }) => void; reject: (error: Error) => void }[] = []
    const spy = vi.mocked(mermaid.render).mockImplementation((id) => id.startsWith('preview-')
      ? new Promise((resolve, reject) => { jobs.push({ resolve, reject }) })
      : Promise.resolve({ svg: '<svg>rendered editor</svg>', diagramType: 'flowchart' }))
    try {
      useAppStore.setState({ documents: [], currentDocument: null, error: null })
      const source = '```mermaid\nflowchart TD\n A --> B\n```\n\n' + 'large document line\n'.repeat(250)
      const { ref, container } = await mount(source)
      await markdown(ref)
      await waitFor(() => expect(jobs.length).toBeGreaterThan(0))
      const preview = container.querySelector('[data-active="true"] .markwriter-preview')!
      const oldJobs = jobs.splice(0)
      // Freeze the coalescing timer so the stale completion is tested before
      // the replacement Preview even on a heavily loaded runner.
      vi.useFakeTimers()
      act(() => ref.current!.getEditorView()!.dispatch({ changes: { from: source.length, insert: 'new revision' } }))
      await act(async () => {
        for (const job of oldJobs) {
          if (outcome === 'resolve') job.resolve({ svg: '<svg>STALE_RENDER</svg>', diagramType: 'flowchart' })
          else job.reject(new Error('STALE_ERROR'))
        }
        await Promise.resolve()
      })
      expect(preview.textContent).not.toContain('STALE_RENDER')
      expect(preview.textContent).not.toContain('STALE_ERROR')
      await act(async () => { await vi.advanceTimersByTimeAsync(150) })
      expect(jobs.length).toBeGreaterThan(0)
      await act(async () => { for (const job of jobs) job.resolve({ svg: '<svg>NEW_RENDER</svg>', diagramType: 'flowchart' }); await Promise.resolve() })
      expect(preview.textContent).toContain('NEW_RENDER')
      expect(ref.current!.getMarkdown()).toBe(source + 'new revision')
    } finally { vi.useRealTimers(); spy.mockRestore() }
  })
  it('coalesces source edits and never renders an obsolete revision after a mode switch', async () => {
    const source = '```sql\n' + 'SELECT 42;\n'.repeat(500) + '```'
    const {ref, container} = await mount(source)
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    const preview = container.querySelector('[data-active="true"] .markwriter-preview')!
    expect(preview.textContent).not.toContain('newest_marker')
    act(() => {
      view.dispatch({changes:{from:7,insert:'-- old_marker\n'}})
      view.dispatch({changes:{from:7,insert:'-- newest_marker\n'}})
    })
    expect(ref.current!.getMarkdown()).toContain('newest_marker')
    await waitFor(() => expect(preview.textContent).toContain('newest_marker'))
    act(() => {
      view.dispatch({changes:{from:7,insert:'-- stale_marker\n'}})
      ref.current!.setMode('wysiwyg')
    })
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(preview.textContent).not.toContain('stale_marker')
    await markdown(ref)
    await waitFor(() => expect(preview.textContent).toContain('stale_marker'))
    expect(ref.current!.getMarkdown()).toContain('newest_marker')
  }, 15000)
})

it('cancels a pending large TOML Preview when switching tabs and renders the edited revision on return', async () => {
  useAppStore.setState({ documents: [], currentDocument: null, error: null })
  const code = Array.from({ length: 115 }, (_, n) => `row_${n} = "${'x'.repeat(1000)}"\n`).join('')
  const source = '```toml\n' + code + 'initial_marker = true\n```\n'
  const { ref, container } = await mount(source)
  await markdown(ref)
  const activePreview = () => container.querySelector('[data-active="true"] .markwriter-preview')
  const keys = () => Array.from(activePreview()?.querySelectorAll('.hljs-attr') ?? [], node => node.textContent)
  await waitFor(() => expect(keys()).toContain('initial_marker'))
  expect(ref.current!.getMarkdown()).toBe(source)

  const position = source.indexOf('initial_marker')
  const nextSource = source.replace('initial_marker', 'pending_marker')
  const renderer = await import('../lib/markdown')
  const render = vi.spyOn(renderer, 'renderMappedMarkdown')
  try {
    const view = ref.current!.getEditorView()!
    vi.useFakeTimers()
    act(() => {
      view.dispatch({ changes: { from: position, to: position + 'initial_marker'.length, insert: 'pending_marker' } })
      useAppStore.getState().setCurrentDocument({
        id: 'other-toml', title: 'Other', content: 'Active tab text', isDirty: false, lastModified: new Date(),
      })
    })
    await act(async () => { await vi.advanceTimersByTimeAsync(150) })
    expect(render.mock.calls.some(([content]) => content === nextSource)).toBe(false)
  } finally {
    vi.useRealTimers()
    render.mockRestore()
  }
  await markdown(ref)
  await waitFor(() => expect(activePreview()?.textContent).toContain('Active tab text'))
  expect(activePreview()?.textContent).not.toContain('pending_marker')
  expect(useAppStore.getState().documents.find(doc => doc.id === 'doc-1')?.content).toBe(nextSource)

  act(() => useAppStore.getState().activateDocument('doc-1'))
  await markdown(ref)
  await waitFor(() => expect(keys()).toContain('pending_marker'))
  expect(ref.current!.getMarkdown()).toBe(nextSource)
}, 15000)

describe('rendered Undo canonical source', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))
  it.each(['\n', '\r\n'])('restores exact bytes and clean state after a rendered SQL edit (newline %j)', async newline => {
    const source = ['# SQL', '', '```sql', "SELECT 'sql_final_sentinel';", '```', ''].join(newline)
    const {editor,ref} = await mount(source)
    const position = editor.state.doc.textContent.indexOf('sql_final_sentinel')
    expect(position).toBeGreaterThan(0)
    let from = -1
    editor.state.doc.descendants((node,pos) => { if (node.isText && node.text?.includes('sql_final_sentinel')) from = pos + node.text.indexOf('sql_final_sentinel') })
    expect(from).toBeGreaterThan(0)
    act(() => { editor.commands.insertContentAt(from + 'sql_final_sentinel'.length, '_edited') })
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(true)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
  })
})

describe('rendered canonical history positions', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))
  it('resets checkpoints to the newly synchronized source revision', async () => {
    const { editor, ref } = await mount('Foo\n')
    await markdown(ref)
    const view = ref.current!.getEditorView()!
    act(() => view.dispatch({changes:{from:3,insert:'Y'}}))
    const current = ref.current!.getMarkdown()
    expect(current).toBe('FooY\n')
    await wysiwyg(ref)
    act(() => editor.commands.insertContentAt(5, 'Z'))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(current)
  })

  it('keeps equal-content checkpoints owned by their own document', async () => {
    const { editor, ref } = await mount('Foo\n')
    act(() => editor.commands.insertContentAt(4, 'X'))
    act(() => useAppStore.getState().setCurrentDocument({id:'other', title:'Other', content:'Foo\r\n', isDirty:false, lastModified:new Date()}))
    await waitFor(() => expect(ref.current!.getMarkdown()).toBe('Foo\r\n'))
    act(() => useAppStore.getState().activateDocument('doc-1'))
    await waitFor(() => expect(ref.current!.getMarkdown()).toBe('FooX\n'))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    expect(useAppStore.getState().documents.find(d => d.id === 'other')!.content).toBe('Foo\r\n')
  })

  it('preserves grouped edit boundaries and canonical redo', async () => {
    const { undoDepth } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('Foo\n')
    act(() => { editor.view.dispatch(editor.state.tr.insertText('X', 4)); editor.view.dispatch(editor.state.tr.insertText('Y', 5)) })
    expect(undoDepth(editor.state)).toBe(1)
    expect(ref.current!.getMarkdown()).toBe('FooXY\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('FooXY\n')
  })

  it('keeps an imported source checkpoint through history pruning', async () => {
    const { closeHistory, undoDepth } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('Foo\n')
    const add = () => {
      editor.view.dispatch(closeHistory(editor.state.tr.insertText('x', 1)))
      editor.view.dispatch(closeHistory(editor.state.tr).setMeta('addToHistory', false))
    }
    act(() => { for (let n = 0; n < 30; n++) add() })
    const before = ref.current!.getMarkdown()
    act(() => ref.current!.appendDbml('Table people { id int [pk] }'))
    const imported = ref.current!.getMarkdown()
    expect(imported).toContain('```dbml')
    act(() => { for (let n = 0; n < 92; n++) add() })
    expect(undoDepth(editor.state)).toBeLessThan(123)
    act(() => { for (let n = 0; n < 92; n++) ref.current!.undo() })
    expect(ref.current!.getMarkdown()).toBe(imported)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(before)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(imported)
  }, 15000)

  it('distinguishes equal rendered content at different history positions', async () => {
    const { closeHistory } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('__Foo__\n')
    const bold = editor.schema.marks.bold
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.removeMark(1, 4, bold))))
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.addMark(1, 4, bold.create()))))
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(true)
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('Y', 2))))
    expect(ref.current!.getMarkdown()).toBe('**FYoo**\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('__Foo__\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    act(() => ref.current!.redo())
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
  })
})

describe('equal-model rendered history events', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))
  it('requires the entire serialized source to match before restoring a checkpoint', () => {
    const patch = { semantic:'Foo', prefix:3, suffix:0, original:'\n' }
    expect(restoreSourcePatch(patch, 'Foo')).toBe('Foo\n')
    expect(restoreSourcePatch(patch, 'Bar')).toBe('Bar')
    expect(restoreSourcePatch(patch, 'FooX')).toBe('FooX')
  })
  it('tracks equal-model transactions at dirty positions and truncates redo on a new branch', async () => {
    const { closeHistory, undoDepth, redoDepth } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('__Foo__\n')
    const bold = editor.schema.marks.bold.create()
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.removeMark(1, 4, bold))))
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.addMark(1, 4, bold))))
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    // The replacement is equal to the current model but advances the history.
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.replaceWith(1, 4, editor.schema.text('Foo', [bold])))))
    expect(undoDepth(editor.state)).toBe(3)
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('Y', 2))))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(true)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('Z', 2))))
    expect(redoDepth(editor.state)).toBe(0)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('**Foo**\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('__Foo__\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
  })

  it('keeps equal-model checkpoints aligned when ProseMirror prunes history', async () => {
    const { closeHistory, undoDepth } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('Foo\n')
    act(() => {
      for (let n = 0; n < 122; n++) {
        editor.view.dispatch(closeHistory(editor.state.tr.insertText('Foo', 1, 4)))
        editor.view.dispatch(closeHistory(editor.state.tr).setMeta('addToHistory', false))
      }
    })
    expect(undoDepth(editor.state)).toBeLessThan(122)
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('X', 4))))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => { for (let n = 0; n < 90; n++) ref.current!.undo() })
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
  })

  it('does not reuse a checkpoint after an untracked same-length rewrite', async () => {
    const { closeHistory } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('Foo\n')
    act(() => editor.view.dispatch(closeHistory(editor.state.tr.insertText('X', 4))))
    act(() => editor.view.dispatch(editor.state.tr.insertText('Bar', 1, 4).setMeta('addToHistory', false)))
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Bar\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(true)
  })

  it('preserves exact source across no-op Replace All, Undo, and Redo', async () => {
    const { undoDepth } = await import('@tiptap/pm/history')
    const { editor, ref } = await mount('Foo\n')
    const replace = async (find: string, withText: string) => {
      act(() => ref.current!.openFind(true))
      fireEvent.change(screen.getByRole('textbox', { name: 'Find' }), { target: { value: find } })
      fireEvent.change(screen.getByRole('textbox', { name: 'Replace with' }), { target: { value: withText } })
      await screen.findByText(/1 matches/)
      fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
      fireEvent.click(screen.getByRole('button', { name: 'Close Find' }))
    }
    await replace('Foo', 'Foo')
    expect(undoDepth(editor.state)).toBe(1)
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    await replace('Foo', 'FooX')
    expect(ref.current!.getMarkdown()).toBe('FooX\n')
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('Foo\n')
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe('FooX\n')
  })
})

describe('rendered Find and Replace after equal-model transactions', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))
  it('does not restart regex work for selection or highlight-only transactions', async () => {
    const search = await import('../lib/regexSearch')
    const { highlightRendered } = await import('../lib/editorSearch')
    const spy = vi.spyOn(search, 'startRegex').mockImplementation((request, complete) => { complete(search.executeRegex(request)); return () => {} })
    try {
      const { editor, ref } = await mount('Foo\n')
      act(() => ref.current!.openFind(true))
      fireEvent.click(screen.getByLabelText('Regex'))
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Foo' } })
      await waitFor(() => expect(screen.getByText('1 matches · wraps')).toBeVisible())
      const calls = spy.mock.calls.length
      act(() => {
        editor.commands.setTextSelection(2)
        highlightRendered(editor, [{ from: 1, to: 4 }])
      })
      expect(spy).toHaveBeenCalledTimes(calls)
      expect(screen.getByText('1 matches · wraps')).toBeVisible()
    } finally { spy.mockRestore() }
  })
  it.each([false, true])('keeps the open panel usable after a no-op replacement (regex: %s)', async regex => {
    const search = await import('../lib/regexSearch')
    const spy = vi.spyOn(search, 'startRegex').mockImplementation((request, complete) => { complete(search.executeRegex(request)); return () => {} })
    try {
      const { editor, ref } = await mount('Foo\n')
      act(() => ref.current!.openFind(true))
      if (regex) fireEvent.click(screen.getByLabelText('Regex'))
      fireEvent.change(screen.getByLabelText('Find'), { target: { value: 'Foo' } })
      await waitFor(() => expect(screen.getByText('1 matches · wraps')).toBeVisible())
      fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'Foo' } })
      fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
      expect(screen.getByRole('search')).toBeVisible()
      expect(ref.current!.getMarkdown()).toBe('Foo\n')
      fireEvent.change(screen.getByLabelText('Replace with'), { target: { value: 'Hello' } })
      await waitFor(() => expect(screen.getByText('1 matches · wraps')).toBeVisible())
      fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
      expect(editor.getText()).toBe('Hello')
      expect(ref.current!.getMarkdown()).toBe('Hello\n')
      act(() => ref.current!.undo())
      expect(ref.current!.getMarkdown()).toBe('Foo\n')
      expect(useAppStore.getState().currentDocument!.isDirty).toBe(false)
    } finally { spy.mockRestore() }
  })
})

describe('cross-window editor state handoff', () => {
  beforeEach(() => useAppStore.setState({ documents: [], currentDocument: null, error: null }))

  it('moves both initialized engines through JSON and preserves the exact canonical rendered Undo/Redo journal', async () => {
    const { captureEditorTransfer, stageEditorTransfer } = await import('../lib/editorTransfer')
    const { closeHistory, redoDepth, undoDepth } = await import('@tiptap/pm/history')
    const { redoDepth: sourceRedoDepth } = await import('@codemirror/commands')
    const original = '# Base\r\n\r\nBefore  paragraph.\r\n'
    const sourceWindow = await mount(original)
    await markdown(sourceWindow.ref)
    act(() => {
      const cm = sourceWindow.ref.current!.getEditorView()!
      cm.dispatch({ changes: { from: cm.state.doc.length, insert: 'source probe' }, selection: { anchor: 3, head: 1 } })
      sourceWindow.ref.current!.undo()
    })
    const sourceSelection = sourceWindow.ref.current!.getEditorView()!.state.selection.toJSON()
    expect(sourceRedoDepth(sourceWindow.ref.current!.getEditorView()!.state)).toBe(1)
    await wysiwyg(sourceWindow.ref)
    act(() => {
      const { editor } = sourceWindow
      editor.view.dispatch(closeHistory(editor.state.tr.insertText('First ', 9)))
      editor.view.dispatch(closeHistory(editor.state.tr.insertText('Second ', 9)))
      sourceWindow.ref.current!.undo()
      editor.commands.setTextSelection({ from: 2, to: 3 })
    })
    const doc = useAppStore.getState().currentDocument!
    expect(undoDepth(sourceWindow.editor.state)).toBe(1)
    expect(redoDepth(sourceWindow.editor.state)).toBe(1)
    const selection = sourceWindow.editor.state.selection.toJSON()
    const payload = JSON.parse(JSON.stringify(captureEditorTransfer(doc)))
    expect(() => stageEditorTransfer(doc, payload)).toThrow(/already exists/)
    sourceWindow.unmount()
    const pending = stageEditorTransfer(doc, payload)
    const destinationRef = createRef<EditorViewRef>()
    const destination = render(<EditorView ref={destinationRef} />)
    await waitFor(() => expect(destinationRef.current?.getEditorView()).toBeTruthy())
    await pending.ready
    const rendered = (destination.container.querySelector('.tiptap') as HTMLElement & { editor: Editor }).editor
    const codeMirror = destinationRef.current!.getEditorView()!
    expect(codeMirror.state.selection.toJSON()).toEqual(sourceSelection)
    expect(sourceRedoDepth(codeMirror.state)).toBe(1)
    expect(rendered.state.selection.toJSON()).toEqual(selection)
    expect(undoDepth(rendered.state)).toBe(1)
    expect(redoDepth(rendered.state)).toBe(1)
    expect(useAppStore.getState().currentDocument?.content).toBe(doc.content)
    expect(useAppStore.getState().currentDocument?.revision).toBe(doc.revision)
    act(() => destinationRef.current!.undo())
    expect(destinationRef.current!.getMarkdown()).toBe(original)
    act(() => destinationRef.current!.redo())
    expect(destinationRef.current!.getMarkdown()).toBe(doc.content)
    act(() => destinationRef.current!.redo())
    expect(destinationRef.current!.getMarkdown()).toContain('Second First')
  })

  it('restores an active Markdown editor’s Undo and Redo while keeping its fold and CRLF source', async () => {
    const { captureEditorTransfer, stageEditorTransfer } = await import('../lib/editorTransfer')
    const { isolateHistory, redoDepth, undoDepth } = await import('@codemirror/commands')
    useAppStore.getState().updateConfig({ collapseSource: true })
    const original = '# Source\r\n\r\n```mermaid\r\nflowchart TD\r\n A --> B\r\n```\r\n'
    const sourceWindow = await mount(original)
    await markdown(sourceWindow.ref)
    const sourceView = sourceWindow.ref.current!.getEditorView()!
    act(() => {
      sourceView.dispatch({
        changes: { from: 2, insert: 'First ' },
        annotations: isolateHistory.of('full'),
      })
      sourceView.dispatch({
        changes: { from: 2, insert: 'Second ' },
        annotations: isolateHistory.of('full'),
      })
      sourceWindow.ref.current!.undo()
      sourceView.dispatch({ selection: { anchor: 5, head: 2 } })
    })
    const doc = useAppStore.getState().currentDocument!
    const folded = (cm: CMView) => {
      const ranges: [number, number][] = []
      foldedRanges(cm.state).between(0, cm.state.doc.length, (from, to) => { ranges.push([from, to]) })
      return ranges
    }
    const folds = folded(sourceView)
    expect(folds).not.toHaveLength(0)
    const serialized = captureEditorTransfer(doc)
    sourceWindow.unmount()
    const pending = stageEditorTransfer(doc, serialized)
    const ref = createRef<EditorViewRef>()
    render(<EditorView ref={ref} />)
    await waitFor(() => expect(ref.current?.getEditorView()).toBeTruthy())
    await pending.ready
    const cm = ref.current!.getEditorView()!
    expect(folded(cm)).toEqual(folds)
    expect(cm.state.selection.toJSON()).toEqual(sourceView.state.selection.toJSON())
    expect(redoDepth(cm.state)).toBe(1)
    expect(undoDepth(cm.state)).toBe(1)
    act(() => ref.current!.undo())
    expect(ref.current!.getMarkdown()).toBe(original)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(doc.content)
    act(() => ref.current!.redo())
    expect(ref.current!.getMarkdown()).toBe(original.replace('# Source', '# Second First Source'))
  })

  it('refuses to capture an active or hidden tab during live IME composition', async () => {
    const { captureEditorTransfer } = await import('../lib/editorTransfer')
    const { editorIsComposing } = await import('../lib/editorComposition')
    const { ref, editor } = await mount('# Input\n')
    await markdown(ref)
    const cm = ref.current!.getEditorView()!
    const doc = () => useAppStore.getState().documents.find(document => document.id === 'doc-1')!
    act(() => fireEvent.compositionStart(cm.contentDOM))
    expect(cm.compositionStarted).toBe(true)
    expect(editorIsComposing('doc-1')).toBe(true)
    expect(editorIsComposing('unmounted')).toBe(false)
    expect(() => captureEditorTransfer(doc())).toThrow(/Finish entering/)
    act(() => fireEvent.compositionEnd(cm.contentDOM))
    await wysiwyg(ref)
    const composing = vi.spyOn(editor.view, 'composing', 'get').mockReturnValue(true)
    try {
      act(() => useAppStore.getState().setCurrentDocument({
        id: 'other', title: 'Other', content: 'Other', isDirty: false, lastModified: new Date(),
      }))
      expect(editorIsComposing('doc-1')).toBe(true)
      expect(() => captureEditorTransfer(doc())).toThrow(/Finish entering/)
    } finally { composing.mockRestore() }
    expect(editorIsComposing('doc-1')).toBe(false)
    expect(captureEditorTransfer(doc()).id).toBe('doc-1')
  })

  it('keeps aliased canonical checkpoints tied to one pinned baseline', async () => {
    const { captureRenderedJournal, restoreRenderedJournal } = await import('../lib/editorTransfer')
    const baseline = { semantic: 'a', prefix: 1, suffix: 0, original: '  ' }
    const independent = { ...baseline }
    const json = captureRenderedJournal({ depth: 3, previous: 2,
      patches: new Map([[1, baseline], [2, baseline], [3, independent]]), anchor: { depth: 0, patch: baseline } })
    expect(json.values).toHaveLength(2)
    const restored = restoreRenderedJournal(JSON.parse(JSON.stringify(json)))
    expect(restored.patches.get(1)).toBe(restored.anchor?.patch)
    expect(restored.patches.get(2)).toBe(restored.anchor?.patch)
    expect(restored.patches.get(3)).not.toBe(restored.anchor?.patch)
  })

  it('rejects mismatched, malformed and oversized handoffs before mounting a destination', async () => {
    const { captureEditorTransfer, stageEditorTransfer, validateEditorTransfer } = await import('../lib/editorTransfer')
    const sourceWindow = await mount('# Move check\n')
    const doc = useAppStore.getState().currentDocument!
    const payload = captureEditorTransfer(doc)
    expect(() => validateEditorTransfer({ ...doc, revision: 99 }, payload)).toThrow(/match this tab/)
    expect(() => validateEditorTransfer({ ...doc, content: 'unrelated' }, payload)).toThrow(/changed/)
    expect(() => validateEditorTransfer(doc, { ...payload, rendered: { ...payload.rendered, done: [{ ranges: [0], inverted: false }] } })).toThrow(/safely/)
    expect(() => validateEditorTransfer(doc, { ...payload, renderedSource: 'ä'.repeat(4_194_304) })).toThrow(/8 MiB/)
    const remount = stageEditorTransfer(doc, payload, { remount: true })
    remount.cancel()
    await expect(remount.ready).rejects.toThrow(/canceled/)
    sourceWindow.unmount()
    const pending = stageEditorTransfer(doc, payload)
    pending.cancel()
    await expect(pending.ready).rejects.toThrow(/canceled/)
    const retry = stageEditorTransfer(doc, payload)
    retry.cancel()
    await expect(retry.ready).rejects.toThrow(/canceled/)
  })
})
