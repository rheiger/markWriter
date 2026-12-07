import MarkdownIt from 'markdown-it'
import markdownItIns from 'markdown-it-ins'
// @ts-expect-error plugin has no bundled declarations
import taskLists from 'markdown-it-task-lists'
import TurndownService from 'turndown'
// @ts-expect-error plugin has no bundled declarations
import { gfm } from 'turndown-plugin-gfm'
import { mapTokenPositions, mapTokens, type MapOwner, type PreviewMap, type TextSegment } from './sourceMap'
import { createCodeHighlighter, highlightedHtml, SQL_FALLBACK_NOTICE, TOML_FALLBACK_NOTICE } from './codeHighlight'

const markdown = new MarkdownIt({ html: false, linkify: true })
markdown.use(markdownItIns).use(taskLists)
// GFM table cells use <br> for line breaks; allow only this exact safe HTML form.
markdown.inline.ruler.before('escape', 'table_break', (state, silent) => {
  const match = /^<br\s*\/?>(?!>)/i.exec(state.src.slice(state.pos))
  if (!match) return false
  if (!silent) state.push('hardbreak', 'br', 0)
  state.pos += match[0].length
  return true
})
const opaqueFences = new Set(['dot', 'dbml', 'math', 'plantuml'])
const sourceLines = (source: string) => source.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []
const withoutLastNewline = (text: string) => text.replace(/(?:\r\n|\r|\n)$/, '')
type MarkdownToken = ReturnType<typeof markdown.parse>[number]

function isClosingFence(line: string, opener: string) {
  const marker = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1]
  return !!marker && marker[0] === opener[0] && marker.length >= opener.length
}

// Markdown-it ranges own whole lines. Keep their line endings and trailing
// blank lines outside editable block text so a local replacement preserves them.
export function wysiwygSourceBlocks(source: string) {
  const lines = sourceLines(source)
  const starts = [0]
  for (const line of lines) starts.push(starts[starts.length - 1] + line.length)
  const blocks: { from: number; to: number; unclosedFence?: string }[] = []
  for (const token of markdown.parse(source, {})) {
    if (token.level || token.type === 'inline' || token.nesting === -1 || !token.map) continue
    const [first, last] = token.map
    const unclosedFence = token.type === 'fence' && last === lines.length &&
      (last === first + 1 || !isClosingFence(withoutLastNewline(lines[last - 1]), token.markup))
      ? token.markup : undefined
    let end = last
    if (!unclosedFence) while (end > first + 1 && !lines[end - 1].trim()) end--
    blocks.push({ from: starts[first], to: starts[end - 1] + withoutLastNewline(lines[end - 1]).length, unclosedFence })
  }
  return blocks
}

// A source splice must represent the same Markdown as the rendered edit in
// context, including definition references, block boundaries and inline marks.
export function wysiwygSemanticHtml(source: string) {
  const tokens = markdown.parse(source, {})
  for (const token of tokens) {
    for (const child of token.children ?? []) {
      // Tiptap parses a soft break as a prose space. Hard breaks still
      // produce a distinct node, and code text keeps its own whitespace.
      if (child.type === 'softbreak') {
        child.type = 'text'
        child.content = ' '
      } else if (child.type === 'text') child.content = child.content.replace(/[ \t]+/g, ' ')
    }
  }
  return markdown.renderer.render(tokens, markdown.options, {})
}

export function wysiwygInlinePositions(source: string, leaf: number, leafCount: number, renderedText: string) {
  const tokens = markdown.parse(source, {})
  const inlines = tokens.filter(token => token.type === 'inline')
  const inline = inlines[leaf]
  if (!inline || inlines.length !== leafCount) return undefined
  const { segments } = mapTokenPositions(source, tokens, text => markdown.utils.unescapeAll(text))
  return mappedInlinePositions(source, inline, segments, renderedText)
}

