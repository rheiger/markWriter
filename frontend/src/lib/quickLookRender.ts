import { quickLookSourceRTF } from './quickLookSourceRTF'
import mermaid from 'mermaid'
import { instance } from '@viz-js/viz'
import { validateDot, sanitizeDotSvg, checkedDotErrors } from './dotSafety'
import { dbmlToDot } from './dbml'
import { createQuickLookHighlighter, highlightedHtml, SQL_FALLBACK_NOTICE } from './codeHighlight'
import { addFinderCodeLines } from './quickLookCodeLines'
import { renderMathSource } from './mathEngine'
import { MATH_LIMITS, mathBytes, validateMathOutput } from './mathSafety'
import { renderQuickLookMarkdown, anchorFinderSoftBreaks, FINDER_NUMBERED_LINES } from './quickLookMarkdown'
import { renderToString } from '@plantuml/core'
import { checkPlantUmlSvg, plantUmlSourceBytes, validatePlantUml } from './plantUmlSafety'
import { sanitizePlantUmlSvg } from './plantumlSvg'
import tokenCss from './codeHighlight.css?inline'

// The native wrapper supplies escaped HTML and a locked-down offline CSP.
// Budgets are per request; native must also time out and destroy the WKWebView.
const MERMAID_BLOCKS = 4
const MERMAID_BLOCK_CHARS = 8 * 1024
const MERMAID_TOTAL_CHARS = 16 * 1024
const MAX_SVG_BYTES = 512 * 1024
const MAX_PNG_BYTES = 3 * 1024 * 1024
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024
// The static HTML fallback is 800 points wide. FinderPDF also measures at the
// actual location in its narrower page, including gutter, list and table insets.
const FINDER_REPLY_WIDTH = 800
// WebKit centers MathML cells even when KaTeX specifies alternating
// right/left columns. Apply the declared alignment before measuring or cloning.
function alignFinderEquations(formula: Element) {
  for (const table of formula.querySelectorAll('mtable[columnalign]')) {
    const alignment = table.getAttribute('columnalign') ?? ''
    // A final right column can stand alone, and shorter rows omit trailing cells.
    if (!/^right left(?: right left)*(?: right)?$/.test(alignment)) continue
    const columnCount = alignment.split(' ').length
    for (const row of table.children) {
      if (row.localName !== 'mtr') continue
      // KaTeX inserts spacing and numbering cells around unstarred align/alignat rows.
      const cells = [...row.children].filter(cell => cell.matches('mtd:not(.mtr-glue, .mml-eqn-num)'))
      if (cells.length > columnCount) continue
      for (const [index, cell] of cells.entries()) {
        if (!cell.hasAttribute('style')) cell.setAttribute('style', index % 2 ? 'text-align:left' : 'text-align:right')
      }
    }
  }
}

// Let WebKit wrap between additive terms. Subscripts, fractions, limits and
// nested rows stay in a single native MathML tree. Restrict splitting to
// unambiguous top-level sums without explicit delimiters.
function finderEquation(formula: Element): Element {
  const row = formula.querySelector(':scope > semantics > mrow')
  if (!row) return formula
  const terms = [...row.children]
  if (terms.some(el => el.localName === 'mo' && !['+', '−', '='].includes(el.textContent ?? ''))) return formula
  const lines = document.createElement('div')
  lines.className = 'ql-equation-terms'
  let group: Element | undefined
  for (const [index, term] of terms.entries()) {
    if (!group || index > 0 && term.localName === 'mo' && ['+', '−'].includes(term.textContent ?? '') &&
        terms[index - 1].localName !== 'mo' && index + 1 < terms.length) {
      const part = formula.cloneNode(false) as Element
      group = document.createElementNS(formula.namespaceURI, 'mrow')
      part.append(group)
      lines.append(part)
    }
    group.append(term.cloneNode(true))
  }
  return lines.children.length > 1 ? lines : formula
}

const equationCss = '.ql-equation-terms{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:center;gap:.25em .28em;margin:.5em 0}.ql-equation-terms>math{flex:none;margin:0}'
function fitsFinderPreview(formula: Element) {
  const measure = document.createElement('div')
  measure.style.cssText = 'position:absolute;visibility:hidden;width:max-content;font-size:16px'
  measure.append(formula)
  document.body.append(measure)
  try {
    const boxes = formula.matches('.ql-equation-terms') ? [...formula.children] : [measure]
    return boxes.every(box => box.getBoundingClientRect().width <= FINDER_REPLY_WIDTH)
  }
  finally { measure.remove() }
}

