import { it, expect, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { interpolateAnchors, previewPoint, synchronizePreview } from './previewSync'
import { renderMappedMarkdown } from './markdown'

it('interpolates locally around tall atoms rather than by whole-document percentages', () => {
  const anchors = [{ source: 0, preview: 0 }, { source: 100, preview: 500 }, { source: 200, preview: 550 }, { source: 500, preview: 900 }]
  expect(interpolateAnchors(anchors, 150, 'source')).toBe(525)
  expect(interpolateAnchors(anchors, 525, 'preview')).toBe(150)
})
it('maps native Preview endpoints through exact segments and explicit atom fallbacks', () => {
  const source = 'same **same** &amp; 😀\n\n```mermaid\nflowchart TD\n A[same]\n```'
  const map = renderMappedMarkdown(source, { documentId: 'A', revision: 1, generation: 1 })
  const root = document.createElement('div'); root.innerHTML = map.html
  const spans = root.querySelectorAll('[data-mw-text]')
  const strong = Array.from(spans).find(el => el.textContent === 'same')!
  expect(previewPoint(root, map, strong.firstChild!, 2, 1)).toEqual({ position: source.indexOf('**same') + 4, exact: true })
  const atom = root.querySelector('[data-type=mermaid]')!
  expect(previewPoint(root, map, atom, 0, 1)?.exact).toBe(false)
  expect(previewPoint(root, map, atom, 0, 1)?.position).toBe(source.indexOf('```mermaid'))
  expect(previewPoint(root, map, document.body, 0, 1)).toBeNull()
})

it.each([false, true])('keeps exact source correspondence through nested syntax spans (caret: %s)', caret => {
  const source = "```js\nconst face = '😀';\n```"
  const codeFrom = source.indexOf('const'), codeTo = source.indexOf(';') + 1
  const map = renderMappedMarkdown(source, { documentId: 'A', revision: 1, generation: 1 })
  const root = document.createElement('div'); root.innerHTML = map.html
  const wrapper = root.querySelector<HTMLElement>('[data-mw-text]')!
  wrapper.innerHTML = '<span class="hljs-keyword">const</span> face = <span class="hljs-string">\'<span>😀</span>\'</span>;'
  const scroller = document.createElement('div'); scroller.append(root)
  const frames: FrameRequestCallback[] = [], ranges: string[] = []
  const originalRects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects')
  Object.defineProperty(Range.prototype, 'getClientRects', { configurable: true, value(this: Range) {
    ranges.push(this.toString())
    return this.collapsed ? [] : [{ left: 10, top: 0, bottom: 12, width: 80, height: 12 }]
  } })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const view = { scrollDOM: document.createElement('div'), documentTop: 0,
    state: EditorState.create({ doc: source, selection: caret ? { anchor: codeTo } : { anchor: codeFrom + 2, head: source.indexOf('😀') + 2 } }),
  } as unknown as EditorView
  const sync = synchronizePreview({ view, root, scroller, getMap: () => map, getSource: () => source, valid: () => true })
  try {
    frames.shift()!(0)
    expect(ranges.at(-1)).toBe(caret ? ';' : "nst face = '😀")
    expect(scroller.querySelector(caret ? '.correspondence-caret' : '.correspondence-range')).not.toBeNull()
    expect(root.querySelector('.correspondence-block')).toBeNull()

    // Preview offsets remain UTF-16 source offsets at every descendant boundary,
    // including both code units of the emoji and bias in either direction.
    const walker = document.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT)
    let text = walker.nextNode(), total = 0
    while (text) {
      for (let offset = 0; offset <= text.textContent!.length; offset++) {
        for (const bias of [-1, 1]) expect(previewPoint(root, map, text, offset, bias)).toEqual({ position: codeFrom + total + offset, exact: true })
      }
      total += text.textContent!.length; text = walker.nextNode()
    }
  } finally {
    sync.dispose(); vi.unstubAllGlobals()
    if (originalRects) Object.defineProperty(Range.prototype, 'getClientRects', originalRects)
    else Reflect.deleteProperty(Range.prototype, 'getClientRects')
  }
})

