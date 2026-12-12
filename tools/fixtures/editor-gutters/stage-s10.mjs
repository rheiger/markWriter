import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [output] = process.argv.slice(2)
if (!output || process.argv.length !== 3) {
  throw new Error('Usage: node tools/fixtures/editor-gutters/stage-s10.mjs NEW_DIRECTORY')
}
const canonical = await readFile(new URL('./source.md', import.meta.url), 'utf8')
if (canonical.includes('\r') || !canonical.endsWith('\n') || canonical.endsWith('\n\n')) {
  throw new Error('Expected an LF fixture with one final newline')
}

const fixtures = new Map()
for (const [kind, eol] of [['lf', '\n'], ['crlf', '\r\n']]) {
  fixtures.set(`editor-gutters-${kind}.md`, canonical.replaceAll('\n', eol))
  fixtures.set(`editor-gutters-${kind}-no-eol.md`, canonical.slice(0, -1).replaceAll('\n', eol))
}

// In Finder four visible headings share one page. In Source the authored
// blank lines make this a full-document width check even off the viewport.
const transitions = new Map([
  [9, '# First boundary'], [10, '# Second boundary'],
  [99, '# Third boundary'], [100, '# Fourth boundary'],
])
fixtures.set('editor-gutters-boundaries.md', Array.from({ length: 100 }, (_, index) =>
  transitions.get(index + 1) ?? '').join('\n'))
for (const count of [9, 99]) {
  fixtures.set(`editor-gutters-${count}.md`, Array.from({ length: count }, (_, index) =>
    index === 1 ? '' : `Physical line ${index + 1}`).join('\r\n'))
}

await mkdir(output)
const sums = []
for (const [name, source] of fixtures) {
  const bytes = Buffer.from(source, 'utf8')
  await writeFile(join(output, name), bytes, { flag: 'wx' })
  sums.push(`${createHash('sha256').update(bytes).digest('hex')}  ${name}`)
}
await writeFile(join(output, 'SHA256SUMS'), sums.join('\n') + '\n', { flag: 'wx' })
