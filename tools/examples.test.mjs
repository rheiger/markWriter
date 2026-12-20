import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { test } from 'node:test'
import { helpTopics } from '../frontend/src/components/HelpContent.ts'
import { readSampleEntries } from './samples/fixtures.mjs'

const index = new URL('../docs/examples.md', import.meta.url)
const text = (url) => readFile(url, 'utf8')
const guide = (await text(index)).replaceAll('\r\n', '\n')

test('examples link to local files and headings, including the linked checks', async () => {
  for (const [, target] of guide.matchAll(/\]\(([^)]+)\)/g)) {
    if (target.startsWith('https://')) continue
    const url = new URL(target, index)
    assert.ok((await stat(url)).isFile(), target)
    if (!url.hash) continue
    // These guides use simple, unique ATX headings.
    const headings = [...(await text(url)).matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
      title.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replaceAll(' ', '-'))
    assert.ok(headings.includes(url.hash.slice(1)), target)
  }
})

test('inventory covers every Help topic and recipes point to downloadable samples', async () => {
  const inventory = guide.split('## Task inventory\n')[1]
  const rows = inventory.split('\n').filter(line => line.startsWith('| ')).slice(2)
  const counts = {}
  for (const row of rows) {
    const grade = row.split('|')[3].trim()
    counts[grade] = (counts[grade] ?? 0) + 1
  }
  assert.deepEqual(counts, { Existing: 17, Partial: 5, Missing: 2, 'Non-file': 6 })
  assert.match(inventory, /17 existing, 5 partial, 2 missing\s+and 6 non-file/)
  const titles = new Set(helpTopics.map(topic => topic.title))
  assert.deepEqual(new Set(rows.map(row => row.split('|')[2].trim())), titles)

  const catalog = JSON.parse(await text(new URL('./samples/fixtures.json', import.meta.url)))
  const entries = new Set((await readSampleEntries()).map(entry => entry.name))
  const sources = new Map(catalog.filter(row => row.source).map(row => [row.name, row.source]))
  const listed = new Set()
  for (const [, name, path] of guide.matchAll(/^\| `([^`]+)` \| \[[^\]]+\]\(\.\.\/([^)]+)\)/gm)) {
    assert.ok(entries.has(name), `Not downloadable: ${name}`)
    if (sources.has(name)) assert.equal(path, sources.get(name), name)
    listed.add(name)
  }

  const section = guide.split('## Everyday editing\n')[1].split('\n## ')[0]
  const recipes = section.split('\n### ').slice(1)
  assert.ok(recipes.length >= 4)
  for (const recipe of recipes) {
    const [, topic, inputs] = recipe.match(/^\*\*Help topic — (.+?)\*\* · (.+)$/m)
    assert.ok(titles.has(topic), `Unknown Help topic: ${topic}`)
    assert.match(recipe, /\]\(\.\.\/frontend\/src\/[^)]+\.test\.tsx?\)/)
    for (const input of inputs.split(' and ')) {
      const name = input.slice(1, -1)
      assert.ok(entries.has(name) && listed.has(name) && sources.has(name), `Expected indexed download: ${input}`)
    }
  }
})

function checkTableExercise(markdown) {
  const section = markdown.split('## Everyday editing\n')[1]?.split('\n## ')[0]
  const exercise = section?.split('\n### ').find(recipe => recipe.startsWith('Undo one table cell edit\n'))
  assert.ok(exercise, 'Missing everyday table exercise')
  assert.ok(exercise.includes('**Help topic — Markdown conventions** · `source-fidelity.md`'), 'Wrong table input or topic')
  for (const target of [
    '../tools/fixtures/source-fidelity/installed.input.md',
    '../frontend/src/lib/tableCommands.test.ts',
    '../frontend/src/components/TablePicker.test.tsx',
  ]) assert.ok(exercise.includes(`](${target})`), `Missing table reference: ${target}`)
  assert.ok(exercise.includes('|  |  |\n   | --- | --- |\n   |  |  |'))
  assert.match(exercise, /\| X \|  \|[\s\S]+Undo[\s\S]+Redo[\s\S]+reopen/)
}

test('table exercise uses the released fidelity bytes and both table checks', async () => {
  checkTableExercise(guide)
  const sample = (await readSampleEntries()).find(entry => entry.name === 'source-fidelity.md')
  // v2.39.1 archive, LF with a final newline. Includes two spaces and a backslash at line ends.
  assert.equal(createHash('sha256').update(sample.data).digest('hex'),
    '20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e')
})

test('table checks reject a removed exercise or a link to a different existing fixture', () => {
  assert.throws(() => checkTableExercise(guide.replace('### Undo one table cell edit', '')), /Missing everyday table exercise/)
  const broken = guide.replaceAll('source-fidelity/installed.input.md', 'source-fidelity/installed.expected.md')
  assert.throws(() => checkTableExercise(broken), /Missing table reference/)
})
