import MarkdownIt from 'markdown-it'

// Finder gets a static document. Source labels anchor to the first row of
// each physical line, so wrapping and Finder pane resizing need no script.
export function finderLineLabel(line: number, kind: 'source' | 'snippet' | 'block') {
  return `<span aria-hidden="true" data-ql-kind="${kind}" data-ql-line="${line}"></span>`
}

// Isolated from the editor parser: destinations and document HTML stay inert.
const markdown = new MarkdownIt({ html: false, linkify: false })
markdown.renderer.rules.link_open = () => '<span class="markdown-link">'
markdown.renderer.rules.link_close = () => '</span>'
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content)
markdown.renderer.rules.finder_label = (tokens, index) => tokens[index].content
markdown.renderer.rules.softbreak = (_tokens, _index, _options, env) => env?.numbered ? '<br>' : '\n'
markdown.renderer.rules.hardbreak = (_tokens, _index, _options, env) => env?.numbered ? '<br>' : '<br>\n'
markdown.renderer.rules.fence = markdown.renderer.rules.code_block = (tokens, index, _options, env) => {
  const token = tokens[index]
  const language = token.info.trim().split(/\s+/)[0].slice(0, 64).toLowerCase()
  const attribute = language ? ` data-language="${markdown.utils.escapeHtml(language)}"` : ''
  const line = env?.numbered && token.map ? ` data-ql-start="${token.map[0] + (token.type === 'fence' ? 2 : 1)}"` : ''
  return `<pre${line}><code${attribute}>${markdown.utils.escapeHtml(token.content)}</code></pre>\n`
}

markdown.core.ruler.after('inline', 'finder_source_lines', state => {
  if (!state.env?.numbered) return
  const label = (line: number, kind: 'source' | 'block') => {
    const marker = new state.Token('finder_label', '', 0)
    marker.content = finderLineLabel(line, kind)
    return marker
  }
  let tableRow: number | undefined
  for (const token of state.tokens) {
    if (token.type === 'tr_open' && token.map) tableRow = token.map[0] + 1
    if (token.type === 'tr_close') tableRow = undefined
    if (token.type !== 'inline' || !token.children) continue
    if (tableRow !== undefined) {
      token.children.unshift(label(tableRow, 'block'))
      tableRow = undefined
      continue
    }
    if (!token.map) continue
    const first = token.map[0] + 1
    const isBreak = (kind: string) => kind === 'softbreak' || kind === 'hardbreak'
    const breaks = token.children.filter(child => isBreak(child.type)).length
    // Multiline inline code and destinations can consume physical newlines.
    // A block marker is honest where a per-line origin cannot be recovered.
    const exact = breaks === token.content.split('\n').length - 1
    let line = first
    token.children = [label(first, exact && token.children[0]?.type !== 'image' ? 'source' : 'block'),
      ...token.children.flatMap(child => exact && isBreak(child.type) ? [child, label(++line, 'source')] : [child])]
  }
})

export function renderQuickLookMarkdown(source: string, numbered = false): string {
  return markdown.render(source, { numbered })
}