function mappedInlinePositions(source: string, inline: MarkdownToken, segments: TextSegment[], renderedText: string) {
  const positions: { from: number; to: number }[] = []
  const collapsedSpaces: { first: number; last: number; from: number }[] = []
  const whitespace = /[ \t\r\n\f]+/y
  let offset = 0
  for (const child of inline.children ?? []) {
    if (child.type === 'softbreak' || child.type === 'hardbreak') {
      if (renderedText[offset++] !== (child.type === 'softbreak' ? ' ' : '\n')) return undefined
      positions.push({ from: -1, to: -1 })
    } else if (child.type === 'text' || child.type === 'code_inline') {
      const id = child.meta?.navigationText
      const segment = typeof id === 'number' ? segments[id] : undefined
      if (!segment || segment.text !== child.content) {
        if (child.content) return undefined
        continue
      }
      const chunks = child.type === 'code_inline' ? /[\s\S]/g : /[ \t\r\n\f]+|[\s\S]/g
      for (const match of segment.text.matchAll(chunks)) {
        const start = match.index, raw = match[0], end = start + raw.length
        const from = segment.starts[start], to = segment.ends[end - 1]
        if (!Number.isInteger(from) || !Number.isInteger(to)) return undefined
        if (child.type === 'text' && /^[ \t\r\n\f]+$/.test(raw)) {
          whitespace.lastIndex = offset
          const renderedRun = whitespace.exec(renderedText)?.[0]
          if (!renderedRun || renderedRun.length > raw.length) return undefined
          if (renderedRun === raw) {
            for (let i = start; i < end; i++) positions.push({ from: segment.starts[i], to: segment.ends[i] })
          } else {
            if (/^ +$/.test(renderedRun) && /^ +$/.test(source.slice(from, to))) {
              collapsedSpaces.push({ first: offset, last: offset + renderedRun.length, from })
            }
            // Reopened prose collapses whitespace, but recent edits can still
            // contain it literally. A partially collapsed run maps only at its edges.
            for (let i = 0; i < renderedRun.length; i++) {
              positions.push({ from: i === 0 ? from : -1, to: i === renderedRun.length - 1 ? to : -1 })
            }
          }
          offset += renderedRun.length
        } else {
          if (renderedText[offset++] !== raw) return undefined
          positions.push({ from, to })
        }
      }
    } else if (!child.nesting && child.type !== 'html_inline') return undefined
  }
  if (offset < renderedText.length) {
    // A live editor can retain just-typed trailing whitespace that the parser
    // omits. Match it at the end of the source line so the next keystroke
    // advances past those bytes instead of leaving them behind as padding.
    const trailing = renderedText.slice(offset)
    const end = positions.at(-1)?.to
    if (end === undefined || end < 0 || !/^[ \t]+$/.test(trailing)) return undefined
    const rawTrailing = /^[ \t]*(?=[\r\n]|$)/.exec(source.slice(end))?.[0]
    if (!rawTrailing?.startsWith(trailing)) return undefined
    for (let i = 0; i < trailing.length; i++) positions.push({ from: end + i, to: end + i + 1 })
  }
  return { positions, collapsedSpaces }
}

interface WysiwygLineSource {
  kind: string
  line: number
  code?: string
  fence?: boolean
  continuation?: (text: string) => { offset: number; line: number }[] | undefined
}

// Use the same parser line ranges and exact character projection that protect
// rendered edits. The editor can omit a physical line when parsing collapses
// its break. No serialized editor state or text search determines its origin.
export function wysiwygLineSources(source: string): WysiwygLineSource[] {
  const tokens = markdown.parse(source, {})
  const starts = [0]
  for (const newline of source.matchAll(/\r\n?|\n/g)) starts.push(newline.index + newline[0].length)
  let segments: TextSegment[] | undefined
  const result: WysiwygLineSource[] = []
  for (const [index, token] of tokens.entries()) {
    if (!token.map) continue
    const [start, end] = token.map
    const line = start + 1
    switch (token.type) {
      case 'paragraph_open':
      case 'heading_open': {
        const block: WysiwygLineSource = { kind: token.type === 'paragraph_open' ? 'paragraph' : 'heading', line }
        if (end > start + 1 && tokens[index + 1]?.type === 'inline') {
          const inline = tokens[index + 1]
          block.continuation = text => {
            segments ??= mapTokenPositions(source, tokens, value => markdown.utils.unescapeAll(value)).segments
            const positions = mappedInlinePositions(source, inline, segments, text)?.positions
            if (!positions) return undefined
            const lines = []
            let current = start
            for (const [offset, position] of positions.entries()) {
              if (position.from < (starts[current + 1] ?? Infinity)) continue
              while (position.from >= (starts[current + 1] ?? Infinity)) current++
              lines.push({ offset, line: current + 1 })
            }
            return lines
          }
        }
        result.push(block)
        break
      }
      case 'tr_open':
        result.push({ kind: 'tableRow', line })
        break
      case 'hr':
        result.push({ kind: 'horizontalRule', line })
        break
      case 'code_block':
        result.push({ kind: 'codeBlock', line, code: withoutLastNewline(token.content) })
        break
      case 'fence': {
        const info = token.info.trim()
        const kind = info === 'graphviz' ? 'dot' : opaqueFences.has(info) || info === 'mermaid' ? info : 'codeBlock'
        result.push(kind === 'codeBlock' ? { kind, line, code: withoutLastNewline(token.content), fence: true } : { kind, line })
        break
      }
    }
  }
  return result
}

