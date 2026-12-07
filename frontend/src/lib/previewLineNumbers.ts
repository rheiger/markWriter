import type { PreviewMap, SourceBlock } from './sourceMap'

type TextPoint = { node: Text; offset: number }
type Marker = {
  number: number
  kind: 'source' | 'snippet' | 'block'
  element: HTMLElement
  point?: TextPoint
  previous?: TextPoint
}

const textBlocks = new Set(['paragraph_open', 'heading_open'])
const blockFallbacks = new Set([...textBlocks, 'list_item_open', 'tr_open', 'hr'])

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
  const addText = (block: SourceBlock) => {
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
        const first = text.search(/[^ \t\r\n\f]/)
        if (first >= 0) {
          if (!markers.has(line)) markers.set(line, {
            element, number: line, kind: 'source', point: { node, offset: start + first },
            previous: prior && prior.line < line ? prior.point : undefined,
          })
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
    if (textBlocks.has(block.kind)) addText(block)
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
    } else if (blockFallbacks.has(block.kind)) {
      fallbacks.set(line, { number: line, kind: 'block', element })
    }
  }
  for (const [line, marker] of fallbacks) {
    if (!markers.has(line) && !fenceLines.has(line)) markers.set(line, marker)
  }
  return Array.from(markers).sort(([a], [b]) => a - b).map(([, marker]) => marker)
}

function glyphRect(range: Range, { node, offset }: TextPoint): DOMRect | undefined {
  // A mapped offset may be the second UTF-16 unit of a surrogate pair.
  const unit = node.data.charCodeAt(offset), previous = node.data.charCodeAt(offset - 1)
  if (unit >= 0xdc00 && unit <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff) offset--
  range.setStart(node, offset)
  range.setEnd(node, offset + ((node.data.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1))
  const rect = Array.from(range.getClientRects()).find(box => box.height > 0)
  if (rect) return rect
  range.collapse(true)
  return Array.from(range.getClientRects()).find(box => box.height > 0)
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
      const prior = marker.previous && glyphRect(range, marker.previous)
      // An HTML soft break can collapse inside a visual row, including the
      // last wrapped row of a preceding physical line.
      if (prior && y >= prior.top && y <= prior.bottom) continue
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
