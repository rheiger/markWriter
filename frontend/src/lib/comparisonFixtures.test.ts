import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { restoreSnapshot } from './session'

it('restores the desktop comparison fixtures with exact edits, endings and baseline availability', async () => {
  const dir = '../tools/fixtures/source-fidelity'
  const root = await mkdtemp(join(tmpdir(), 'comparison-fixture-test-'))
  try {
    const profile = execFileSync(process.execPath, [dir + '/prepare-comparison.mjs'], {
      encoding: 'utf8', env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root },
    }).trimEnd()
    const input = await readFile(dir + '/installed.input.md', 'utf8')
    const snapshot = JSON.parse(await readFile(join(profile, 'workspace.json'), 'utf8'))
    const restored = await restoreSnapshot(snapshot, false, async path => ({ content: await readFile(path, 'utf8') }))
    expect(restored.activeId).toBe('separated')
    const [separated, endings, missing] = restored.documents
    expect(restored.documents.map(doc => doc.id)).toEqual(['separated', 'line-endings', 'missing'])
    expect(separated).toMatchObject({ savedContent: input, path: join(profile, 'separated.md'), isDirty: true })
    const expectedLines = input.trimEnd().split('\n')
    expect(expectedLines).toHaveLength(15)
    expectedLines[0] = 'Edited Intro paragraph.'
    expectedLines[14] = 'Last edited line.'
    expect(separated.content).toBe(expectedLines.join('\n') + '\n')

    expect(endings).toMatchObject({ savedContent: input, path: join(profile, 'line-endings.md'), isDirty: true })
    expect(input).not.toContain('\r')
    expect(input.endsWith('\n')).toBe(true)
    expect(endings.content.startsWith('Intro paragraph.\r\n')).toBe(true)
    expect(endings.content.endsWith('Last line.')).toBe(true)
    expect(endings.content.replace('\r\n', '\n') + '\n').toBe(input)

    expect(missing).toMatchObject({ content: 'Recovered draft.\n', conflictPath: join(profile, 'missing.md'), isDirty: true })
    expect(missing.path).toBeUndefined()
    expect(missing.savedContent).toBeUndefined()
  } finally {
    await rm(root, { recursive: true })
  }
})
