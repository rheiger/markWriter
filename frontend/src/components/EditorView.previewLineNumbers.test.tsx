import { readFileSync } from 'node:fs'
import { createRef } from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import mermaid from 'mermaid'
import { mathRenderer } from '../lib/mathRenderer'
import { renderMarkdownHtml, renderMappedMarkdown } from '../lib/markdown'
import { previewPoint } from '../lib/previewSync'
import { glyphRect } from '../lib/previewLineNumbers'
import { defaultConfig } from '../lib/preferences'
import { useAppStore } from '../store/useAppStore'
import { EditorView, type EditorViewRef } from './EditorView'

const fixture = readFileSync('../tools/fixtures/editor-gutters/source.md', 'utf8')
const documentState = useAppStore.getState
const activePreview = '[data-active=true] .standalone-preview'
const open = (id: string, content: string) => documentState().setCurrentDocument({
  id, title: id, path: '/' + id + '.md', content, isDirty: false, lastModified: new Date(0), revision: 1,
})

function mockGeometry() {
  let softBreakSharesRow = true
  let lineHeight = 16
  const resize = new Set<() => void>()
  vi.stubGlobal('ResizeObserver', class {
    private readonly notify: () => void
    constructor(callback: ResizeObserverCallback) { this.notify = () => callback([], this) }
    observe() { resize.add(this.notify) }
    unobserve() { this.disconnect() }
    disconnect() { resize.delete(this.notify) }
  })
  const box = (element: Element) => {
    const scroller = element.closest<HTMLElement>('.standalone-preview')
    const block = element.closest<HTMLElement>('[data-mw-block]')
    return new DOMRect(0, Number(block?.dataset.mwBlock ?? 0) * lineHeight * 3 - (scroller?.scrollTop ?? 0), 600, lineHeight)
  }
  const bounds = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('standalone-preview')) return new DOMRect(0, 0, 600, 1000)
    if (this.matches('.standalone-preview img')) return new DOMRect(0, box(this).top + lineHeight - 5, 1, 1)
    return this.closest('.standalone-preview') ? box(this) : bounds.call(this)
  })
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    const node = this.startContainer
    const parent = node.parentElement
    if (!parent?.closest('.standalone-preview')) return Object.assign([], { item: () => null })
    let row = 0
    const literal = parent.closest('pre')
    if (literal) {
      const prefix = document.createRange()
      prefix.selectNodeContents(literal)
      prefix.setEnd(node, this.startOffset)
      row = prefix.toString().split('\n').length - 1
    }
    const text = node.textContent ?? ''
    if (text.startsWith('This intentionally') && this.startOffset > 200) row = 2
    if (text.startsWith('This soft Markdown')) row = softBreakSharesRow ? 2 : 3
    if (text.startsWith('Text after image.')) row = softBreakSharesRow ? 0 : 1
    const rect = new DOMRect(0, box(parent).top + row * lineHeight, 8, lineHeight)
    // WebKitGTK includes a zero-width break on the previous line before
    // the first indented character of the malformed Mermaid source.
    const rects = literal && row && text[this.startOffset] === ' '
      ? [new DOMRect(120, rect.top - lineHeight, 0, lineHeight), rect] : [rect]
    return Object.assign(rects, { item: (i: number) => rects[i] ?? null })
  })
  return {
    reflow() {
      softBreakSharesRow = false
      resize.forEach(notify => notify())
    },
    setFontSize() {
      lineHeight = 20
    },
  }
}

function labels(container: HTMLElement) {
  return [...container.querySelectorAll(activePreview + ' .rendered-line-number')].map(marker => [
    marker.textContent,
    marker.classList.contains('rendered-line-number-snippet') ? 'snippet' :
      marker.classList.contains('rendered-line-number-block') ? 'block' : 'source',
  ])
}

