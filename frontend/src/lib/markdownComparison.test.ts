import { describe, expect, it } from 'vitest'
import { captureComparison, compareMarkdown, comparisonContext } from './markdownComparison'
import { restoreSnapshot } from './session'

function rows(saved: string, current: string) {
  const result = compareMarkdown(saved, current)
  if ('message' in result) throw new Error(result.message)
  return result.rows
}

describe('raw Markdown comparison', () => {
  it('aligns repeated lines across separated edits and retains two lines of context on each side', () => {
    const source = 'before\nrepeat\nrepeat\nA\nB\nC\nD\nE\nrepeat\nrepeat\nafter'
    const diff = rows(source, source.replace('before', 'first').replace('after', 'last'))
    expect(diff.filter(row => row.changed).map(row => [row.saved?.text, row.current?.text])).toEqual([['before', 'first'], ['after', 'last']])
    expect(comparisonContext(diff)).toEqual([...diff.slice(0, 3), 5, ...diff.slice(-3)])
  })
  it('preserves exact raw text, trailing spaces, empty lines, tabs, CR, CRLF, LF and a missing final newline', () => {
    const original = 'soft\r\nwrapped  \r\n\r\n\tlist\rsolo\n'
    const current = 'soft\nwrapped  \r\n\r\n\tlist\rsolo'
    const diff = rows(original, current)
    expect(diff.map(row => row.changed)).toEqual([true, false, false, false, true])
    expect(diff.map(row => row.saved?.text)).toEqual(['soft', 'wrapped  ', '', '\tlist', 'solo'])
    expect(diff.map(row => row.current?.ending)).toEqual(['LF', 'CRLF', 'CRLF', 'CR', 'No newline'])
    expect(rows('', '\n')).toEqual([{ changed: true, current: { number: 1, text: '', ending: 'LF' }, saved: undefined }])
    expect(rows('one', '')[0].current).toBeUndefined()
  })
  it('keeps a known external conflict baseline and reports unavailable for recovery without one', async () => {
    const dirty = { id: 'a', title: 'draft', isDirty: true, content: 'unsaved', path: '/draft.md', lastModified: new Date() }
    for (const savedContent of [undefined, 'saved']) {
      const session = await restoreSnapshot({ version: 1, documents: [{ ...dirty, savedContent }] }, true, async () => ({ content: 'outside' }))
      const captured = captureComparison(session.documents[0])
      expect(captured).toMatchObject({ current: 'unsaved', original: savedContent, recoveryConflict: true })
      if (savedContent === undefined) expect(compareMarkdown(captured.original, captured.current)).toHaveProperty('message')
    }
    // An empty disk matches the legacy recovery guard even if the original was externally truncated.
    // Preserve the existing file ownership and guard while reporting the missing saved bytes.
    const restored = await restoreSnapshot({ version: 1, documents: [dirty] }, true, async () => ({ content: '' }))
    expect(restored.documents[0]).toMatchObject({ path: dirty.path, savedContent: '', content: 'unsaved', isDirty: true })
    expect(captureComparison(restored.documents[0]).original).toBeUndefined()
    const again = await restoreSnapshot({ version: 1, documents: restored.documents }, true, async () => ({ content: '' }))
    expect(captureComparison(again.documents[0]).original).toBeUndefined()
    expect(captureComparison({ ...dirty, isDirty: false }).original).toBe(dirty.content)
    expect(captureComparison({ ...dirty, path: undefined, savedContent: '' }).original).toBe('')
  })
  it('bounds input scanning, matrix size and DOM rows before computing a result', () => {
    expect(compareMarkdown('a'.repeat(262145), '')).toHaveProperty('message')
    expect(compareMarkdown('', '\n'.repeat(1201))).toHaveProperty('message')
    expect(rows('\n'.repeat(1200), 'b\n'.repeat(1200))).toHaveLength(1200)
  })
})