function safeMermaid(source: string): string | null {
  if (!source.trim() || source.length > MERMAID_BLOCK_CHARS || /^\s*---(?:\s|$)/.test(source) || /%%\s*\{/i.test(source) || /(?:#0*60;|#x0*3c;|&(?:lt|#0*60|#x0*3c);)/i.test(source)) return null
  // Only path-shaped placeholders are converted. Other markup remains forbidden.
  const input = source.replace(/\/<([a-z][\w-]*)>(?=\/|["|])/gi, (match, name: string) => {
    if (/^(?:script|style|img|image|svg|iframe|object|embed|link|a|form|input|video|audio|source|math)$/i.test(name)) return match
    return `/#60;${name}#62;`
  })
  // A state description named "file" is not a file URL.
  const checked = /^\s*stateDiagram(?:-v2)?\b/i.test(input)
    ? input.replace(/^(\s*)file:(?=\s+[^/\\\s])/gim, '$1state-description:')
    : input
  if (/(?:https?:|file:|data:|javascript:|@import|url\s*\(|<\s*[a-z!/])/i.test(checked) || /(?:^|[;\n])\s*(?:click|classDef|linkStyle)\b/i.test(checked) || /;\s*style\b/i.test(checked)) return null
  // Permit only a small, non-URL color/dash subset of Mermaid's style syntax.
  for (const line of checked.split(/\r?\n/)) {
    if (!/^\s*style\b/i.test(line)) continue
    if (!/^\s*style\s+[\w-]+\s+(?:(?:fill|stroke):#[\da-f]{3}(?:[\da-f]{3})?|stroke-dasharray:\d+(?:\s+\d+)*)(?:\s*,\s*(?:(?:fill|stroke):#[\da-f]{3}(?:[\da-f]{3})?|stroke-dasharray:\d+(?:\s+\d+)*))*\s*$/i.test(line)) return null
  }
  return input
}

function safeCss(css: string): boolean {
  if (/[\\]/.test(css) || /@/.test(css.replace(/@keyframes\s+[\w-]+\s*\{/g, ''))) return false
  const stripped = css.replace(/url\(\s*["']?#[\w.-]+["']?\s*\)/gi, '')
  return !/url\s*\(/i.test(stripped)
}

function safeSvg(svg: string): { svg: string; width: number; height: number } {
  if (svg.length > MAX_SVG_BYTES || new TextEncoder().encode(svg).length > MAX_SVG_BYTES || /<!DOCTYPE|<!ENTITY/i.test(svg)) throw new Error('SVG exceeds limits')
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = parsed.documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || parsed.querySelector('parsererror')) throw new Error('Invalid SVG')
  root.querySelectorAll('filter').forEach(node => node.remove())
  const allowed = new Set('svg g defs marker path rect line circle ellipse polygon polyline text tspan style clipPath mask title desc'.split(' '))
  const nodes = [root, ...Array.from(root.querySelectorAll('*'))]
  if (nodes.length > 10000) throw new Error('SVG complexity')
  for (const node of nodes) {
    if (node.namespaceURI !== root.namespaceURI || !allowed.has(node.localName)) throw new Error('Unsupported SVG element: ' + node.localName)
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.localName)) throw new Error('SVG event')
      if (/^(?:href|src)$/i.test(attr.localName) && !/^#[\w.-]+$/.test(attr.value)) throw new Error('SVG external reference')
      if (!/^style$/i.test(attr.localName) && /url\s*\(/i.test(attr.value) && !/^url\(\s*#[\w.-]+\s*\)$/.test(attr.value)) throw new Error('SVG external paint')
      if (/^(?:style)$/i.test(attr.localName) && !safeCss(attr.value)) throw new Error('SVG unsafe style')
    }
    if (node.localName === 'style') {
      const css = node.textContent ?? ''
      if (!safeCss(css)) throw new Error('SVG unsafe stylesheet')
    }
  }
  const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  if (!box || box.length !== 4 || box.some(n => !Number.isFinite(n)) || box[2] <= 0 || box[3] <= 0 || box[2] > 4096 || box[3] > 4096) throw new Error('SVG dimensions')
  const scale = Math.min(1, 1600 / box[2], 1600 / box[3])
  return { svg: new XMLSerializer().serializeToString(root), width: Math.max(1, Math.ceil(box[2] * scale)), height: Math.max(1, Math.ceil(box[3] * scale)) }
}

async function rasterize(svg: string): Promise<string> {
  const clean = safeSvg(svg)
  const url = URL.createObjectURL(new Blob([clean.svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Diagram image timeout')), 2000)
      image.onload = () => { clearTimeout(timer); resolve() }
      image.onerror = () => { clearTimeout(timer); reject(new Error('Diagram image failed')) }
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = clean.width; canvas.height = clean.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, clean.width, clean.height)
    context.drawImage(image, 0, 0, clean.width, clean.height)
    const png = canvas.toDataURL('image/png')
    if (!png.startsWith('data:image/png;base64,') || png.length > MAX_PNG_BYTES) throw new Error('PNG exceeds limit')
    return png
  } finally { URL.revokeObjectURL(url) }
}

// Swift inserts empty <wbr> elements between graphemes in long source.
// Keep their UTF-16 offsets through tokenization of the complete, unbroken
// source. Never splice into serialized entities, tags or token class names.
function sourceBreaks(target: Element): number[] {
  const breaks: number[] = []
  let offset = 0
  for (let child = target.firstChild; child; child = child.nextSibling) {
    if (child instanceof Text) offset += child.length
    else if (child instanceof Element && child.localName === 'wbr') breaks.push(offset)
  }
  return breaks
}

function insertSourceBreaks(target: Element, breaks: number[]) {
  const doc = target.ownerDocument
  const walk = doc.createTreeWalker(target, NodeFilter.SHOW_TEXT)
  let offset = 0, next = 0
  while (next < breaks.length) {
    const node = walk.nextNode() as Text | null
    if (!node) break
    const end = offset + node.length
    let start = 0
    while (next < breaks.length && breaks[next] <= end) {
      const split = breaks[next++] - offset
      node.before(node.data.slice(start, split), doc.createElement('wbr'))
      start = split
    }
    if (start) node.deleteData(0, start)
    offset = end
  }
}

// Rich Markdown replaces the entire native fallback. A single unbroken
// word can span adjacent text nodes and different inline styles. Measure
// graphemes in the combined text and put the breaks back into the same DOM.
// A font transition can overlap well before the 65,536-unit parser split.
const MARKDOWN_WRAP_INTERVAL = 4096
function wrapMarkdownText(body: HTMLElement) {
  const source = body.textContent ?? ''
  if (source.length <= MARKDOWN_WRAP_INTERVAL) return
  const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(source)
  const breaks: number[] = []
  for (const run of source.matchAll(/[^ \t\r\n]+/g)) {
    const end = run.index + run[0].length
    let start = run.index
    while (start + MARKDOWN_WRAP_INTERVAL < end) {
      const glyph = segments.containing(start + MARKDOWN_WRAP_INTERVAL - 1)
      if (!glyph) break
      start = glyph.index + glyph.segment.length
      if (start < end) breaks.push(start)
    }
  }
  if (breaks.length) insertSourceBreaks(body, breaks)
}

export async function quickLookRender(html: string, markdown?: string | null): Promise<string> {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  if (typeof markdown === 'string') {
    const fragment = parsed.createElement('template')
    const numbered = parsed.body.hasAttribute('data-ql-numbered')
    fragment.innerHTML = renderQuickLookMarkdown(markdown, numbered)
    parsed.body.replaceChildren(fragment.content)
    if (markdown.length > MARKDOWN_WRAP_INTERVAL) wrapMarkdownText(parsed.body)
    if (numbered) anchorFinderSoftBreaks(parsed)
    if (numbered && markdown.split(/\r\n?|\n/, FINDER_NUMBERED_LINES + 1).length > FINDER_NUMBERED_LINES) {
      const notice = parsed.createElement('p')
      notice.className = 'notice'
      notice.textContent = 'Showing line numbers for the first 4,096 source lines.'
      parsed.body.prepend(notice)
    }
  }
  const standalone = typeof markdown !== 'string'
  const highlight = createQuickLookHighlighter(standalone)
  const encoder = new TextEncoder()
  const contentLimit = MAX_OUTPUT_BYTES - encoder.encode(tokenCss).length - 128
  let outputBytes = encoder.encode(parsed.documentElement.outerHTML).length
  const showNotice = (pre: HTMLElement, message: string) => {
    const notice = parsed.createElement('p')
    notice.className = 'notice'
    notice.textContent = message
    const noticeBytes = encoder.encode(notice.outerHTML).length
    if (outputBytes + noticeBytes > contentLimit) return
    pre.before(notice)
    outputBytes += noticeBytes
  }
  let diagrams = 0, diagramChars = 0, mathBlocks = 0, mathInput = 0
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, maxTextSize: MERMAID_BLOCK_CHARS, maxEdges: 160 })
  for (const pre of Array.from(parsed.querySelectorAll('pre'))) {
    const code = pre.querySelector(':scope > code')
    const target = code ?? pre
    const language = (target.getAttribute('data-language') ?? '').toLowerCase()
    const source = target.textContent ?? ''
    if (language === 'math' && typeof markdown === 'string') {
      const bytes = source.length <= MATH_LIMITS.inputBytes ? mathBytes(source) : source.length
      const fallback = 'Math preview unavailable. Showing the original equation.'
      if (bytes > MATH_LIMITS.inputBytes || mathBlocks >= MATH_LIMITS.documentBlocks || mathInput + bytes > MATH_LIMITS.documentInputBytes) {
        showNotice(pre, 'Math preview limit exceeded. Showing the original equation.')
        continue
      }
      mathBlocks++
      mathInput += bytes
      try {
        // WebKit lays out native MathML offline using system fonts.
        const safe = validateMathOutput(renderMathSource(source))
        const formula = new DOMParser().parseFromString(safe, 'text/html').querySelector('math')
        if (!formula) { showNotice(pre, fallback); continue }
        formula.setAttribute('display', 'block')
        alignFinderEquations(formula)
        const wrapped = finderEquation(formula)
        const fullWidthFits = fitsFinderPreview(formula)
        const equation = fullWidthFits ? formula : wrapped
        if (!fullWidthFits && (wrapped === formula || !fitsFinderPreview(wrapped))) {
          showNotice(pre, 'Equation is wider than the Finder preview. Showing the original equation.')
          continue
        }
        // Preserve this escaped block for the narrower paginated reply. Template
        // contents stay inert and absent from the static HTML accessibility tree.
        const original = parsed.createElement('template')
        original.setAttribute('data-ql-equation-source', '')
        const block = pre.cloneNode(true) as HTMLElement
        addFinderCodeLines(block, 'block')
        original.content.append(block)
        // Keep short equations as a single MathML tree. If the PDF is
        // narrower, it can use the same wrapping as the static HTML reply.
        if (equation === formula && wrapped !== formula) original.content.append(wrapped)
        const delta = encoder.encode(equation.outerHTML + original.outerHTML).length - encoder.encode(pre.outerHTML).length
        if (outputBytes + delta > contentLimit) { showNotice(pre, fallback); continue }
        pre.replaceWith(equation, original)
        outputBytes += delta
      } catch { showNotice(pre, fallback) }
    } else if (language === 'mermaid' || language === 'dot' || language === 'graphviz' || language === 'dbml' || language === 'plantuml') {
      // A notice paragraph changes PDF pagination and becomes part of copied source.
      // An inset outline marks the fallback without changing the block's dimensions.
      const markFallback = () => {
        const marked = pre.cloneNode(false) as HTMLElement
        const before = encoder.encode(marked.outerHTML).length
        marked.title = 'Diagram preview unavailable. Showing the original source.'
        marked.setAttribute('aria-description', marked.title)
        marked.style.outline = '1px dashed currentColor'
        marked.style.outlineOffset = '-1px'
        const delta = encoder.encode(marked.outerHTML).length - before
        if (outputBytes + delta > contentLimit) return
        marked.append(...pre.childNodes)
        pre.replaceWith(marked)
        outputBytes += delta
      }
      if (source.length > MERMAID_BLOCK_CHARS || diagrams >= MERMAID_BLOCKS || diagramChars + source.length > MERMAID_TOTAL_CHARS ||
          language === 'plantuml' && plantUmlSourceBytes(source) === undefined) {
        showNotice(pre, 'Diagram preview limit exceeded. Showing the original source.')
        continue
      }
      // Only admitted inputs consume work. Failed render attempts still count.
      diagrams++
      diagramChars += source.length
      try {
        let svg: string
        if (language === 'mermaid') {
          const safeSource = safeMermaid(source)
          if (!safeSource) { markFallback(); continue }
          svg = (await mermaid.render(`mwql-${diagrams}`, safeSource)).svg
        } else if (language === 'plantuml') {
          const input = validatePlantUml(source)
          svg = await new Promise<string>((resolve, reject) => renderToString(input.source.split(/\r?\n/), resolve, reject, { maxSvgSize: 4096 }))
          checkPlantUmlSvg(svg, input)
          svg = sanitizePlantUmlSvg(svg)
        } else {
          const dot = language === 'dbml' ? dbmlToDot(source) : source
          validateDot(dot)
          const viz = await instance()
          const rendered = viz.render(dot, { format: 'svg', engine: 'dot' })
          if (rendered.status !== 'success' || checkedDotErrors(rendered.errors).length) throw new Error('DOT render failed')
          svg = sanitizeDotSvg(rendered.output, { rejectLossy: language === 'dbml' })
        }
        const png = await rasterize(svg)
        const img = parsed.createElement('img'); img.src = png; img.alt = language === 'mermaid' ? 'Mermaid diagram' : language === 'dbml' ? 'DBML diagram' : language === 'plantuml' ? 'PlantUML diagram' : 'DOT diagram'
        img.style.maxWidth = '100%'; img.style.height = 'auto'
        const details = parsed.createElement('details'), summary = parsed.createElement('summary')
        summary.textContent = 'Diagram source'; details.append(summary, pre.cloneNode(true))
        pre.replaceWith(img, details)
        const diagramBytes = encoder.encode(parsed.documentElement.outerHTML).length
        if (diagramBytes > contentLimit) { img.replaceWith(pre); details.remove(); markFallback() }
        else outputBytes = diagramBytes
      } catch { markFallback() }
    } else if (language && language !== 'dot' && language !== 'graphviz') {
      const result = highlight(source, language)
      const noticeFallback = () => {
        pre.setAttribute('data-sql-fallback', SQL_FALLBACK_NOTICE)
        pre.setAttribute('title', SQL_FALLBACK_NOTICE)
        pre.setAttribute('aria-description', SQL_FALLBACK_NOTICE)
      }
      const noticeCSSFallback = (reason: string) => {
        const notice = parsed.createElement('p')
        notice.className = 'notice'
        notice.textContent = `${reason} Showing the original source without syntax color.`
        pre.before(notice)
      }
      if (result.fallbackReason) noticeCSSFallback(result.fallbackReason)
      else if (result.fallback) noticeFallback()
      if (result.ranges.length) {
        let highlighted = highlightedHtml(source, result)
        if (standalone) {
          // Keep source line endings through both the fragment and document parses.
          highlighted = highlighted.replace(/\r/g, '&#13;')
          if (target === pre && /^[\r\n]/.test(source)) highlighted = '<!---->' + highlighted
        }
        const breaks = sourceBreaks(target)
        const addedBytes = encoder.encode(highlighted).length + breaks.length * '<wbr>'.length - encoder.encode(target.innerHTML).length
        if (outputBytes + addedBytes <= contentLimit) {
          target.innerHTML = highlighted
          if (breaks.length) insertSourceBreaks(target, breaks)
          outputBytes += addedBytes
        } else if (language === 'sql') noticeFallback()
        else if (standalone && language === 'css') noticeCSSFallback('CSS preview output limit exceeded.')
      }
    }
  }
  for (const pre of parsed.querySelectorAll('pre[data-ql-start]')) {
    if (pre.closest('details')) continue
    const language = pre.querySelector('code')?.getAttribute('data-language') ?? ''
    const fallback = ['mermaid', 'dot', 'graphviz', 'dbml', 'plantuml', 'math'].includes(language)
    addFinderCodeLines(pre, fallback ? 'block' : pre.querySelector('[class^="hljs-"]') ? 'snippet' : 'source')
  }
  parsed.querySelectorAll('script, iframe, object, embed, link, base, form').forEach(node => node.remove())
  for (const node of Array.from(parsed.querySelectorAll('*'))) {
    for (const attribute of Array.from(node.attributes)) {
      if (/^on/i.test(attribute.name) || /^(?:href|src|srcset|action|formaction)$/i.test(attribute.name) && !(node.localName === 'img' && attribute.name === 'src' && attribute.value.startsWith('data:image/png;base64,'))) node.removeAttribute(attribute.name)
    }
  }
  const style = parsed.createElement('style'); style.textContent = tokenCss + equationCss; parsed.head.append(style)
  const serialized = parsed.documentElement.outerHTML
  const result = '<!doctype html>' + (standalone ? serialized.replace(/\r/g, '&#13;') : serialized)
  if (new TextEncoder().encode(result).length > MAX_OUTPUT_BYTES) throw new Error('Quick Look output limit exceeded')
  return result
}

declare global {
  var markwriterQuickLookRender: (html: string, markdown?: string | null) => Promise<string>
  var markwriterQuickLookSourceRTF: (source: string, language: string) => string | null
}
globalThis.markwriterQuickLookRender = quickLookRender
globalThis.markwriterQuickLookSourceRTF = quickLookSourceRTF