it('does not navigate from stale Preview correspondence', () => {
  const source = 'Old paragraph', map = renderMappedMarkdown(source, { documentId:'A', revision:1, generation:1 })
  const root = document.createElement('div'); root.innerHTML = map.html
  const scroller = document.createElement('div'); scroller.append(root)
  document.body.append(scroller)
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const dispatch = vi.fn()
  const view = { scrollDOM:document.createElement('div'), documentTop:0, state:EditorState.create({doc:source}), dispatch } as unknown as EditorView
  const sync = synchronizePreview({view,root,scroller,getMap:()=>map,getSource:()=>source,valid:()=>false})
  try {
    frames.shift()!(0)
    root.dispatchEvent(new Event('pointerdown', {bubbles:true}))
    root.querySelector('[data-mw-text]')!.dispatchEvent(new Event('pointerup', {bubbles:true}))
    expect(dispatch).not.toHaveBeenCalled()
    expect(scroller.querySelector('.correspondence-range, .correspondence-caret, .correspondence-block')).toBeNull()
  } finally { sync.dispose(); scroller.remove(); vi.unstubAllGlobals() }
})

type TestPoint = readonly [Node, number]

function mirrorPreviewRange(source: string, points: (spans: HTMLElement[]) => readonly [TestPoint, TestPoint]) {
  const map = renderMappedMarkdown(source, { documentId: 'link-boundary', revision: 1, generation: 1 })
  const root = document.createElement('div'); root.tabIndex = 0; root.innerHTML = map.html
  const spans = Array.from(root.querySelectorAll<HTMLElement>('[data-mw-text]'))
  const [[actualStart, startOffset], [actualEnd, endOffset]] = points(spans)
  const scroller = document.createElement('div'); scroller.append(root); document.body.append(scroller); root.focus()
  vi.stubGlobal('requestAnimationFrame', () => 1); vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const view = { scrollDOM: document.createElement('div'), documentTop: 0,
    state: EditorState.create({ doc: source }), dispatch(transaction: Parameters<EditorState['update']>[0]) { this.state = this.state.update(transaction).state },
  } as unknown as EditorView
  const sync = synchronizePreview({ view, root, scroller, getMap: () => map, getSource: () => source, valid: () => true })
  const selection = window.getSelection()!
  try {
    root.querySelector('a')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    selection.setBaseAndExtent(actualStart, startOffset, actualEnd, endOffset)
    root.querySelector('a')!.dispatchEvent(new Event('pointerup', { bubbles: true }))
    return { range: view.state.selection.main, selected: selection.toString() }
  } finally {
    sync.dispose(); selection.removeAllRanges(); scroller.remove(); vi.unstubAllGlobals()
  }
}

function mirroredLinkRange(source: string, start: string, startOffset: number, end: string, endOffset: number) {
  return mirrorPreviewRange(source, spans => {
    const locate = (text: string) => {
      const node = spans.find(span => span.textContent === text)?.firstChild
      if (!(node instanceof Text)) throw new Error(`Missing rendered text: ${text}`)
      return node
    }
    return [[locate(start), startOffset], [locate(end), endOffset]]
  })
}

it.each(['\n', '\r\n'])('mirrors a link label exactly across equivalent adjacent DOM boundaries (%j)', newline => {
  const source = `Before [active 🌍 link](https://example.test/) after${newline}`
  const before = 'Before ', label = 'active 🌍 link', after = ' after'
  const start = source.indexOf('active 🌍 link'), end = start + 'active 🌍 link'.length
  for (const [anchor, anchorOffset, head, headOffset, expected] of [
    [before, before.length, label, label.length, { anchor: start, head: end }],
    [label, label.length, before, before.length, { anchor: end, head: start }],
    [label, 0, after, 0, { anchor: start, head: end }],
    [before, before.length, after, 0, { anchor: start, head: end }],
    [after, 0, label, 0, { anchor: end, head: start }],
  ] as const) {
    const { range, selected } = mirroredLinkRange(source, anchor, anchorOffset, head, headOffset)
    expect(selected).toBe('active 🌍 link')
    expect({ anchor: range.anchor, head: range.head }).toEqual(expected)
  }
})

