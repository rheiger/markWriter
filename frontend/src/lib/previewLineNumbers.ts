import type { PreviewMap, SourceBlock } from './sourceMap'

type TextPoint = { node: Text; offset: number }
type Marker = {
  number: number
  kind: 'source' | 'snippet' | 'block'
  element: HTMLElement
  point?: TextPoint
  previous?: TextPoint | HTMLElement
}

const textBlocks = new Set(['paragraph_open', 'heading_open'])
const blockFallbacks = new Set([...textBlocks, 'list_item_open', 'tr_open', 'hr'])
const inlineGlyph = /[^ \t\r\n\f]/

function lineAt(starts: number[], offset: number): number {
  let left = 0, right = starts.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (starts[middle] <= offset) left = middle + 1
    else right = middle
  }
  return left
}

function literalMarkers(element: HTMLElement, line: number, kind: Marker['kind']): Marker[] {
  const markers: Marker[] = []
  const text = element.textContent ?? ''
  if (!text) return markers
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode() as Text | null
  let offset = 0, row = 0
  for (let start = 0; start < text.length; ) {
    while (node && start >= offset + node.length) {
      offset += node.length
      node = walker.nextNode() as Text | null
    }
    if (!node) break
    markers.push({ element, number: kind === 'snippet' ? ++row : line++, kind, point: { node, offset: start - offset } })
    const newline = text.indexOf('\n', start)
    if (newline < 0) break
    start = newline + 1
  }
  return markers
}

function firstInlinePoint(element: HTMLElement): TextPoint | HTMLElement | undefined {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const visible = node instanceof HTMLElement ? node.matches('img, input, br')
        : node instanceof Text && inlineGlyph.test(node.data)
      return visible ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    },
  })
  const node = walker.nextNode()
  if (node instanceof HTMLElement) return node
  if (node instanceof Text) return { node, offset: node.data.search(inlineGlyph) }
}

function collectMarkers(root: HTMLElement, map: PreviewMap): Marker[] {
  const blocks = new Map<number, HTMLElement>()
  const parts = new Map<number, HTMLElement[]>()
  for (const element of root.querySelectorAll<HTMLElement>('[data-mw-block], [data-mw-text]')) {
    if (element.dataset.mwBlock !== undefined) {
      const block = Number(element.dataset.mwBlock)
      // The fence renderer may place the token's ID on <code> as well.
      if (!blocks.has(block)) blocks.set(block, element)
    }
    if (element.dataset.mwText === undefined) continue
    const segment = map.segments[Number(element.dataset.mwText)]
    if (!segment || !textBlocks.has(map.blocks[segment.block].kind)) continue
    const entry = parts.get(segment.block)
    if (entry) entry.push(element)
    else parts.set(segment.block, [element])
  }
  const markers = new Map<number, Marker>()
  const fallbacks = new Map<number, Marker>()
  const fenceLines = new Set<number>()
  const addText = (block: SourceBlock, firstLine: number) => {
    let prior: { line: number; point: TextPoint } | undefined
    for (const element of parts.get(block.id) ?? []) {
      const segment = map.segments[Number(element.dataset.mwText)]
      const node = element.firstChild
      if (!(node instanceof Text) || node.data !== segment.text) continue
      for (let start = 0; start < segment.starts.length; ) {
        const line = lineAt(map.lineStarts, segment.starts[start])
        let end = start + 1
        while (end < segment.starts.length && segment.starts[end] < (map.lineStarts[line] ?? Infinity)) end++
        const text = segment.text.slice(start, end)
        const first = text.search(inlineGlyph)
        if (first >= 0) {
          if (!markers.has(line)) {
            let previous: Marker['previous']
            if (prior && prior.line < line) previous = prior.point
            // An image or other unmapped inline can own the dashed first row.
            // Use its layout to tell when a following source line shares that row.
            else if (!prior && line > firstLine && !markers.has(firstLine)) {
              const fallback = fallbacks.get(firstLine)
              if (fallback) {
                previous = firstInlinePoint(fallback.element)
                if (previous && !(previous instanceof HTMLElement) && previous.node === node && previous.offset === start + first) {
                  // The block starts with invisible markup, so its first glyph already owns this exact source line.
                  fallbacks.delete(firstLine)
                  previous = undefined
                }
              }
            }
            markers.set(line, { element, number: line, kind: 'source', point: { node, offset: start + first }, previous })
          }
          const last = text.replace(/[ \t\r\n\f]+$/, '').length - 1
          prior = { line, point: { node, offset: start + last } }
        }
        start = end
      }
    }
  }

  for (const block of map.blocks) {
    const element = blocks.get(block.id)
    const line = lineAt(map.lineStarts, block.from)
    if (element && blockFallbacks.has(block.kind)) fallbacks.set(line, { number: line, kind: 'block', element })
    if (textBlocks.has(block.kind)) addText(block, line)
    if (!element) continue
    if (block.kind === 'fence' || block.kind === 'code_block') {
      fenceLines.add(line)
      const fallback = element.querySelector<HTMLElement>(':scope > [data-type] > [data-preview-fence-fallback]')
      const code = fallback ?? element.querySelector<HTMLElement>(':scope > pre > code')
      // Rendered visualizations and pending jobs have no physical text rows.
      if (!code) continue
      const kind = fallback ? 'block' : code.querySelector('[class^="hljs-"]') ? 'snippet'
        : code.querySelector('[data-mw-text]') ? 'source' : 'block'
      const start = line + Number(block.kind === 'fence')
      const rows = literalMarkers(code, start, kind)
      if (rows.length) rows.forEach((marker, row) => markers.set(start + row, marker))
      else markers.set(line, { number: line, kind: 'block', element: code.closest('pre') ?? code })
    }
  }
  for (const [line, marker] of fallbacks) {
    if (!markers.has(line) && !fenceLines.has(line)) markers.set(line, marker)
  }
  return Array.from(markers).sort(([a], [b]) => a - b).map(([, marker]) => marker)
}

