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

it('keeps exact CRLF navigation through a detected C++ span and a separate fence block fallback', () => {
  const source = [
    '```', '#include <iostream>', '#include <vector>', 'int main() {', '  std::vector<int> values{1, 2};',
    '  std::cout << values.front();', '}', '```',
  ].join('\r\n')
  const map = renderMappedMarkdown(source, { documentId: 'A', revision: 1, generation: 1 })
  const root = document.createElement('div')
  root.innerHTML = map.html
  const member = [...root.querySelectorAll('.hljs-built_in')].find(element => element.textContent === 'front')!
  expect(member).toBeDefined()
  expect(previewPoint(root, map, member.firstChild!, 2, 1)).toEqual({ position: source.indexOf('front') + 2, exact: true })
  expect(previewPoint(root, map, root.querySelector('pre')!, 0, 1)).toEqual({ position: 0, exact: false })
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
