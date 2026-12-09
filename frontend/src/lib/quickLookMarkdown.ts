import MarkdownIt from 'markdown-it'

// Finder gets a static document. Source labels anchor to the first row of
// each physical line, so wrapping and Finder pane resizing need no script.
export const FINDER_NUMBERED_LINES = 4096
const labelLayer = (line: number) => 2 * (FINDER_NUMBERED_LINES + 1 - line)

function finderLineLabel(line: number, kind: 'source' | 'block', soft = false) {
  return `<span aria-hidden="true"${soft ? ' class="ql-soft-start"' : ''} data-ql-kind="${kind}" data-ql-line="${line}" style="z-index:${labelLayer(line)}"></span>`
}

// Isolated from the editor parser: destinations and document HTML stay inert.
const markdown = new MarkdownIt({ html: false, linkify: false })
markdown.renderer.rules.link_open = () => '<span class="markdown-link">'
markdown.renderer.rules.link_close = () => '</span>'
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content)
markdown.renderer.rules.finder_label = (tokens, index) => tokens[index].content
markdown.renderer.rules.fence = markdown.renderer.rules.code_block = (tokens, index, _options, env) => {
  const token = tokens[index]
  const language = token.info.trim().split(/\s+/)[0].slice(0, 64).toLowerCase()
  const attribute = language ? ` data-language="${markdown.utils.escapeHtml(language)}"` : ''
  const line = env?.numbered && token.map && token.map[0] < FINDER_NUMBERED_LINES ? ` data-ql-start="${token.map[0] + (token.type === 'fence' ? 2 : 1)}"` : ''
  return `<pre${line}><code${attribute}>${markdown.utils.escapeHtml(token.content)}</code></pre>\n`
}

markdown.core.ruler.after('inline', 'finder_source_lines', state => {
  if (!state.env?.numbered) return
  const label = (line: number, kind: 'source' | 'block', soft = false) => {
    const marker = new state.Token('finder_label', '', 0)
    marker.content = finderLineLabel(line, kind, soft)
    return marker
  }
  let tableRow: number | undefined
  for (const token of state.tokens) {
    if (token.type === 'tr_open' && token.map) tableRow = token.map[0] + 1
    if (token.type === 'tr_close') tableRow = undefined
    if (token.type !== 'inline' || !token.children) continue
    if (tableRow !== undefined) {
      if (tableRow <= FINDER_NUMBERED_LINES) token.children.unshift(label(tableRow, 'block'))
      tableRow = undefined
      continue
    }
    if (!token.map) continue
    const first = token.map[0] + 1
    if (first > FINDER_NUMBERED_LINES) continue
    const isBreak = (kind: string) => kind === 'softbreak' || kind === 'hardbreak'
    const breaks = token.children.filter(child => isBreak(child.type)).length
    // Multiline inline code and destinations can consume physical newlines.
    // A block marker is honest where a per-line origin cannot be recovered.
    const exact = breaks === token.content.split('\n').length - 1
    let line = first
    const children = [label(first, exact && token.children[0]?.type !== 'image' ? 'source' : 'block')]
    for (const child of token.children) {
      if (!exact || !isBreak(child.type) || line >= FINDER_NUMBERED_LINES) {
        children.push(child)
        continue
      }
      if (child.type === 'softbreak') {
        // A soft break may collapse to a space. Mask the next label only when
        // it shares this last visual row. Earlier labels paint above the mask.
        const tail = new state.Token('finder_label', '', 0)
        tail.content = `<span aria-hidden="true" class="ql-line-end" style="z-index:${labelLayer(line) - 1}"></span>`
        children.push(tail)
      }
      children.push(child, label(++line, 'source', child.type === 'softbreak'))
    }
    token.children = children
  }
})

export function renderQuickLookMarkdown(source: string, numbered = false): string {
  return markdown.render(source, { numbered })
}

// Absolute inline boxes placed before a word may stay on its previous row
// after the word wraps. Attach the label to the first visible grapheme.
export function anchorFinderSoftBreaks(doc: Document) {
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  for (const marker of doc.querySelectorAll('.ql-soft-start')) {
    const block = marker.closest('p,li,h1,h2,h3,h4,h5,h6,th,td')
    if (!block) continue
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
    walker.currentNode = marker
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element && node.matches('[data-ql-line],br,.ql-line-end')) break
      if (!(node instanceof Text)) continue
      const first = node.data.search(/[^ \t\n\r\f]/)
      if (first < 0) continue
      const glyph = graphemes.segment(node.data).containing(first)
      if (glyph) node.splitText(glyph.index + glyph.segment.length).before(marker)
      break
    }
  }
}