export function glyphRect(range: Range, { node, offset }: TextPoint): DOMRect | undefined {
  // A mapped offset may be the second UTF-16 unit of a surrogate pair.
  const unit = node.data.charCodeAt(offset), previous = node.data.charCodeAt(offset - 1)
  if (unit >= 0xdc00 && unit <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff) offset--
  range.setStart(node, offset)
  range.setEnd(node, offset + ((node.data.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1))
  // WebKitGTK may return a zero-width box at the end of the previous
  // line before the actual glyph. Keep indentation on its first visual row.
  const boxes = Array.from(range.getClientRects())
  const rect = boxes.find(box => box.width > 0 && box.height > 0)
  if (rect) return rect
  // A blank line has no ink. Prefer its start caret over the break's boxes.
  range.collapse(true)
  return Array.from(range.getClientRects()).find(box => box.height > 0)
    ?? boxes.reverse().find(box => box.height > 0)
}

export function observePreviewLineNumbers(
  root: HTMLElement, scroller: HTMLElement, overlay: HTMLElement, getMap: () => PreviewMap | undefined,
) {
  const document = root.ownerDocument
  const range = document.createRange()
  let frame = 0
  let cachedMap: PreviewMap | undefined
  let markers: Marker[] = []
  const paint = () => {
    frame = 0
    const map = getMap()
    if (!map) {
      overlay.replaceChildren()
      return
    }
    if (map !== cachedMap) {
      markers = collectMarkers(root, map)
      cachedMap = map
    }
    const viewport = scroller.getBoundingClientRect()
    if (!viewport.height || !markers.length) {
      overlay.replaceChildren()
      return
    }
    const origin = viewport.top + scroller.clientTop - scroller.scrollTop
    const yAt = (marker: Marker) => {
      const glyph = marker.point && glyphRect(range, marker.point)
      if (glyph) return (glyph.top + glyph.bottom) / 2
      const { top, height } = marker.element.getBoundingClientRect()
      const lineHeight = Number.parseFloat(getComputedStyle(marker.element).lineHeight)
      return top + Math.min(height, lineHeight || height) / 2
    }
    let first = 0, end = markers.length
    const margin = 80
    while (first < end) {
      const middle = (first + end) >>> 1
      if (yAt(markers[middle]) < viewport.top - margin) first = middle + 1
      else end = middle
    }
    const fragment = document.createDocumentFragment()
    for (let index = first; index < markers.length; index++) {
      const marker = markers[index]
      const y = yAt(marker)
      if (y > viewport.bottom + margin) break
      const previous = marker.previous
      // Inline atoms may be much shorter than the glyphs on their row.
      if (previous instanceof HTMLElement) {
        const prior = previous.getBoundingClientRect()
        const glyph = marker.point && glyphRect(range, marker.point)
        if (prior.height && glyph && prior.top < glyph.bottom && glyph.top < prior.bottom) continue
      } else if (previous) {
        const prior = glyphRect(range, previous)
        // A soft break can collapse inside the last wrapped row of a preceding physical line.
        if (prior && y >= prior.top && y <= prior.bottom) continue
      }
      const label = document.createElement('span')
      label.className = `rendered-line-number rendered-line-number-${marker.kind}`
      label.style.top = `${y - origin}px`
      label.textContent = String(marker.number)
      fragment.append(label)
    }
    overlay.replaceChildren(fragment)
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint) }
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
  resize?.observe(root)
  resize?.observe(scroller)
  const mutation = new MutationObserver(() => { cachedMap = undefined; schedule() })
  mutation.observe(root, { childList: true, subtree: true, characterData: true })
  scroller.addEventListener('scroll', schedule, { passive: true })
  root.addEventListener('load', schedule, true)
  document.fonts?.addEventListener('loadingdone', schedule)
  schedule()
  return {
    schedule,
    dispose() {
      cancelAnimationFrame(frame)
      resize?.disconnect()
      mutation.disconnect()
      scroller.removeEventListener('scroll', schedule)
      root.removeEventListener('load', schedule, true)
      document.fonts?.removeEventListener('loadingdone', schedule)
      overlay.replaceChildren()
    },
  }
}
