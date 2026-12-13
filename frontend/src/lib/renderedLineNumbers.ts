import type { Editor } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import { codeHighlightKey } from './editorCodeHighlight'
import { wysiwygLineSources } from './markdown'
import { glyphRect } from './previewLineNumbers'

type Marker = {
  pos: number
  number: number
  kind: 'source' | 'snippet' | 'block'
  continuation?: boolean
  literal?: boolean
}

type Owner = { documentId: string; revision: number; source: string }

export function renderedLineMarkers(doc: Node, source: string, highlighted: ReadonlySet<Node>): Marker[] {
  const blocks = wysiwygLineSources(source)
  const nodes: { node: Node; pos: number }[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock || node.type.name === 'tableRow' || node.isBlock && node.isAtom) {
      // The editable model can contain empty placeholder paragraphs created by
      // the editor. They have no source line until a Markdown block exists.
      if (node.type.name !== 'paragraph' || node.content.size) nodes.push({ node, pos })
      return false
    }
    return true
  })
  if (!blocks.length && !nodes.length && !source.trim()) return [{ pos: 1, number: 1, kind: 'source' }]
  if (nodes.length !== blocks.length || nodes.some(({ node }, index) => node.type.name !== blocks[index].kind)) return []

  const markers: Marker[] = []
  for (const [index, { node, pos }] of nodes.entries()) {
    const block = blocks[index]
    if (block.code !== undefined) {
      const text = node.textContent
      if (text !== block.code && text !== block.code + '\n') continue
      if (!block.code && !text) {
        markers.push({ pos: pos + 1, number: block.line, kind: 'source' })
        continue
      }
      const local = highlighted.has(node)
      let offset = pos + 1
      for (const [row, line] of block.code.split('\n').entries()) {
        markers.push({
          pos: offset,
          literal: true,
          number: local ? row + 1 : block.line + Number(block.fence ?? false) + row,
          kind: local ? 'snippet' : 'source',
        })
        offset += line.length + 1
      }
    } else if (node.isTextblock) {
      const text = node.textBetween(0, node.content.size, '', '\n')
      const continuations = block.continuation?.(text)
      if (!block.continuation || continuations) markers.push({ pos: pos + 1, number: block.line, kind: 'source' })
      else markers.push({ pos, number: block.line, kind: 'block' })
      for (const { offset, line } of continuations ?? []) {
        markers.push({ pos: pos + 1 + offset, number: line, kind: 'source', continuation: true })
      }
    } else if (block.kind === 'horizontalRule' || block.kind === 'tableRow') {
      markers.push({ pos, number: block.line, kind: 'block' })
    }
    // Visualization atoms have no editable text positions, including when a
    // diagram renderer falls back to literal source inside its own NodeView.
  }
  return markers
}

// Lay out the numbers outside ProseMirror. The gutter never participates in
// editable DOM, selection, clipboard content, or history transactions.
export function observeRenderedLineNumbers(
  editor: Editor, scroller: HTMLElement, overlay: HTMLElement, owner: () => Owner | undefined,
) {
  const range = overlay.ownerDocument.createRange()
  let frame = 0
  let markerOwner: Owner | undefined
  let markerDocument: Node | undefined
  let markerHighlighting: ReadonlySet<Node> | undefined
  let markers: Marker[] = []
  const empty: ReadonlySet<Node> = new Set()
  const paint = () => {
    frame = 0
    if (editor.isDestroyed) return
    const current = owner()
    if (!current) {
      overlay.replaceChildren()
      return
    }
    const view = editor.view
    const { doc } = view.state
    const highlighting = codeHighlightKey.getState(view.state)?.highlightedNodes ?? empty
    if (markerOwner?.documentId !== current.documentId || markerOwner.revision !== current.revision ||
        markerOwner.source !== current.source || markerDocument !== doc || markerHighlighting !== highlighting) {
      markers = renderedLineMarkers(doc, current.source, highlighting)
      markerOwner = current
      markerDocument = doc
      markerHighlighting = highlighting
    }
    const viewport = scroller.getBoundingClientRect()
    if (!viewport.height || !markers.length) {
      overlay.replaceChildren()
      return
    }
    const origin = viewport.top + scroller.clientTop - scroller.scrollTop
    const lineHeight = Number.parseFloat(getComputedStyle(view.dom).lineHeight)
    const yAt = (marker: Marker) => {
      if (marker.kind === 'block') {
        const element = view.nodeDOM(marker.pos)
        if (element instanceof Element) {
          const box = element.getBoundingClientRect()
          return box.top + Math.min(box.height, lineHeight || box.height) / 2
        }
      }
      if (marker.literal) {
        // Resolve through the current highlight decorations. coordsAtPos can
        // choose the preceding line's zero-width break for an indented row.
        const { node, offset } = view.domAtPos(marker.pos, 1)
        if (node instanceof Text && offset < node.length) {
          const glyph = glyphRect(range, { node, offset })
          if (glyph) return (glyph.top + glyph.bottom) / 2
        }
      }
      const box = view.coordsAtPos(marker.pos, 1)
      return (box.top + box.bottom) / 2
    }
    // Geometry is measured only near the viewport. CodeMirror virtualizes its
    // gutter itself, while ProseMirror leaves the full document mounted.
    let first = 0, last = markers.length
    const margin = 80
    while (first < last) {
      const middle = (first + last) >>> 1
      if (yAt(markers[middle]) < viewport.top - margin) first = middle + 1
      else last = middle
    }
    const fragment = overlay.ownerDocument.createDocumentFragment()
    for (let index = first; index < markers.length; index++) {
      const marker = markers[index]
      const y = yAt(marker)
      if (y > viewport.bottom + margin) break
      if (marker.continuation) {
        const prior = view.coordsAtPos(marker.pos, -1)
        // A physical soft break can become a space inside the same row.
        // Only place a second number when its first character begins a row.
        if (y >= prior.top && y <= prior.bottom) continue
      }
      const label = overlay.ownerDocument.createElement('span')
      label.className = `rendered-line-number rendered-line-number-${marker.kind}`
      label.style.top = `${y - origin}px`
      label.textContent = String(marker.number)
      fragment.append(label)
    }
    overlay.replaceChildren(fragment)
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint) }
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
  resize?.observe(scroller)
  resize?.observe(editor.view.dom)
  scroller.addEventListener('scroll', schedule, { passive: true })
  editor.on('transaction', schedule)
  schedule()
  return {
    schedule,
    dispose() {
      cancelAnimationFrame(frame)
      resize?.disconnect()
      scroller.removeEventListener('scroll', schedule)
      editor.off('transaction', schedule)
      overlay.replaceChildren()
    },
  }
}