it.each([false, true])('keeps a CRLF-prefixed link label exact at an aliased boundary (reverse: %s)', reverse => {
  const source = '# Heading\r\n\r\nA [label](https://example.test/) Z'
  const result = reverse
    ? mirroredLinkRange(source, 'label', 'label'.length, 'A ', 'A '.length)
    : mirroredLinkRange(source, 'A ', 'A '.length, 'label', 'label'.length)
  const normalized = source.replaceAll('\r\n', '\n'), start = normalized.indexOf('label')
  expect(result.selected).toBe('label')
  expect({ from: result.range.from, to: result.range.to }).toEqual({ from: start, to: start + 'label'.length })
  expect(result.range.anchor > result.range.head).toBe(reverse)
})

it('keeps direct and nested inline link-label selections exact without crossing syntax', () => {
  const source = 'Before [**active** export link](https://example.test/) after'
  const start = source.indexOf('active'), end = source.indexOf(' link') + ' link'.length
  const direct = mirroredLinkRange(source, 'active', 0, ' export link', ' export link'.length)
  expect(direct.selected).toBe('active export link')
  expect({ anchor: direct.range.anchor, head: direct.range.head }).toEqual({ anchor: start, head: end })
  const boundary = mirroredLinkRange(source, 'Before ', 'Before '.length, ' export link', ' export link'.length)
  expect({ anchor: boundary.range.anchor, head: boundary.range.head }).toEqual({ anchor: start, head: end })
})

it('does not normalize across a block break or an atom', () => {
  const newline = 'Before\n[label](https://example.test/)'
  const acrossBreak = mirroredLinkRange(newline, 'Before', 'Before'.length, 'label', 'label'.length)
  expect({ anchor: acrossBreak.range.anchor, head: acrossBreak.range.head }).toEqual({ anchor: 'Before'.length, head: newline.indexOf('label') + 'label'.length })

  const atom = 'Before ![image](image.png) [label](https://example.test/)'
  const acrossAtom = mirroredLinkRange(atom, 'Before ', 'Before '.length, 'label', 'label'.length)
  expect({ anchor: acrossAtom.range.anchor, head: acrossAtom.range.head }).toEqual({ anchor: 'Before '.length, head: atom.indexOf('label') + 'label'.length })
})

it('preserves a collapsed-equivalent boundary caret', () => {
  const source = 'Before [label](https://example.test/)'
  const result = mirroredLinkRange(source, 'Before ', 'Before '.length, 'label', 0)
  expect(result.selected).toBe('')
  expect({ anchor: result.range.anchor, head: result.range.head }).toEqual({ anchor: 'Before '.length, head: source.indexOf('label') })
})

it('does not pull direct plain-text or inline-sibling selections into a link', () => {
  const direct = 'Before [label](https://example.test/)'
  const plain = mirroredLinkRange(direct, 'Before ', 0, 'Before ', 'Before '.length)
  expect({ anchor: plain.range.anchor, head: plain.range.head }).toEqual({ anchor: 0, head: 'Before '.length })

  const nested = '*Before*[label](https://example.test/)'
  const sibling = mirroredLinkRange(nested, 'Before', 0, 'Before', 'Before'.length)
  expect({ anchor: sibling.range.anchor, head: sibling.range.head }).toEqual({ anchor: nested.indexOf('Before'), head: nested.indexOf('Before') + 'Before'.length })
  const label = mirroredLinkRange(nested, 'Before', 'Before'.length, 'label', 'label'.length)
  expect({ anchor: label.range.anchor, head: label.range.head }).toEqual({ anchor: nested.indexOf('label'), head: nested.indexOf('label') + 'label'.length })
})

