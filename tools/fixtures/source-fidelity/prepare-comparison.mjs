// Seed a disposable native workspace so recovery carries exact Markdown bytes into the editor.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const input = await readFile(new URL('./installed.input.md', import.meta.url), 'utf8')
const edited = await readFile(new URL('./installed.expected.md', import.meta.url), 'utf8')
const profile = await mkdtemp(join(tmpdir(), 'markwriter-comparison-'))
const documents = []
for (const [id, content] of [
  ['separated', edited.replace('Last line.', 'Last edited line.')],
  ['line-endings', input.replace('\n', '\r\n').slice(0, -1)],
]) {
  const title = id + '.md'
  const path = join(profile, title)
  await writeFile(path, input)
  documents.push({ id, title, path, savedContent: input, content, isDirty: true, mode: 'markdown' })
}

// A legacy snapshot whose original file disappeared before its saved baseline was recorded.
documents.push({
  id: 'missing',
  title: 'missing.md',
  path: join(profile, 'missing.md'),
  content: 'Recovered draft.\n',
  isDirty: true,
  mode: 'markdown',
})

await writeFile(join(profile, 'workspace.json'), JSON.stringify({
  version: 1, activeId: 'separated', documents, fileViews: [],
}))
console.log(profile)
