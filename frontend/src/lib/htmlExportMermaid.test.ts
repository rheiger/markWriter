import { expect, it, vi } from 'vitest'
import { createHtmlExport } from './htmlExport'

vi.unmock('mermaid')

it('keeps the complete oversized Mermaid source and renders the following diagram with the pinned engine', async () => {
  // JSDOM supplies SVG nodes but leaves geometry to a browser layout engine.
  Object.defineProperties(SVGElement.prototype, {
    getBBox: { configurable: true, value: () => ({ x: 0, y: 0, width: 200, height: 20 }) },
    getComputedTextLength: { configurable: true, value: () => 42 },
  })
  try {
    const oversized = 'flowchart LR\n  A["LEFTBOUNDARY' + 'x'.repeat(50_000) + 'RIGHTBOUNDARY"] --> B\n'
    const later = 'flowchart LR\n  Saved --> Target\n'
    const fence = (body: string) => '```mermaid\n' + body + '```\n\n'
    const html = await createHtmlExport(fence(oversized) + fence(later))
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const [fallback, rendered] = doc.querySelectorAll('[data-type="mermaid"]')
    expect(fallback.querySelector('[role=status]')?.textContent).toContain('50,000 UTF-16 code units')
    expect(fallback.querySelector('pre code')?.textContent).toBe(oversized)
    expect(fallback.querySelector('svg')).toBeNull()
    expect(rendered.querySelector('svg')?.textContent).toContain('SavedTarget')
    expect(doc.querySelector('[data-chart]')).toBeNull()
  } finally {
    Reflect.deleteProperty(SVGElement.prototype, 'getBBox')
    Reflect.deleteProperty(SVGElement.prototype, 'getComputedTextLength')
  }
})