function enclosingContainer(tokens: MarkdownToken[], index: number) {
  const map = tokens[index].map
  if (!map || !tokens[index].level) return undefined
  for (let previous = index - 1; previous >= 0; previous--) {
    const token = tokens[previous]
    if (token.level || token.nesting !== 1 || !token.map) continue
    return token.map[1] >= map[1] ? token.map : undefined
  }
}

const fence = markdown.renderer.rules.fence!
markdown.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const token = tokens[index]
  const notation = token.info.trim()
  const type = notation === 'graphviz' ? 'dot' : notation
  if (opaqueFences.has(type)) {
    const lines = typeof env?.source === 'string' ? (env.sourceLines ??= sourceLines(env.source)) as string[] : []
    const raw = token.map ? withoutLastNewline(lines.slice(...token.map).join('')) : ''
    let metadata: string | { raw: string; container?: string } = raw.startsWith(token.markup) ? raw : ''
    if (type === 'dbml' && env?.retainDbmlSource) {
      metadata = { raw }
      const container = enclosingContainer(tokens, index)
      if (container) {
        const retained = (env.dbmlContainers ??= new Set<number>()) as Set<number>
        if (!retained.has(container[0])) {
          retained.add(container[0])
          metadata.container = withoutLastNewline(lines.slice(...container).join(''))
        }
      }
    }
    const escape = markdown.utils.escapeHtml
    return `<div data-type="${type}" data-notation="${notation}" data-chart="${escape(token.content)}" data-source-fence="${escape(JSON.stringify(metadata))}">${escape(token.content)}</div>\n`
  }
  const highlight = env?.highlightCode as ReturnType<typeof createCodeHighlighter> | undefined
  if (notation !== 'mermaid') {
    let fallback: 'sql' | 'toml' | undefined
    const html = fence(tokens, index, { ...options, highlight: highlight ? (code, language) => {
      const result = highlight(code, language)
      if (result.fallback) fallback = result.language === 'toml' ? 'toml' : 'sql'
      return highlightedHtml(code, result)
    } : null }, env, renderer)
    if (!fallback) return html
    const notice = fallback === 'toml' ? TOML_FALLBACK_NOTICE : SQL_FALLBACK_NOTICE
    return html.replace('<pre>', `<pre data-${fallback}-fallback="${notice}" title="${notice}" aria-description="${notice}">`)
  }
  const source = markdown.utils.escapeHtml(token.content)
  return `<div data-type="mermaid" data-chart="${source}">${source}</div>\n`
}

markdown.renderer.rules.code_block = (tokens, index, _options, env) => {
  const code = tokens[index].content
  const highlight = env?.highlightCode as ReturnType<typeof createCodeHighlighter> | undefined
  const origin = env?.retainCodeOrigin ? ' data-mw-indented-code="true"' : ''
  return `<pre${origin}><code>${highlight ? highlightedHtml(code, highlight(code, '', 'indented')) : markdown.utils.escapeHtml(code)}</code></pre>\n`
}
export function renderMarkdownHtml(source: string, highlighting = true, detectUnlabeledCodeFences = true): string {
  return markdown.render(source, { source, highlightCode: createCodeHighlighter(highlighting, 'rendered', detectUnlabeledCodeFences) })
}

