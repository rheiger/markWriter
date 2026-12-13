import { expect, it, vi } from 'vitest'
import { createHtmlExport } from './htmlExport'
import { plantumlRenderer } from './plantumlRenderer'

const chart = '@startuml\nAlice -> Bob : request\n@enduml\n'
const source = `Before\n\n\`\`\`plantuml\n${chart}\`\`\`\n\n[link](https://example.com)`

it('exports a checked diagram as static self-contained SVG', async () => {
  const spy = vi.spyOn(plantumlRenderer, 'render').mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>Alice</text></svg>')
  try {
    const doc = new DOMParser().parseFromString(await createHtmlExport(source, 'captured:1'), 'text/html')
    expect(doc.querySelector('[data-type="plantuml"] svg text')?.textContent).toBe('Alice')
    expect(doc.querySelector('script,link[rel="stylesheet"]')).toBeNull()
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
  } finally { spy.mockRestore() }
})

it('preserves readable source and the rest of the export when rendering fails', async () => {
  const spy = vi.spyOn(plantumlRenderer, 'render').mockRejectedValue(new Error('Unsupported syntax'))
  try {
    const doc = new DOMParser().parseFromString(await createHtmlExport(source, 'captured:1'), 'text/html')
    expect(doc.querySelector('[data-type="plantuml"] pre')?.textContent).toBe(chart)
    expect(doc.querySelector('[data-type="plantuml"]')?.textContent).toContain('Unsupported syntax')
    expect(doc.body.textContent).toContain('Before')
    expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
  } finally { spy.mockRestore() }
})

it('keeps a later diagram in HTML after an oversized PlantUML fence', async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><text>Alice</text></svg>'
  const spy = vi.spyOn(plantumlRenderer, 'render').mockResolvedValue(svg)
  try {
    const sourceBody = '漢'.repeat(6000) + '\n'
    const doc = new DOMParser().parseFromString(await createHtmlExport('```plantuml\n' + sourceBody + '```\n\n' + source), 'text/html')
    expect(doc.querySelector('.plantuml-source')?.textContent).toBe(sourceBody)
    expect(doc.querySelector('[data-type="plantuml"]')?.textContent).toContain('PlantUML input limit exceeded')
    expect(doc.querySelector('[data-type="plantuml"] svg')?.textContent).toBe('Alice')
    expect(spy).toHaveBeenCalledOnce()
    expect(spy.mock.calls[0][0]).toBe(chart)
  } finally { spy.mockRestore() }
})

it('exports a rejected component as a status paragraph followed by the exact fenced source', async () => {
  const rejected = '@startuml\ncomponent Client\nClient --> Missing: Unresolved\n@enduml\n'
  const html = await createHtmlExport('```plantuml\n' + rejected + '```\n', 'captured:1')
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const block = doc.querySelector('[data-type="plantuml"]')!
  expect(Array.from(block.children, child => child.localName)).toEqual(['p', 'pre'])
  expect(block.querySelector('p[role="status"]')?.textContent).toMatch(/^PlantUML unavailable: Undeclared/)
  expect(block.querySelector('pre.plantuml-source > code')?.textContent).toBe(rejected)
  expect(block.querySelector('pre')?.textContent).toBe(rejected)
})
