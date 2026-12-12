import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'
import { quickLookRender } from './quickLookRender'
import mermaid from 'mermaid'

vi.mock('mermaid', () => ({ default: { initialize: vi.fn(), render: vi.fn() } }))

const gutters = readFileSync('../tools/fixtures/editor-gutters/source.md', 'utf8')
const technical = readFileSync('../tools/fixtures/technical-writing-2.5.md', 'utf8')
const render = async (source: string, enabled = true) => new DOMParser().parseFromString(
  await quickLookRender(`<html><body${enabled ? ' data-ql-numbered' : ''}></body></html>`, source), 'text/html')
const labels = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[data-ql-line]')].map(
  element => [Number(element.dataset.qlLine), element.dataset.qlKind])

describe('static Finder Markdown with the editor closed', () => {
  it.each([['\n', true], ['\n', false], ['\r\n', true], ['\r\n', false]] as const)(
    'numbers the canonical fixture with eol %j, terminal newline %s', async (eol, final) => {
      vi.mocked(mermaid.render).mockImplementation(async (_id, text) => {
        if (text.includes('--> [')) throw Error('invalid')
        return { svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>', diagramType: 'flowchart' }
      })
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, drawImage() {} } as unknown as CanvasRenderingContext2D)
      vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
      vi.stubGlobal('Image', class { onload?: () => void; set src(_value: string) { queueMicrotask(() => this.onload?.()) } })
      vi.stubGlobal('URL', { createObjectURL: () => 'blob:local', revokeObjectURL() {} })
      try {
        const doc = await render((final ? gutters : gutters.trimEnd()).replaceAll('\n', eol))
        expect(labels(doc)).toEqual([
          [1,'source'], [3,'source'], [4,'source'], [6,'source'], [7,'source'], [1,'snippet'], [2,'snippet'],
          [19,'source'], [26,'source'], [30,'block'], [31,'block'], [34,'source'],
        ])
        expect(doc.querySelectorAll('img, math')).toHaveLength(2)
        expect(doc.querySelector('code[data-language=tsx]')?.textContent).toContain('Café 🧭')
        expect(labels(doc.querySelector('details')!)).toEqual([])
      } finally { vi.restoreAllMocks(); vi.unstubAllGlobals() }
    })
  it('preserves every top-level sum term and its nested limits in wrapping MathML', async () => {
    // JSDOM has no intrinsic math layout. The direct WKWebView probe uses
    // the real system font metrics at the HTML and PDF widths.
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, 0, this.querySelectorAll('msub').length > 64 ? 4000 : 240, 24)
    })
    const doc = await render(technical, false).finally(() => measure.mockRestore())
    expect(doc.querySelectorAll('body > math')).toHaveLength(4)
    const sum = [...doc.querySelectorAll('.ql-equation-terms')].find(eq => eq.querySelector('munderover'))!
    expect(sum.querySelector('munderover')?.textContent).toBe('∑i=1n')
    expect([...sum.querySelectorAll('msub')].map(el => el.textContent)).toEqual(['ai', ...Array(140).fill('xi')])
    expect([...sum.querySelectorAll('mo')].map(el => el.textContent)).toEqual(['∑', '=', '=', ...Array(139).fill('+')])
    expect(doc.querySelector('pre code[data-language=math]')).toBeNull()
    expect(doc.querySelector('mfrac')).not.toBeNull()
    expect(doc.querySelectorAll('mtable').length).toBeGreaterThanOrEqual(2)
    expect(doc.body.textContent).toContain('Ordinary dollars $5 and $$x$$ remain literal.')
    expect(labels(doc)).toEqual([])
  })
  it('honors aligned MathML columns without restyling a nested matrix or changing the source', async () => {
    const source = String.raw`\begin{aligned} E &= mc^2 & x &= \begin{pmatrix} a & b \\ c & d \end{pmatrix} \\ f(x) &= \int_0^1 x^2\,dx & y &= 3 \end{aligned}`
    const doc = await render(['```math', source, '```'].join('\n'))
    const table = doc.querySelector('mtable[columnalign="right left right left"]')!
    expect([...table.children]).toHaveLength(2)
    for (const row of table.children) {
      expect([...row.children].map(cell => cell.getAttribute('style'))).toEqual([
        'text-align:right', 'text-align:left', 'text-align:right', 'text-align:left',
      ])
    }
    const matrix = table.querySelector('mtable[columnalign="center center"]')!
    expect(matrix.querySelectorAll('mtd')).toHaveLength(4)
    expect(matrix.querySelector('mtd[style]')).toBeNull()
    expect(doc.querySelector('annotation')?.textContent).toBe(source + '\n')
    expect(doc.querySelector('template')?.content.querySelector('code')?.textContent).toBe(source + '\n')
  })
  it.each([['align', ''], ['alignat', '{1}']])(
    'aligns only the equation cells in %s, including a nested aligned expression', async (env, arg) => {
      const source = String.raw`\begin{${env}}${arg} E &= mc^2 \\ f(x) &= \begin{aligned} a &= 2 \\ b &= 4 \end{aligned} \end{${env}}`
      const doc = await render(['```math', source, '```'].join('\n'))
      const [outer, nested] = doc.querySelectorAll('mtable')
      expect(outer.children).toHaveLength(2)
      for (const row of outer.children) {
        expect([...row.children].map(cell => [cell.getAttribute('class'), cell.getAttribute('style')])).toEqual([
          ['mtr-glue', null], [null, 'text-align:right'], [null, 'text-align:left'],
          ['mtr-glue', null], ['mml-eqn-num', null],
        ])
      }
      expect(nested.children).toHaveLength(2)
      for (const row of nested.children) {
        expect([...row.children].map(cell => cell.getAttribute('style'))).toEqual(['text-align:right', 'text-align:left'])
      }
      expect(doc.querySelector('annotation')?.textContent).toBe(source + '\n')
      expect(doc.querySelector('template')?.content.querySelector('code')?.textContent).toBe(source + '\n')
    })
  it.each(['aligned', 'align*', 'align', 'alignedat', 'alignat', 'alignat*'])(
    'aligns the remaining cells when %s omits trailing columns', async env => {
      const arg = env.includes('at') ? '{2}' : ''
      const source = String.raw`\begin{${env}}${arg} E &= mc^2 & z &= 42 \\ f(x) &= y \\ z \end{${env}}`
      const doc = await render(['```math', source, '```'].join('\n'))
      const table = doc.querySelector('mtable[columnalign="right left right left"]')!
      const pair = ['text-align:right', 'text-align:left']
      expect([...table.children].map(row => [...row.children]
        .filter(cell => !cell.hasAttribute('class')).map(cell => cell.getAttribute('style'))))
        .toEqual([[...pair, ...pair], pair, [pair[0]]])
      expect(table.querySelector('.mtr-glue[style], .mml-eqn-num[style]')).toBeNull()
      expect(doc.querySelector('annotation')?.textContent).toBe(source + '\n')
    })
  it('honors an unpaired final right column without restyling a mixed-alignment array', async () => {
    const aligned = String.raw`\begin{aligned} E &= mc^2 & z \\ f(x) &= y \end{aligned}`
    const array = String.raw`\begin{array}{rlc} a & b & c \\ x & y & z \end{array}`
    const doc = await render(['```math', aligned, '```', '', '```math', array, '```'].join('\n'))
    const [odd, mixed] = doc.querySelectorAll('mtable')
    expect(odd.getAttribute('columnalign')).toBe('right left right')
    expect([...odd.querySelectorAll('mtd')].map(cell => cell.getAttribute('style'))).toEqual([
      'text-align:right', 'text-align:left', 'text-align:right', 'text-align:right', 'text-align:left',
    ])
    expect(mixed.getAttribute('columnalign')).toBe('right left center')
    expect(mixed.querySelector('mtd[style]')).toBeNull()
  })
  it('retains malformed, external and oversized math as numbered literal source', async () => {
    for (const source of [String.raw`\frac{`, String.raw`\href{https://example.test}{x}`, 'x'.repeat(17000)]) {
      const doc = await render(['```math', source, '```'].join('\n'))
      expect(doc.querySelector('math, [href], [src]')).toBeNull()
      expect(doc.querySelector('code')?.textContent).toBe(source + '\n')
      expect(labels(doc)).toEqual([[2,'block']])
    }
  })
  it('keeps a later math block eligible after a single oversized fence', async () => {
    const oversized = 'x'.repeat(256 * 1024 + 1)
    const doc = await render(['```math', oversized, '```', '', '```math', String.raw`\frac{1}{2}`, '```'].join('\n'))
    expect(doc.querySelector('pre code')?.textContent).toBe(oversized + '\n')
    expect(doc.querySelector('math mfrac')).not.toBeNull()
  })
  it('preserves multiline highlight spans, indented code and nested block line origins', async () => {
    const doc = await render('> - one\n>   - two\n\n```js\n/* one\n  two */ const y = 1\n```\n\n    raw\n    next')
    expect(labels(doc)).toEqual([[1,'source'],[2,'source'],[1,'snippet'],[2,'snippet'],[9,'source'],[10,'source']])
    expect(doc.querySelector('code')?.textContent).toBe('/* one\n  two */ const y = 1\n')
  })
})

it('retains ordinary soft-break whitespace and anchors the following first grapheme in tight lists', async () => {
  const source = '- a first row\n  **🧑🏽‍💻 continues** on this line'
  const on = (await render(source)).querySelector('li')!
  const off = (await render(source, false)).querySelector('li')!
  expect(on.textContent).toBe(off.textContent)
  expect(on.querySelector('br')).toBeNull()
  expect(on.querySelector('.ql-soft-start')?.previousSibling?.textContent).toBe('🧑🏽‍💻')
  expect(on.querySelector('.ql-line-end')).not.toBeNull()
})

it.each([true, false])('bounds line anchors while keeping rich content beyond 4,096 source lines (enabled %s)', async enabled => {
  const source = '# Early\n' + '\n'.repeat(4095) + '# Final\n\n**Still formatted**'
  const doc = await render(source, enabled)
  expect([...doc.querySelectorAll('h1')].map(h => h.textContent)).toEqual(['Early', 'Final'])
  expect(doc.querySelector('strong')?.textContent).toBe('Still formatted')
  expect(labels(doc)).toEqual(enabled ? [[1, 'source']] : [])
  expect(doc.body.textContent?.includes('first 4,096')).toBe(enabled)
})