// Mapping is opt-in and never used by export or the editable document codec.
const mappedRenderer = new MarkdownIt().renderer
Object.assign(mappedRenderer.rules, markdown.renderer.rules)
// Preview interaction navigates source. An active href reserves native drags for URLs
// even with draggable=false; retain the destination as a tooltip, with selectable labels.
mappedRenderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  const token = tokens[index], destination = token.attrGet('href')
  if (destination) token.attrSet('title', token.attrGet('title') ? `${token.attrGet('title')} (${destination})` : destination)
  token.attrs = token.attrs?.filter(([name]) => name !== 'href') ?? null
  return renderer.renderToken(tokens, index, options)
}
for (const type of ['text', 'code_inline']) {
  const original = markdown.renderer.rules[type]
  mappedRenderer.rules[type] = (tokens, index, options, env, renderer) => {
    const token = tokens[index]
    const text = markdown.utils.escapeHtml(token.content)
    const body = token.meta?.navigationText === undefined ? text : `<span data-mw-text="${token.meta.navigationText}">${text}</span>`
    return type === 'code_inline' ? `<code${renderer.renderAttrs(token)}>${body}</code>` : token.meta?.navigationText === undefined ? original(tokens, index, options, env, renderer) : body
  }
}
for (const type of ['fence', 'code_block']) {
  const original = markdown.renderer.rules[type]!
  mappedRenderer.rules[type] = (tokens, index, options, env, renderer) => {
    let body = original(tokens, index, options, env, renderer)
    const segment = tokens[index].meta?.navigationText
    if (segment !== undefined) body = body.replace(/(<code[^>]*>)([\s\S]*?)(\n?<\/code>)/, `$1<span data-mw-text="${segment}">$2</span>$3`)
    return `<div data-mw-block="${tokens[index].meta?.navigationBlock}">${body}</div>`
  }
}
export function renderMappedMarkdown(source: string, owner: MapOwner, highlighting = true, detectUnlabeledCodeFences = true): PreviewMap {
  const env = { source, highlightCode: createCodeHighlighter(highlighting, 'rendered', detectUnlabeledCodeFences) }
  const tokens = markdown.parse(source, env)
  const map = mapTokens(source, tokens, owner, text => markdown.utils.unescapeAll(text))
  map.html = mappedRenderer.render(tokens, markdown.options, env)
  return map
}

