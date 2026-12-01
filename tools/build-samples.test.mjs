import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const sources = {
  LICENSE: 'LICENSE',
  'README.md': 'tools/samples/README.md',
  'mixed-fences.md': 'tools/fixtures/mixed-fences/mixed.md',
  'source-fidelity.md': 'tools/fixtures/source-fidelity/installed.input.md',
  'technical-writing.md': 'tools/fixtures/technical-writing-2.5.md',
}

async function temporaryDirectory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'markwriter-samples-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function digest(file) {
  return createHash('sha256').update(file).digest('hex')
}

test('builds a reproducible versioned ZIP with exactly the allowed source bytes', async t => {
  const dir = await temporaryDirectory(t)
  const { version } = JSON.parse(await readFile(join(root, 'frontend/package.json'), 'utf8'))
  const filename = `MarkWriter-${version}-samples.zip`
  const first = join(dir, 'first', filename)
  const second = join(dir, 'second', filename)
  await run(process.execPath, [join(root, 'tools/build-samples.mjs'), dirname(first)], { cwd: dir })
  await run(process.execPath, [join(root, 'tools/build-samples.mjs'), dirname(second)], { cwd: root })
  assert.deepEqual(await readdir(dirname(first)), [filename])
  assert.deepEqual(await readdir(dirname(second)), [filename])
  assert.equal(digest(await readFile(first)), digest(await readFile(second)))

  const { stdout } = await run('unzip', ['-Z1', first])
  assert.deepEqual(stdout.trimEnd().split(/\r?\n/), Object.keys(sources))
  const extracted = join(dir, 'extracted')
  await run('unzip', ['-q', first, '-d', extracted])
  for (const [name, source] of Object.entries(sources)) {
    assert.deepEqual(await readFile(join(extracted, name)), await readFile(join(root, source)), name)
  }
})

test('fails without creating an archive when a required fixture is missing', async t => {
  const dir = await temporaryDirectory(t)
  const omitted = sources['technical-writing.md']
  for (const path of ['frontend/package.json', 'tools/build-samples.mjs', ...Object.values(sources)]) {
    if (path === omitted) continue
    const target = join(dir, path)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(join(root, path), target)
  }
  const staging = join(dir, 'release')
  await mkdir(staging)
  await assert.rejects(
    run(process.execPath, [join(dir, 'tools/build-samples.mjs'), staging]),
    /ENOENT.*technical-writing-2\.5\.md/,
  )
  assert.deepEqual(await readdir(staging), [])
})