beforeEach(() => {
  useAppStore.setState({ documents: [], currentDocument: null, config: defaultConfig, error: null })
  vi.mocked(mermaid.render).mockImplementation(async (_id, chart) => {
    if (chart.includes('--> [')) throw new Error('malformed Mermaid')
    return { svg: '<svg><text>Rendered diagram</text></svg>', diagramType: 'flowchart' }
  })
  vi.spyOn(mathRenderer, 'render').mockResolvedValue({ html: '<span class="katex">Rendered formula</span>', release: () => {} })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function nativeSelectAll(target: Element = document.body) {
  const event = new Event('selectstart', { bubbles: true, cancelable: true })
  fireEvent(target, event)
  return event.defaultPrevented
}

function copySelection(target: Element) {
  const event = new Event('copy', { bubbles: true, cancelable: true })
  const setData = vi.fn()
  Object.defineProperty(event, 'clipboardData', { value: { setData } })
  fireEvent(target, event)
  return { prevented: event.defaultPrevented, writes: setData.mock.calls }
}

it.each([true, false])('bounds native Select All and escaped copies to standalone Preview with gutters %s', async lineNumbers => {
  mockGeometry()
  const source = '# Title\n\nA **rendered** paragraph.'
  open('fixture', source)
  const ref = createRef<EditorViewRef>()
  const view = render(<><span>Other tab</span><EditorView ref={ref} lineNumbers={lineNumbers} /><span>Private path</span></>)
  act(() => ref.current!.setMode('preview'))
  const preview = await view.findByRole('region', { name: 'Read-only Markdown preview' })
  await waitFor(() => expect(preview.querySelector('strong')).toHaveTextContent('rendered'))
  // The focusable document must also own clicks below its last rendered line.
  expect(getComputedStyle(preview).minHeight).toBe('100%')
  expect(preview).toHaveFocus()
  expect(nativeSelectAll()).toBe(true)
  const selection = document.getSelection()!
  expect(selection.toString()).toBe(preview.textContent)
  expect(selection.toString()).toMatch(/^Title\n+A rendered paragraph\.\s*$/)
  expect(ref.current!.getSelection()).toBe(preview.textContent)
  expect(copySelection(preview)).toEqual({ prevented: false, writes: [] })

  const word = preview.querySelector('strong [data-mw-text]')!.firstChild!
  selection.setBaseAndExtent(word, 6, word, 1)
  expect(nativeSelectAll(word.parentElement!)).toBe(false)
  expect(copySelection(preview)).toEqual({ prevented: false, writes: [] })
  expect(selection.toString()).toBe('ender')
  expect(selection.anchorOffset).toBe(6)

  // Even a native range already spanning the page may not copy app chrome.
  selection.selectAllChildren(document.body)
  expect(copySelection(document.body)).toEqual({ prevented: true, writes: [['text/plain', preview.textContent]] })
  selection.setBaseAndExtent(word, 1, view.getByText('Private path').firstChild!, 3)
  const clipped = copySelection(document.body)
  expect(clipped.writes).toEqual([['text/plain', preview.textContent!.slice(preview.textContent!.indexOf('rendered') + 1)]])
  expect(selection.anchorNode).toBe(word)
  expect(selection.anchorOffset).toBe(1)
  expect(selection.focusNode).toBe(preview)
  selection.setBaseAndExtent(word, 6, view.getByText('Other tab').firstChild!, 0)
  expect(copySelection(document.body).writes).toEqual([['text/plain', 'Title\nA render']])
  expect(selection.anchorNode).toBe(word)
  expect(selection.anchorOffset).toBe(6)
  expect(selection.focusNode).toBe(preview)
  expect(selection.focusOffset).toBe(0)
  expect(documentState().currentDocument).toMatchObject({ id: 'fixture', content: source, revision: 1, isDirty: false })
})

it('leaves form controls, dialogs, inactive tabs and Split selection under their normal owners', async () => {
  open('other', 'Other')
  open('first', 'First')
  const ref = createRef<EditorViewRef>()
  const view = render(<><input aria-label="Search" /><EditorView ref={ref} lineNumbers={false} /></>)
  act(() => ref.current!.setMode('preview'))
  const preview = await view.findByRole('region', { name: 'Read-only Markdown preview' })
  await waitFor(() => expect(preview).toHaveTextContent('First'))
  const input = view.getByRole('textbox', { name: 'Search' })
  input.focus()
  expect(nativeSelectAll()).toBe(false)
  expect(copySelection(input)).toEqual({ prevented: false, writes: [] })
  preview.focus()
  const dialog = document.createElement('dialog')
  dialog.open = true
  view.container.append(dialog)
  expect(nativeSelectAll()).toBe(false)
  dialog.remove()
  act(() => documentState().activateDocument('other'))
  preview.focus()
  expect(nativeSelectAll()).toBe(false)
  act(() => documentState().activateDocument('first'))
  act(() => ref.current!.setMode('markdown'))
  await waitFor(() => expect(ref.current!.getEditorView()).toBeTruthy())
  expect(getComputedStyle(preview).minHeight).not.toBe('100%')
  preview.focus()
  expect(nativeSelectAll()).toBe(false)
  expect(copySelection(preview)).toEqual({ prevented: false, writes: [] })
})

it.each([
  ['LF with final newline', '\n', true],
  ['LF without final newline', '\n', false],
  ['CRLF with final newline', '\r\n', true],
  ['CRLF without final newline', '\r\n', false],
])('shows revision-owned numbers in standalone Preview for %s', async (_variant, eol, finalNewline) => {
  const geometry = mockGeometry()
  const source = (finalNewline ? fixture : fixture.slice(0, -1)).replaceAll('\n', eol)
  open('fixture', source)
  const ref = createRef<EditorViewRef>()
  const view = render(<EditorView ref={ref} />)
  act(() => ref.current!.setMode('preview'))
  const preview = await view.findByRole('region', { name: 'Read-only Markdown preview' })
  await waitFor(() => expect(labels(view.container)).toEqual([
    ['1', 'source'], ['3', 'source'], ['6', 'source'], ['7', 'source'],
    ['1', 'snippet'], ['2', 'snippet'], ['19', 'source'], ['26', 'source'],
    ['30', 'block'], ['31', 'block'], ['34', 'source'],
  ]))
  expect(preview.querySelector('svg')).toHaveTextContent('Rendered diagram')
  expect(preview.querySelector('.katex')).toHaveTextContent('Rendered formula')
  expect(preview.querySelector('[data-preview-fence-fallback]')).toHaveTextContent('Draft --> [')
  const fallbackTops = () => [...view.container.querySelectorAll<HTMLElement>(activePreview + ' .rendered-line-number-block')]
    .map(label => Number.parseFloat(label.style.top))
  expect(fallbackTops()[1] - fallbackTops()[0]).toBe(16)
  expect(preview.querySelector('[contenteditable]')).toBeNull()
  expect(preview.querySelector('.rendered-line-numbers')).toBeNull()

  act(() => ref.current!.selectAll())
  const selection = ref.current!.getSelection()
  expect(selection).toContain('The final text follows both fallback blocks.')
  expect(selection).toBe(preview.textContent)
  fireEvent.keyDown(preview, { key: 'x' })
  act(() => {
    ref.current!.insertText('x')
    ref.current!.undo()
  })
  view.rerender(<EditorView ref={ref} lineNumbers={false} />)
  expect(labels(view.container)).toEqual([])
  expect(ref.current!.getSelection()).toBe(selection)
  view.rerender(<EditorView ref={ref} lineNumbers />)

  geometry.reflow()
  await waitFor(() => expect(labels(view.container)).toContainEqual(['4', 'source']))
  const scroller = preview.parentElement!
  const label = () => scroller.querySelector('.rendered-line-number') as HTMLElement
  const previousTop = label().style.top
  geometry.setFontSize()
  act(() => documentState().updateConfig({ theme: 'dark', renderedFontFamily: 'serif', renderedFontSize: 22 }))
  await waitFor(() => expect(label().style.top).not.toBe(previousTop))
  expect(fallbackTops()[1] - fallbackTops()[0]).toBe(20)
  const top = label().style.top
  scroller.scrollTop = 12
  fireEvent.scroll(scroller)
  await waitFor(() => expect(label().style.top).toBe(top))
  expect(scroller.scrollTop).toBe(12)
  scroller.scrollTop = 500
  fireEvent.scroll(scroller)
  await waitFor(() => expect(labels(view.container)).not.toContainEqual(['1', 'source']))
  expect(labels(view.container)).toContainEqual(['34', 'source'])
  scroller.scrollTop = 0
  fireEvent.scroll(scroller)

  act(() => documentState().updateConfig({ syntaxHighlighting: false }))
  await waitFor(() => expect(labels(view.container)).toContainEqual(['10', 'source']))
  expect(labels(view.container)).toContainEqual(['11', 'source'])
  expect(labels(view.container).some(([, kind]) => kind === 'snippet')).toBe(false)

  act(() => ref.current!.setMode('markdown'))
  await waitFor(() => expect(view.container.querySelector('.cm-lineNumbers')).toBeVisible())
  expect(preview.parentElement?.querySelector('.rendered-line-numbers')).toBeNull()
  expect(documentState().currentDocument).toMatchObject({ content: source, revision: 1, isDirty: false })
})

it('measures both UTF-16 units of a glyph and uses the start caret for a blank literal row', () => {
  const node = document.createTextNode('🧭\n\n')
  const range = document.createRange()
  const previous = new DOMRect(80, 0, 0, 16)
  const caret = new DOMRect(0, 20, 0, 16)
  const glyph = new DOMRect(0, 0, 18, 16)
  vi.spyOn(range, 'getClientRects').mockImplementation(() => {
    const boxes = range.collapsed ? [caret] : range.toString() === '🧭' ? [glyph] : [previous]
    return Object.assign(boxes, { item: (i: number) => boxes[i] ?? null })
  })
  for (const offset of [0, 1]) {
    expect(glyphRect(range, { node, offset })).toBe(glyph)
    expect(range.toString()).toBe('🧭')
  }
  expect(glyphRect(range, { node, offset: 3 })).toBe(caret)
  expect(range.startOffset).toBe(3)
})

it('keeps the dashed image row and numbers the next source line only when it wraps separately', async () => {
  const geometry = mockGeometry()
  open('image', '![dot](small.png)\nText after image.\n\nAfter the paragraph.')
  const ref = createRef<EditorViewRef>()
  const view = render(<EditorView ref={ref} />)
  act(() => ref.current!.setMode('preview'))

  await waitFor(() => expect(labels(view.container)).toEqual([['1', 'block'], ['4', 'source']]))
  geometry.reflow()
  await waitFor(() => expect(labels(view.container)).toEqual([['1', 'block'], ['2', 'source'], ['4', 'source']]))
})

it('shows the exact continuation number when the preceding source line renders nothing visible', async () => {
  mockGeometry()
  open('empty-inline', '[]()\nVisible text.')
  const ref = createRef<EditorViewRef>()
  const view = render(<EditorView ref={ref} />)
  act(() => ref.current!.setMode('preview'))

  await waitFor(() => expect(labels(view.container)).toEqual([['2', 'source']]))
})

it('drops inactive and superseded diagram completions during tab and view changes', async () => {
  mockGeometry()
  const reject: ((error: Error) => void)[] = []
  vi.mocked(mermaid.render).mockImplementation(() => new Promise((_resolve, fail) => reject.push(fail)))
  const source = '# First\n\n```mermaid\nold <source>\n```'
  open('second', '# Second')
  open('first', source)
  const ref = createRef<EditorViewRef>()
  const view = render(<EditorView ref={ref} />)
  act(() => ref.current!.setMode('preview'))
  await waitFor(() => expect(reject).toHaveLength(1))

  act(() => documentState().activateDocument('second'))
  act(() => ref.current!.setMode('preview'))
  await waitFor(() => expect(view.container.querySelector(activePreview + ' h1')).toHaveTextContent('Second'))
  expect(view.container.querySelector('[data-active=false] .standalone-preview .rendered-line-numbers')).toBeNull()
  act(() => documentState().updateDocumentContent('## Second\n\nAnother paragraph', 'second'))
  await waitFor(() => expect(labels(view.container)).toEqual([['1', 'source'], ['3', 'source']]))
  await act(async () => reject[0](new Error('late rejection')))
  expect(view.container.querySelector('[data-preview-fence-fallback]')).toBeNull()
  expect(labels(view.container)).toEqual([['1', 'source'], ['3', 'source']])

  act(() => documentState().activateDocument('first'))
  await waitFor(() => expect(reject).toHaveLength(2))
  act(() => ref.current!.setMode('wysiwyg'))
  await act(async () => reject[1](new Error('after mode change')))
  expect(view.container.querySelector('[data-preview-fence-fallback]')).toBeNull()
  expect(documentState().currentDocument).toMatchObject({ content: source, revision: 1, isDirty: false })
})

it('keeps exact text selection distinct from a block fallback and export links active', () => {
  const source = '[Read](https://example.test)\n\n![image](pic.png)'
  const map = renderMappedMarkdown(source, { documentId: 'link', revision: 1, generation: 1 })
  const root = document.createElement('div')
  root.innerHTML = map.html
  const link = root.querySelector('a')!
  expect(link.getAttribute('href')).toBeNull()
  expect(previewPoint(root, map, link.querySelector('[data-mw-text]')!.firstChild!, 0, 1))
    .toEqual({ position: 1, exact: true })
  expect(previewPoint(root, map, root.querySelector('img')!, 0, 1))
    .toEqual({ position: source.indexOf('!['), exact: false })
  expect(renderMarkdownHtml(source)).toContain('href="https://example.test"')
  expect(renderMarkdownHtml(source)).not.toMatch(/data-mw-(?:block|text)|rendered-line-numbers/)
})
