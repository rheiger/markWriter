import { readFileSync } from 'node:fs'
import { createRef } from 'react'
import { act, render, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { EditorView, type EditorViewRef } from './EditorView'
import { useAppStore } from '../store/useAppStore'

const fixtureDir = '../tools/fixtures/source-fidelity'
const input = readFileSync(fixtureDir + '/installed.input.md', 'utf8')
const expected = readFileSync(fixtureDir + '/installed.expected.md', 'utf8')

const variants = [
  { name: 'LF with a final newline', newline: '\n', finalNewline: true },
  { name: 'LF without a final newline', newline: '\n', finalNewline: false },
  { name: 'CRLF with a final newline', newline: '\r\n', finalNewline: true },
  { name: 'CRLF without a final newline', newline: '\r\n', finalNewline: false },
]

function fixtureVariant(fixture: string, { newline, finalNewline }: typeof variants[number]) {
  const source = finalNewline ? fixture : fixture.slice(0, -1)
  return source.replace(/\n/g, newline)
}

async function openFixture(content: string) {
  useAppStore.getState().setCurrentDocument({
    id: 'source-fidelity',
    title: 'Markdown fidelity fixture',
    path: '/source-fidelity.md',
    content,
    isDirty: false,
    lastModified: new Date(),
  })
  const ref = createRef<EditorViewRef>()
  const { container } = render(<EditorView ref={ref} />)
  const editor = await waitFor(() => {
    const element = container.querySelector<HTMLElement & { editor: Editor }>('.tiptap')
    expect(element?.editor?.isInitialized).toBe(true)
    return element!.editor
  })
  return { ref, editor, container }
}

describe('Markdown source-fidelity fixture', () => {
  beforeEach(() => {
    useAppStore.setState({ documents: [], currentDocument: null, error: null })
  })

  it('keeps the installed pair as LF with exactly the specified insertion', () => {
    expect(input).not.toContain('\r')
    expect(input.endsWith('\n')).toBe(true)
    expect(expected).toBe('Edited ' + input)
  })

  it.each(variants)('preserves exact bytes through a no-op mode round trip ($name)', async variant => {
    const source = fixtureVariant(input, variant)
    const { ref, container } = await openFixture(source)

    act(() => ref.current!.setMode('source'))
    await waitFor(() => expect(container.querySelector('.cm-editor')).toBeVisible())
    expect(ref.current!.getMarkdown()).toBe(source)

    act(() => ref.current!.setMode('preview'))
    await waitFor(() => expect(container.querySelector('.markwriter-preview')).toBeVisible())
    expect(ref.current!.getMarkdown()).toBe(source)

    act(() => ref.current!.setMode('wysiwyg'))
    await waitFor(() => expect(container.querySelector('.tiptap')).toBeVisible())
    expect(ref.current!.getMarkdown()).toBe(source)
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(false)
  })

  it.each(variants)('preserves untouched blocks after a WYSIWYG edit ($name)', async variant => {
    const { ref, editor } = await openFixture(fixtureVariant(input, variant))
    expect(editor.state.doc.firstChild?.textContent).toBe('Intro paragraph.')

    act(() => editor.commands.insertContentAt(1, 'Edited '))

    expect(ref.current!.getMarkdown()).toBe(fixtureVariant(expected, variant))
    expect(useAppStore.getState().currentDocument?.isDirty).toBe(true)
  })
})
