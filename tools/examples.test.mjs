import assert from 'node:assert/strict'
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
  assert.ok(recipes.length >= 3)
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