// Keep every existing source byte and require an independent top-level fence.
export function appendDbmlFence(source: string, dbml: string) {
  if (source.length > 512 * 1024) throw new Error('This document is too large for SQL import. Import into a new document instead.')
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const chart = dbml.replace(/\r\n?/g, '\n').replace(/\n+$/, '') + '\n'
  let fenceLength = 3
  for (const run of chart.matchAll(/`+/g)) fenceLength = Math.max(fenceLength, run[0].length + 1)
  const fence = '`'.repeat(fenceLength)
  // Two newlines also work when a trailing CR joins the first inserted LF.
  const separator = source ? newline + newline : ''
  const raw = fence + 'dbml' + newline + chart.replace(/\n/g, newline) + fence
  const addition = separator + raw + newline
  const last = markdown.parse(source + addition, {}).at(-1)
  if (last?.type !== 'fence' || last.level !== 0 || last.info !== 'dbml' ||
      last.markup !== fence || last.content !== chart || !last.map ||
      sourceLines(source + addition).slice(...last.map).join('') !== raw + newline) {
    throw new Error('Close the unfinished Markdown block at the end of the document, then try again.')
  }
  return { addition, raw, chart }
}

export function toWysiwygHtml(source: string): string {
  const doc = new DOMParser().parseFromString(markdown.render(source, { source, retainDbmlSource: true, retainCodeOrigin: true }), 'text/html')
  doc.querySelectorAll('ins').forEach(node => {
    const underline = doc.createElement('u')
    underline.append(...Array.from(node.childNodes))
    node.replaceWith(underline)
  })
  doc.querySelectorAll('li.task-list-item').forEach(item => {
    const checkbox = item.querySelector<HTMLInputElement>('input[type="checkbox"]')
    item.setAttribute('data-type', 'taskItem')
    item.setAttribute('data-checked', String(checkbox?.checked ?? false))
    item.parentElement?.setAttribute('data-type', 'taskList')
    checkbox?.remove()
  })
  return doc.body.innerHTML
}

export function ordinaryCodeBlocks(source: string, limit: number) {
  const blocks: { indented: boolean; text: string }[] = []
  for (const token of markdown.parse(source, {})) {
    const notation = token.info.trim()
    if (token.type === 'code_block' || token.type === 'fence' &&
      !opaqueFences.has(notation) && notation !== 'mermaid' && notation !== 'graphviz') {
      blocks.push({ indented: token.type === 'code_block', text: token.content })
      if (blocks.length === limit) break
    }
  }
  return blocks
}

function embeddedFence(node: HTMLElement): string {
  const chart = node.getAttribute('data-chart') ?? ''
  const type = node.getAttribute('data-type')
  const notation = type === 'math' || type === 'dbml' || type === 'plantuml' ? type : node.getAttribute('data-notation') === 'graphviz' ? 'graphviz' : 'dot'
  const raw = node.getAttribute('data-source-fence')
  if (raw) {
    try {
      const sourceFence = JSON.parse(raw)
      if (typeof sourceFence === 'string' && sourceFence) {
        const tokens = markdown.parse(sourceFence, {}), token = tokens[0]
        // Reuse only a complete, semantically matching fence. Unmatched or stale
        // pasted metadata must not swallow subsequently inserted rendered prose.
        if (tokens.length === 1 && token.type === 'fence' && token.info.trim() === notation && token.content === chart &&
          isClosingFence(sourceFence.split(/\r\n?|\n/).at(-1) ?? '', token.markup)) return `\n\n${sourceFence}\n\n`
      }
    } catch { /* Invalid metadata falls back to a safely closed source fence. */ }
  }
  let size = 3
  for (const match of chart.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1)
  const fence = '`'.repeat(size)
  return `\n\n${fence}${notation}\n${chart.replace(/\n$/, '')}\n${fence}\n\n`
}
function mermaidFence(node: HTMLElement): string {
  const chart = node.getAttribute('data-chart') ?? node.textContent ?? ''
  // Pick a fence longer than any run in the source.
  let size = 3
  for (const match of chart.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1)
  const fence = '`'.repeat(size)
  return `\n\n${fence}mermaid\n${chart.replace(/\n$/, '')}\n${fence}\n\n`
}

function inlineCode(text: string, tableCell = false): string {
  // CommonMark turns line endings into spaces in a code span. Padding protects
  // edge backticks and compensates for the one-space trim on both edges.
  const normalized = text.replace(/\r\n?|\n/g, ' ')
  // GFM consumes one backslash before every table pipe, including inside code.
  const content = tableCell ? normalized.replace(/\|/g, '\\|') : normalized
  if (!content) return ''
  const runs = new Set((content.match(/`+/g) ?? []).map(run => run.length))
  let size = 1
  while (runs.has(size)) size++
  const fence = '`'.repeat(size)
  const pad = content.startsWith('`') || content.endsWith('`') ||
    (content.startsWith(' ') && content.endsWith(' ') && /[^ ]/.test(content)) ? ' ' : ''
  return `${fence}${pad}${content}${pad}${fence}`
}

const turndown = new TurndownService({
  headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', preformattedCode: true,
  // Atom nodes serialize as empty elements; Turndown checks blankness before custom rules.
  blankReplacement: (_content, node) => {
    const element = node as HTMLElement
    if (opaqueFences.has(element.getAttribute?.('data-type') ?? '')) return embeddedFence(element)
    if (element.getAttribute?.('data-type') === 'mermaid') return mermaidFence(element)
    return (node as HTMLElement & { isBlock: boolean }).isBlock ? '\n\n' : ''
  },
})
// Extensions use ++ and ~~ delimiters. Literal text must never become those marks on reopen.
const escapeText = turndown.escape.bind(turndown)
turndown.escape = text => escapeText(text).replace(/(\\*)([+~])/g, (_match, slashes: string, char: string) => slashes + (slashes.length % 2 ? '' : '\\') + char)
export function escapeWysiwygText(text: string) { return turndown.escape(text) }
turndown.use(gfm)
turndown.addRule('inlineCode', {
  filter: node => node.nodeName === 'CODE' && node.parentElement?.nodeName !== 'PRE',
  replacement: (_content, node) => inlineCode(node.textContent ?? '', !!(node as HTMLElement).closest('[data-mw-table-cell]')),
})
turndown.addRule('embeddedFence', { filter: node => opaqueFences.has(node.getAttribute('data-type') ?? ''), replacement: (_content, node) => embeddedFence(node as HTMLElement) })
turndown.addRule('mermaid', {
  filter: node => node.getAttribute('data-type') === 'mermaid',
  replacement: (_content, node) => mermaidFence(node as HTMLElement),
})
turndown.addRule('underline', { filter: ['u', 'ins'], replacement: content => `++${content}++` })
turndown.addRule('strike', { filter: ['s', 'del'], replacement: content => `~~${content}~~` })
turndown.addRule('table', {
  filter: 'table',
  replacement: (_content, node) => {
    const rows = Array.from((node as HTMLTableElement).rows, row => Array.from(row.cells, cell =>
      fromWysiwygHtml(cell.innerHTML, true).trim().replace(/(?<!\\)\|/g, '\\|').replace(/\n+/g, '<br>')
    ))
    if (!rows.length) return ''
    const line = (cells: string[]) => `| ${cells.join(' | ')} |`
    const separators = Array.from((node as HTMLTableElement).rows[0].cells, cell => {
      const alignment = cell.style.textAlign
      return alignment === 'center' ? ':---:' : alignment === 'right' ? '---:' : alignment === 'left' ? ':---' : '---'
    })
    return '\n\n' + [line(rows[0]), line(separators), ...rows.slice(1).map(line)].join('\n') + '\n\n'
  },
})
turndown.addRule('taskLabel', {
  filter: node => node.nodeName === 'LABEL' && node.parentElement?.getAttribute('data-type') === 'taskItem',
  replacement: () => '',
})
turndown.addRule('taskItem', {
  filter: node => node.nodeName === 'LI' && node.getAttribute('data-type') === 'taskItem',
  replacement: (content, node) => `\n- [${(node as HTMLElement).getAttribute('data-checked') === 'true' ? 'x' : ' '}] ${content.trim().replace(/\n/g, '\n    ')}\n`,
})
turndown.addRule('listParagraph', {
  filter: node => node.nodeName === 'P' && !!node.closest('li'),
  replacement: content => content + '\n',
})

function restoreDbmlFences(root: HTMLElement, rendered: string): string {
  const atoms = Array.from(root.querySelectorAll('[data-type="dbml"][data-source-fence]'))
  if (!atoms.length) return rendered

  const tokens = markdown.parse(rendered, {})
  const fences = tokens.flatMap((token, index) => token.type === 'fence' && token.info.trim() === 'dbml' ? [{ token, index }] : [])
  if (fences.length !== atoms.length) return rendered

  const lines = sourceLines(rendered)
  const signature = (source: string) => {
    const env: NonNullable<Parameters<typeof markdown.render>[1]> = {}
    const html = markdown.render(source, env)
    return JSON.stringify([html, env.references])
  }
  const semantic = signature(rendered)
  const raw = new Map<number, { end: number; text: string }>()
  const containers = new Map<number, { end: number; text: string }>()
  for (const [position, { token, index }] of fences.entries()) {
    const atom = atoms[position]
    if (!token.map || token.content !== atom.getAttribute('data-chart')) continue
    let metadata: { raw?: unknown; container?: unknown } | null
    try { metadata = JSON.parse(atom.getAttribute('data-source-fence') ?? '') } catch { continue }
    if (!metadata || typeof metadata.raw !== 'string' || !metadata.raw) continue
    raw.set(token.map[0], { end: token.map[1], text: metadata.raw })
    const container = enclosingContainer(tokens, index)
    if (container && typeof metadata.container === 'string' && metadata.container &&
        signature(lines.slice(...container).join('')) === signature(metadata.container)) {
      containers.set(container[0], { end: container[1], text: metadata.container })
    }
  }
  if (!raw.size) return rendered

  // Preserve verbatim fence bytes when their container still means the same
  // thing. An unchanged surrounding list may require restoring its indentation
  // too. Parse the whole result before accepting metadata from clipboard HTML.
  const splice = (useContainers: boolean) => {
    const output: string[] = []
    for (let line = 0; line < lines.length;) {
      const range = (useContainers ? containers.get(line) : undefined) ?? raw.get(line)
      if (!range) { output.push(lines[line++]); continue }
      const ending = /(?:\r\n|\r|\n)$/.exec(lines[range.end - 1])?.[0] ?? ''
      output.push(range.text, ending)
      line = range.end
    }
    return output.join('')
  }
  const exact = splice(false)
  if (signature(exact) === semantic) return exact
  if (containers.size) {
    const nested = splice(true)
    if (signature(nested) === semantic) return nested
  }
  return rendered
}

export function fromWysiwygHtml(html: string, tableCell = false): string {
  const root = document.createElement('x-turndown')
  root.innerHTML = html
  if (tableCell) root.setAttribute('data-mw-table-cell','true')
  // Turndown treats whitespace-only elements (including their ancestors) as
  // blank before selecting any rule. A temporary void child keeps such code
  // spans and their surrounding block structure meaningful; our code rule
  // reads textContent, so the marker never appears in the saved Markdown.
  root.querySelectorAll('code').forEach(code => {
    if (!code.closest('pre') && code.textContent && /^\s+$/.test(code.textContent)) {
      code.appendChild(document.createElement('wbr'))
    }
  })
  return restoreDbmlFences(root, turndown.turndown(root))
}
