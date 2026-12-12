import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('@plantuml/core', async () => {
  const sequence = await import('./fixtures/plantuml/sequence.svg?raw')
  const classes = await import('./fixtures/plantuml/class.svg?raw')
  const privateClass = await import('./fixtures/plantuml/private.svg?raw')
  const components = await import('./fixtures/plantuml/component-chain.svg?raw')
  return { renderToString: vi.fn((lines: string[], success: (svg: string) => void) => {
    if (lines.some(line => line.startsWith('component '))) success(components.default)
    else if (lines.some(line => line.trim().startsWith('-id:'))) success(privateClass.default)
    else if (lines.some(line => line.startsWith('class '))) success(classes.default)
    else success(sequence.default)
  }) }
})
import { quickLookRender } from './quickLookRender'
import { renderToString } from '@plantuml/core'
import sequenceSvg from './fixtures/plantuml/sequence.svg?raw'

const empty = '<!doctype html><html><head></head><body></body></html>'
const sequence = '@startuml\nactor Alice\nparticipant Bob\nAlice -> Bob: Request\n@enduml\n'
const classes = '@startuml\nclass User {\n  +id: int\n}\nclass Order {\n  +id: int\n}\nUser "1" -- "*" Order: owns\n@enduml\n'
const privateClass = '@startuml\nclass User {\n -id: int\n}\n@enduml\n'
const components = '@startuml\ncomponent Client\ncomponent Gateway\ncomponent Store\nClient --> Gateway: Requests\nGateway --> Store: Reads\n@enduml\n'
const fence = (source: string) => '```plantuml\n' + source + '```\n'

function stubRasterizer() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(), measureText: (text: string) => ({ width: text.length * 8 }) } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
  vi.stubGlobal('Image', class { onload?: () => void; set src(_value: string) { queueMicrotask(() => this.onload?.()) } })
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:local', revokeObjectURL: () => {} })
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Finder PlantUML evidence', () => {
  it.each([sequence, classes, privateClass, components])('renders a supported diagram and retains its exact source', async source => {
    stubRasterizer()
    const result = new DOMParser().parseFromString(await quickLookRender(empty, fence(source)), 'text/html')
    expect(result.querySelector('img')?.getAttribute('alt')).toBe('PlantUML diagram')
    expect(result.querySelector('details code')?.textContent).toBe(source)
  })

  it.each([
    '@startuml\n!include file:///tmp/synthetic.puml\n@enduml\n',
    '@startuml\nAlice -> Bob: <img:http://127.0.0.1:9/synthetic.png>\n@enduml\n',
    '@startuml\n!theme missingtheme\nAlice -> Bob: Message\n@enduml\n',
    '@startuml\nclass {\n@enduml\n',
    '@startuml\ncomponent Client\nClient --> Missing: Unresolved\n@enduml\n',
    '@startuml\ncomponent Client\nclass Store\nClient --> Store: Mixed\n@enduml\n',
    '@startuml\n' + 'Alice -> Bob: Message\n'.repeat(500) + '@enduml\n',
  ])('keeps unsupported or over-budget input as readable source', async source => {
    stubRasterizer()
    const result = new DOMParser().parseFromString(await quickLookRender(empty, fence(source)), 'text/html')
    expect(result.querySelector('img')).toBeNull()
    expect(result.querySelector('pre code')?.textContent).toBe(source)
  })

  it.each(['19\n', Array.from({ length: 400 }, (_, index) => `Step ${index}\n`).join('')])(
    'marks rejected numbered diagrams without adding selectable text or layout blocks (#%#)', async source => {
      const numbered = empty.replace('<body>', '<body data-ql-numbered>')
      const result = new DOMParser().parseFromString(await quickLookRender(numbered, fence(source)), 'text/html')
      const pre = result.querySelector('pre')!
      expect(result.body.children).toHaveLength(1)
      expect(result.body.textContent?.trim()).toBe(source.trim())
      expect(pre.textContent).toBe(source)
      expect(pre.title).toContain('Diagram preview unavailable')
      expect(pre.getAttribute('aria-description')).toBe(pre.title)
      expect(pre.style.outline).toContain('dashed')
      expect(pre.querySelectorAll('[data-ql-kind="block"]')).toHaveLength(source.trim().split('\n').length)
    })

  it('shares diagram slots with DOT and keeps the last component source expanded', async () => {
    stubRasterizer()
    const markdown = '```dot\ndigraph { Queue -> Worker }\n```\n' + fence(components) + fence(sequence) + fence(classes) + fence(components)
    const result = new DOMParser().parseFromString(await quickLookRender(empty, markdown), 'text/html')
    expect([...result.querySelectorAll('img')].map(image => image.alt)).toEqual([
      'DOT diagram', 'PlantUML diagram', 'PlantUML diagram', 'PlantUML diagram',
    ])
    expect(result.querySelectorAll('details code')).toHaveLength(4)
    expect(result.querySelector('pre:not(details pre) code')?.textContent).toBe(components)
  })

  it('shares the aggregate source budget before rendering a third component diagram', async () => {
    stubRasterizer()
    const long = components.replace('@enduml', (' '.repeat(140) + '\n').repeat(41) + '@enduml')
    const result = new DOMParser().parseFromString(await quickLookRender(empty, fence(long).repeat(3)), 'text/html')
    expect(result.querySelectorAll('img[alt="PlantUML diagram"]')).toHaveLength(2)
    expect(result.querySelector('pre:not(details pre) code')?.textContent).toBe(long)
  })

  it.each([['ASCII length', 'x'.repeat(16 * 1024 + 1)], ['UTF-8 bytes', '漢'.repeat(3000)]])(
    'makes later diagrams eligible after an oversized fence (%s)', async (_limit, padding) => {
      stubRasterizer()
      const oversized = '@startuml\n' + padding + '\n@enduml\n'
      const result = new DOMParser().parseFromString(await quickLookRender(empty, fence(oversized) + fence(sequence)), 'text/html')
      expect(result.querySelector('pre code')?.textContent).toBe(oversized)
      expect(result.querySelector('.notice')?.textContent).toContain('Diagram preview limit exceeded')
      expect(result.querySelector('img')?.getAttribute('alt')).toBe('PlantUML diagram')
      expect(result.querySelector('details code')?.textContent).toBe(sequence)
    })

  it('keeps source when the success callback returns an error SVG', async () => {
    stubRasterizer()
    vi.mocked(renderToString).mockImplementationOnce((_lines, success) => success('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text>Syntax Error</text></svg>'))
    const result = new DOMParser().parseFromString(await quickLookRender(empty, fence(sequence)), 'text/html')
    expect(result.querySelector('img')).toBeNull()
    expect(result.querySelector('pre code')?.textContent).toBe(sequence)
  })

  it('keeps source when rasterization would strip a filter', async () => {
    stubRasterizer()
    vi.mocked(renderToString).mockImplementationOnce((_lines, success) => success(sequenceSvg.replace('<defs></defs>', '<defs><filter id="f"></filter></defs>')))
    const result = new DOMParser().parseFromString(await quickLookRender(empty, fence(sequence)), 'text/html')
    expect(result.querySelector('img')).toBeNull()
    expect(result.querySelector('pre code')?.textContent).toBe(sequence)
  })
})
