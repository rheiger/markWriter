import mermaid from 'mermaid'
import { renderMarkdownHtml } from './markdown'
import { dotRenderer } from './dotRenderer'
import { dbmlRenderer } from './dbmlRenderer'
import { mathRenderer, createMathBudget } from './mathRenderer'
import { plantumlRenderer } from './plantumlRenderer'
import { PlantUmlBudget } from './plantumlBudget'
import { showFenceSourceFallback } from './fenceFallback'
import { MERMAID_INPUT_LIMIT, validateMermaidInput } from './mermaidInput'
import tokenCss from './codeHighlight.css?inline'

// Use the same parser as Preview; diagrams become inline SVG for offline viewing.
export async function createHtmlExport(source: string, owner = `export:${crypto.randomUUID()}`, highlighting = true,
  detectUnlabeledCodeFences = true): Promise<string> {
  const doc = new DOMParser().parseFromString(renderMarkdownHtml(source, highlighting, detectUnlabeledCodeFences), 'text/html')
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    maxTextSize: MERMAID_INPUT_LIMIT, theme: 'default' })
  for (const element of Array.from(doc.querySelectorAll<HTMLElement>('[data-type="mermaid"]'))) {
    const chart = element.getAttribute('data-chart') ?? ''
    try {
      validateMermaidInput(chart)
      const { svg } = await mermaid.render(`export-${crypto.randomUUID()}`, chart)
      element.innerHTML = svg
    } catch (error) {
      showFenceSourceFallback(element, `Mermaid unavailable: ${String(error)}`, chart)
    }
    element.removeAttribute('data-chart')
  }
  for (const element of Array.from(doc.querySelectorAll<HTMLElement>('[data-type="dot"]'))) {
    const chart = element.getAttribute('data-chart') ?? ''
    try {
      element.innerHTML = await dotRenderer.render(chart, owner)
    } catch (error) {
      showFenceSourceFallback(element, `DOT unavailable: ${String(error)}`, chart)
    }
    element.className = 'dot-diagram'
    for (const name of ['data-chart', 'data-source-fence', 'data-notation']) element.removeAttribute(name)
  }
  const plantuml = Array.from(doc.querySelectorAll<HTMLElement>('[data-type="plantuml"]'))
  if (plantuml.length) {
    const abort = new AbortController(), deadline = setTimeout(() => abort.abort(), 10_000)
    const budget = new PlantUmlBudget()
    try {
      for (const element of plantuml) {
        const source = element.getAttribute('data-chart') ?? ''
        element.className = 'plantuml-diagram'
        try {
          if (abort.signal.aborted) throw new Error('PlantUML export time limit exceeded')
          const budgetError = budget.admit(source)
          if (budgetError) throw new Error(budgetError)
          element.innerHTML = await plantumlRenderer.render(source, owner, abort.signal)
        } catch (error) {
          // Preserve the exported PlantUML status paragraph before the source block.
          const message = `PlantUML unavailable: ${error instanceof Error ? error.message : 'rendering failed'}`
          const fallback = showFenceSourceFallback(element, message, source, 'p')
          fallback.className = 'plantuml-source'
        }
        for (const name of ['data-chart', 'data-source-fence', 'data-notation']) element.removeAttribute(name)
      }
    } finally { clearTimeout(deadline); abort.abort() }
  }
  const dbml = Array.from(doc.querySelectorAll<HTMLElement>('[data-type="dbml"]'))
  if (dbml.length) {
    const abort = new AbortController()
    const deadline = setTimeout(() => abort.abort(), 10_000)
    try {
      for (const element of dbml) {
        const source = element.getAttribute('data-chart') ?? ''
        element.innerHTML = await dbmlRenderer.render(source, owner, abort.signal)
        element.className = 'dbml-diagram'
        for (const name of ['data-chart', 'data-source-fence', 'data-notation']) element.removeAttribute(name)
      }
    } catch (error) {
      const reason = abort.signal.aborted ? 'export time limit exceeded' : error instanceof Error ? error.message : String(error)
      throw new Error(`DBML export failed: ${reason}`)
    } finally {
      clearTimeout(deadline)
    }
  }
  let mathCss = ''
  const math = Array.from(doc.querySelectorAll<HTMLElement>('[data-type="math"]'))
  if (math.length) {
    mathCss = (await import('./mathStyles')).mathExportCss
    const license = (await import('../../../notices/KaTeX-fonts-OFL-1.1.txt?raw')).default
    mathCss += `\n/* ${license.replace(/\*\//g, '* /')} */`
    const budget = createMathBudget(), releases: (() => void)[] = []
    const abort = new AbortController()
    const deadline = setTimeout(() => abort.abort(), 10_000)
    try {
      for (const element of math) {
        const source = element.getAttribute('data-chart') ?? ''
        element.className = 'math-block'
        try {
          if (abort.signal.aborted) throw new Error('Math export time limit exceeded')
          const result = await mathRenderer.render(source, owner, budget, abort.signal)
          releases.push(result.release)
          element.innerHTML = result.html
        } catch (error) {
          // Invalid/oversized math remains readable and inert in the exported
          // document; one unfinished expression cannot discard surrounding work.
          const fallback = showFenceSourceFallback(element, `Math unavailable: ${error instanceof Error ? error.message : 'rendering failed'}`, source)
          fallback.className = 'math-source'
        }
        for (const name of ['data-chart', 'data-source-fence', 'data-notation']) element.removeAttribute(name)
      }
    } finally { clearTimeout(deadline); abort.abort(); releases.forEach(release => release()) }
  }
  return `<!DOCTYPE html>
<html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Exported Document</title><style>
body{font-family:system-ui,sans-serif;max-width:900px;margin:0 auto;padding:32px;line-height:1.6;color:#222;background:#fff}
pre{padding:16px;background:#f5f5f5;overflow:auto}code{font-family:ui-monospace,monospace;white-space:pre-wrap;white-space:break-spaces}pre code{white-space:pre}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:8px;text-align:left}
.math-block{max-width:100%;overflow-x:auto}.math-source,.math-source code{white-space:pre-wrap;overflow-wrap:anywhere}
blockquote{border-left:3px solid #bbb;padding-left:16px}img,svg{max-width:100%}
${tokenCss}
${mathCss}
</style></head><body>${doc.body.innerHTML}</body></html>`
}
