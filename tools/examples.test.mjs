import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

function checkWindowExercise(markdown) {
  const section = markdown.split('## Everyday editing\n')[1]?.split('\n## ')[0]
  const exercise = section?.split('\n### ').find(recipe => recipe.startsWith('Move a draft without losing Undo\n'))
  assert.ok(exercise, 'Missing draft move exercise')
  assert.ok(exercise.includes('**Help topic — Files and recovery** · `editor-gutters.md` and `source-fidelity.md`'),
    'Wrong draft move inputs or Help topic')
  for (const target of [
    '../tools/fixtures/editor-gutters/source.md',
    '../tools/fixtures/source-fidelity/installed.input.md',
    '../frontend/src/lib/windowWorkspace.test.ts',
    '../tools/window-acceptance.mjs',
  ]) assert.ok(exercise.includes(`](${target})`), `Missing draft move reference: ${target}`)

  const steps = exercise.split(/^\d+\. /m).slice(1).map(step => step.replace(/\s+/g, ' '))
  const actions = [
    ['View → Source', 'unsaved dots'],
    ['Window → New Window', '`XEditor` or `YIntro`', 'Move Tab to Window…', 'selection and unsaved dot', 'without opening a second tab'],
    ['Compare with Saved Markdown…', 'Saved Markdown', 'Current Markdown', 'Edit → Undo', 'other edit and its dot stay', 'Edit → Redo'],
    ['Undo it there', 'redo the other edit', 'Window → Close Window', 'Cancel', 'before saving'],
    ['File → Save', 'reopen the same copy', 'Discard', 'both extracted originals'],
  ]
  assert.equal(steps.length, actions.length, 'Wrong number of draft move steps')
  actions.forEach((expected, index) => {
    for (const action of expected) assert.ok(steps[index].includes(action), `Missing draft move step ${index + 1}: ${action}`)
  })
  assert.match(exercise.replace(/\s+/g, ' '), /LF with a final newline.*CRLF without a final newline/)
  assert.match(exercise, /exit Node with `\.exit`, quit the isolated app and remove/)
  return exercise
}

test('draft move checks reject wrong references and missing ownership, Undo, Cancel or reopen steps', () => {
  checkWindowExercise(guide)
  const inExercise = (from, to) => guide.replace(checkWindowExercise(guide), exercise => exercise.replace(from, to))
  for (const [correct, wrong] of [
    ['source-fidelity/installed.input.md', 'source-fidelity/installed.expected.md'],
    ['windowWorkspace.test.ts', 'session.test.ts'],
    ['tools/window-acceptance.mjs', 'tools/native-acceptance.mjs'],
  ]) assert.throws(() => checkWindowExercise(inExercise(correct, wrong)), /Missing draft move reference/)
  for (const step of ['without opening a second tab', 'Edit → Undo', 'Cancel', 'reopen the same copy']) {
    assert.throws(() => checkWindowExercise(inExercise(step, '')), /Missing draft move step/)
  }
})

test('draft move byte check uses the released samples and rejects a changed copy or original', async t => {
  const exercise = checkWindowExercise(guide)
  const setup = exercise.match(/```js\n([\s\S]*?)\n```/)?.[1]
  assert.ok(setup, 'Missing the Node byte check')
  const dir = await mkdtemp(join(tmpdir(), 'markwriter-example-move-'))
  t.after(() => rm(dir, { recursive: true }))
  const entries = new Map((await readSampleEntries()).map(({ name, data }) => [name, data]))
  for (const [name, hash] of [
    ['editor-gutters.md', 'c77f6999e534121b25b822eb85de697426aa77f2981a9bc3bacd988dab88138f'],
    ['source-fidelity.md', '20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e'],
  ]) {
    const sample = entries.get(name)
    assert.equal(createHash('sha256').update(sample).digest('hex'), hash, `${name} from the v2.40.2 archive`)
    await writeFile(join(dir, name), sample, { flag: 'wx' })
  }
  const exerciseCheck = String.raw`
    checkMove(0, false)
    checkMove(1, false)
    fs.writeFileSync('move-lf/editor-gutters.md', gutter.replace('# Editor gutter sample', '# XEditor gutter sample'))
    const editedFidelity = ('Y' + fidelity.slice(0, -1)).replaceAll('\n', '\r\n')
    fs.writeFileSync('move-crlf/source-fidelity.md', editedFidelity)
    checkMove(0, true)
    checkMove(1, true)
    fs.appendFileSync('move-crlf/source-fidelity.md', '\r\n')
    fs.appendFileSync('editor-gutters.md', '\n')
    checkMove(1, true)
  `
  const checks = execFileSync(process.execPath, ['--input-type=commonjs', '-e', setup + exerciseCheck],
    { cwd: dir, encoding: 'utf8' }).trimEnd().split('\n')
  const good = ['editor-gutters.md true true', 'source-fidelity.md true true']
  assert.deepEqual(checks, [...good, ...good, ...good, ...good, 'editor-gutters.md false true', 'source-fidelity.md true false'])
})

