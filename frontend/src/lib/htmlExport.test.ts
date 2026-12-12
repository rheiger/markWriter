import { describe, expect, it, vi } from 'vitest'
import mermaid from 'mermaid'
import { createHtmlExport } from './htmlExport'

describe('standalone HTML export', () => {
  it('embeds escaped readable code tokens and honors a captured disabled preference', async () => {
    const source = '```js\nconst value = "<script>alert(1)</script>";\n```'
    const on = new DOMParser().parseFromString(await createHtmlExport(source, 'on', true), 'text/html')
    expect(on.querySelector('code .hljs-keyword')?.textContent).toBe('const')
    expect(on.querySelector('style')?.textContent).toContain('.hljs-keyword')
    expect(on.querySelector('script')).toBeNull()
    const off = new DOMParser().parseFromString(await createHtmlExport(source, 'off', false), 'text/html')
    expect(off.querySelector('code span')).toBeNull()
    expect(off.querySelector('code')?.textContent).toBe(on.querySelector('code')?.textContent)
  })
  it('renders tables, checked tasks and Mermaid SVG without external scripts', async () => {
    const source = '# Export\n\n| Name | Value |\n| --- | --- |\n| **Bold** | 2 |\n\n- [x] Done\n\n```mermaid\nflowchart TD\n A --> B\n```'
    const html = await createHtmlExport(source)
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelector('h1')?.textContent).toBe('Export')
    expect(doc.querySelector('table strong')?.textContent).toBe('Bold')
    expect(doc.querySelector('input')?.hasAttribute('checked')).toBe(true)
    expect(doc.querySelector('[data-type="mermaid"] svg')).not.toBeNull()
    expect(doc.querySelector('script')).toBeNull()
    expect(doc.querySelector('link[rel="stylesheet"]')).toBeNull()
  })
  it('exports the escaped source of failed diagrams and keeps later diagrams and links', async () => {
    const { dotRenderer } = await import('./dotRenderer')
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>Graph result</text></svg>'
    const dot = vi.spyOn(dotRenderer, 'render').mockRejectedValueOnce(new Error('Invalid graph')).mockResolvedValueOnce(svg)
    vi.mocked(mermaid.render).mockRejectedValueOnce(new Error('Invalid diagram'))
    try {
      const source = [
        '```mermaid\n\nflowchart LR\nDraft --> [<script>\n```',
        '```dot\n\ndigraph {<script>\n```',
        '```mermaid\nflowchart LR\nRecovered --> Complete\n```',
        '```dot\ndigraph { Queue -> Worker }\n```',
        '[Active link](https://example.com/)',
      ].join('\n\n')
      const doc = new DOMParser().parseFromString(await createHtmlExport(source), 'text/html')
      expect([...doc.querySelectorAll('pre')].map(block => block.textContent)).toEqual([
        '\nflowchart LR\nDraft --> [<script>\n', '\ndigraph {<script>\n',
      ])
      expect(doc.body.textContent).toContain('Invalid diagram')
      expect(doc.body.textContent).toContain('Invalid graph')
      expect(doc.querySelectorAll('svg')).toHaveLength(2)
      expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
      expect(doc.querySelector('script, [data-chart], [data-source-fence]')).toBeNull()
    } finally { dot.mockRestore() }
  })
  it('does not interpret raw document HTML as executable markup', async () => {
    const html = await createHtmlExport('<script>alert(1)</script>')
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelector('script')).toBeNull()
    expect(doc.body.textContent).toContain('<script>alert(1)</script>')
  })
})

it('exports qualified static DOT with no source or navigation metadata', async () => {
  const { dotRenderer } = await import('./dotRenderer')
  const spy = vi.spyOn(dotRenderer, 'render').mockResolvedValueOnce('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>safe</text></svg>')
  try {
    const html = await createHtmlExport('```graphviz\ndigraph {a -> b}\n```', 'document:7:export:1')
    expect(spy).toHaveBeenCalledWith('digraph {a -> b}\n', 'document:7:export:1')
    expect(html).toContain('<svg')
    expect(html).not.toMatch(/data-(?:chart|source-fence|notation|mw-)/)
    expect(html).not.toMatch(/<script|href=/)
  } finally { spy.mockRestore() }
})