function mirroredElementRange(reverse: boolean, first: 'previous-end' | 'label-start', second: 'label-end' | 'following-start', highlighted = false) {
  return mirrorPreviewRange('A [label](url) Z', ([before, label, after]) => {
    if (highlighted) label.innerHTML = '<span class="hljs-string">label</span>'
    const inside = highlighted ? label.firstElementChild! : label
    const start: TestPoint = first === 'previous-end' ? [before, before.childNodes.length] : [inside, 0]
    const end: TestPoint = second === 'following-start' ? [after, 0] : [inside, inside.childNodes.length]
    return reverse ? [end, start] : [start, end]
  })
}

it.each([false, true])('maps element endpoints on both link boundaries in either direction (reverse: %s)', reverse => {
  for (const [first, second] of [['previous-end', 'label-end'], ['label-start', 'following-start'], ['previous-end', 'following-start']] as const) {
    const result = mirroredElementRange(reverse, first, second)
    expect(result.selected).toBe('label')
    expect([result.range.anchor, result.range.head]).toEqual(reverse ? [8, 3] : [3, 8])
  }
})

it.each([false, true])('maps child-highlight element endpoints without Markdown delimiters (reverse: %s)', reverse => {
  const result = mirroredElementRange(reverse, 'previous-end', 'label-end', true)
  expect(result.selected).toBe('label')
  expect([result.range.anchor, result.range.head]).toEqual(reverse ? [8, 3] : [3, 8])
})

it('keeps the clicked diagram block when a later collapsed SVG caret points into another diagram', () => {
  const source = '# Heading\n\n```dot\ndigraph {a -> b}\n```\n\n```dot\ndigraph {c -> d}\n```\n'
  const map = renderMappedMarkdown(source, { documentId: 'A', revision: 1, generation: 1 })
  const root = document.createElement('div'); root.tabIndex = 0; root.innerHTML = map.html
  const atoms = root.querySelectorAll('[data-type=dot]')
  atoms.forEach(atom => { atom.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><text>diagram text</text><path d="M0 0"/></svg>' })
  const scroller = document.createElement('div'); scroller.append(root); document.body.append(scroller); root.focus()
  vi.stubGlobal('requestAnimationFrame', () => 1); vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const view = { scrollDOM: document.createElement('div'), documentTop: 0, state: EditorState.create({ doc: source }),
    dispatch(transaction: Parameters<EditorState['update']>[0]) { this.state = this.state.update(transaction).state },
  } as unknown as EditorView
  const sync = synchronizePreview({ view, root, scroller, getMap: () => map, getSource: () => source, valid: () => true })
  try {
    const first = atoms[0].querySelector('path')!, secondText = atoms[1].querySelector('text')!.firstChild!
    first.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    const range = document.createRange(); range.setStart(secondText, 0); range.collapse(true)
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
    first.dispatchEvent(new Event('pointerup', { bubbles: true }))
    expect(view.state.selection.main.from).toBe(source.indexOf('```dot'))
    document.dispatchEvent(new Event('selectionchange'))
    expect(view.state.selection.main.from).toBe(source.indexOf('```dot'))
    root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
    document.dispatchEvent(new Event('selectionchange'))
    expect(view.state.selection.main.from).toBe(source.lastIndexOf('```dot'))
    // A noncollapsed selection is also a real selection change, not the
    // collapsed post-click caret that needs suppression.
    first.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    first.dispatchEvent(new Event('pointerup', { bubbles: true }))
    range.setStart(secondText, 0); range.setEnd(secondText, 3)
    selection.removeAllRanges(); selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    expect(view.state.selection.main.from).toBe(source.lastIndexOf('```dot'))
  } finally { sync.dispose(); scroller.remove(); window.getSelection()?.removeAllRanges(); vi.unstubAllGlobals() }
})