function checkAppearanceExercise(markdown) {
  const section = markdown.split('## Everyday editing\n')[1]?.split('\n## ')[0]
  const exercise = section?.split('\n### ').find(recipe => recipe.startsWith('Change theme and fonts independently\n'))
  assert.ok(exercise, 'Missing appearance exercise')
  assert.ok(exercise.includes('**Help topic — Appearance and settings** · `source-fidelity.md`'),
    'Wrong appearance input or Help topic')
  for (const target of [
    'development-setup.md#5-launch-with-isolated-preferences-and-recovery',
    '../tools/fixtures/source-fidelity/installed.input.md',
    '../frontend/src/components/SettingsDialog.test.tsx',
    '../tools/native-acceptance.mjs',
    '../tools/appearance-acceptance.mjs',
  ]) assert.ok(exercise.includes(`](${target})`), `Missing appearance reference: ${target}`)

  const steps = exercise.split(/^\d+\. /m).slice(1).map(step => step.replace(/\s+/g, ' '))
  const actions = [
    ['Help → User Guide → Appearance and settings', 'starting theme, both font families and both text sizes'],
    ['`Intro paragraph.`', 'unsaved dot', 'Cancel', 'match the starting values'],
    ['Light', 'Apply', 'Source', 'Split', 'WYSIWYG', 'Preview', 'still selected'],
    ['only **Source font**', 'at the same size', 'Only **Source** and the source pane', 'only **Source text size**'],
    ['only **Rendered font**', 'at the same size', 'Both source panes should keep', 'only **Rendered text size**'],
    ['Dark', 'exact `Intro` selection', 'Edit → Undo', 'tab should become clean'],
    ['relaunch with the same isolated profile', 'independent fonts in all four views', 'Undo check belongs before the restart'],
    ['Reset to Defaults', 'Apply', 'starting values', 'still match the extracted archive bytes'],
  ]
  assert.equal(steps.length, actions.length, 'Wrong number of appearance steps')
  actions.forEach((expected, index) => {
    for (const action of expected) assert.ok(steps[index].includes(action), `Missing appearance step ${index + 1}: ${action}`)
  })
  return exercise
}

test('appearance exercise checks reject wrong references and missing comparison or reset steps', () => {
  const exercise = checkAppearanceExercise(guide)
  const inExercise = (from, to) => guide.replace(exercise, recipe => recipe.replace(from, to))
  for (const [correct, wrong] of [
    ['source-fidelity/installed.input.md', 'source-fidelity/installed.expected.md'],
    ['SettingsDialog.test.tsx', 'TablePicker.test.tsx'],
    ['tools/native-acceptance.mjs', 'tools/window-acceptance.mjs'],
    ['tools/appearance-acceptance.mjs', 'tools/comparison-acceptance.mjs'],
  ]) assert.throws(() => checkAppearanceExercise(inExercise(correct, wrong)), /Missing appearance reference/)
  assert.throws(() => checkAppearanceExercise(inExercise('Help topic — Appearance and settings', 'Help topic — Files and recovery')),
    /Wrong appearance input or Help topic/)
  for (const action of ['Cancel', 'only **Source font**', 'only **Rendered font**', 'Edit → Undo',
    'relaunch with the same isolated profile', 'Reset to Defaults']) {
    assert.throws(() => checkAppearanceExercise(inExercise(action, '')), /Missing appearance step/)
  }
})
