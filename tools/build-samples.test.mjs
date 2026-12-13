import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readSampleEntries } from './samples/fixtures.mjs'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const catalog = JSON.parse(await readFile(join(root, 'tools/samples/fixtures.json'), 'utf8'))
const archivedNames = ['LICENSE', 'README.md', ...catalog.filter(row => row.usage !== 'probe').map(row => row.name)]
  .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))

async function temporaryDirectory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'markwriter-samples-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function digest(file) {
  return createHash('sha256').update(file).digest('hex')
}

async function unpackSamples(archive, extracted) {
  if (process.platform === 'win32') {
    const command = `
      $ErrorActionPreference = 'Stop'
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $zip = [IO.Compression.ZipFile]::OpenRead($env:MARKWRITER_TEST_ZIP)
      try {
        foreach ($entry in $zip.Entries) { $entry.FullName }
      } finally {
        $zip.Dispose()
      }
      [IO.Compression.ZipFile]::ExtractToDirectory($env:MARKWRITER_TEST_ZIP, $env:MARKWRITER_TEST_EXTRACTED)
    `
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...process.env, MARKWRITER_TEST_ZIP: archive, MARKWRITER_TEST_EXTRACTED: extracted },
    })
    return stdout.trimEnd().split(/\r?\n/)
  }
  const { stdout } = await run('unzip', ['-Z1', archive])
  await run('unzip', ['-q', archive, '-d', extracted])
  return stdout.trimEnd().split(/\r?\n/)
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

  const extracted = join(dir, 'extracted')
  assert.deepEqual(await unpackSamples(first, extracted), archivedNames)
  for (const { name, data } of await readSampleEntries()) {
    assert.deepEqual(await readFile(join(extracted, name)), data, name)
  }
  assert.deepEqual(await readFile(join(extracted, 'LICENSE')), await readFile(join(root, 'LICENSE')))
  for (const row of catalog.filter(row => row.usage !== 'probe')) {
    const source = row.source ? await readFile(join(root, row.source))
      : row.text !== undefined ? Buffer.from(row.text, 'utf8') : Buffer.from(row.hex, 'hex')
    assert.deepEqual(await readFile(join(extracted, row.name)), source, row.name)
  }
  const guide = await readFile(join(extracted, 'README.md'), 'utf8')
  assert.match(guide, /Sample inventory/)
  for (const platform of ['Debian 13 amd64', 'Ubuntu 26.04 x64']) {
    const viewer = guide.split('\n').find(line => line.startsWith('| ' + platform + ' |'))
    assert.ok(viewer?.includes('Sushi') && viewer.includes('Dolphin'), platform + ' preview companions')
  }
  const inventory = [...guide.matchAll(/^\| `([^`]+)` \| (Sample|Control) \|/gm)]
  assert.deepEqual(inventory.map(([, name]) => name), archivedNames.filter(name => name !== 'README.md' && name !== 'LICENSE'))
  for (const [, name, role] of inventory) {
    assert.equal(role, catalog.find(row => row.name === name).usage === 'control' ? 'Control' : 'Sample', name)
  }
})

function tableRows(section) {
  return section.split('\n').flatMap(line => {
    if (!line.startsWith('| `')) return []
    const [, filenames, grammar, mapping] = line.split('|').map(cell => cell.trim())
    const names = [...filenames.matchAll(/`([^`]+)`/g)].map(match => match[1])
    return names.map(name => ({ name, grammar, mapping }))
  })
}

function guideText(text) {
  // A Windows checkout can use CRLF for documentation outside the ZIP.
  return text.replaceAll('\r\n', '\n')
}

test('indexes every archive fixture and probe exactly once', async () => {
  const matrix = guideText(await readFile(join(root, 'docs/shell-preview-matrix.md'), 'utf8'))
  const index = guideText(await readFile(join(root, 'docs/sample-fixture-coverage.md'), 'utf8'))
  assert.equal(guideText(matrix.replaceAll('\n', '\r\n')), matrix)
  assert.equal(guideText(index.replaceAll('\n', '\r\n')), index)
  const prioritySection = matrix.split('## Priority cases\n')[1].split('## Other shells\n')[0]
  const priority = tableRows(prioritySection)

  const additional = tableRows(index.split('## Additional archive fixtures\n')[1].split('## Probe-only fixtures\n')[0])
  const probes = tableRows(index.split('## Probe-only fixtures\n')[1].split('## Examples beyond the archive\n')[0])
  assert.deepEqual(['LICENSE', 'README.md', ...priority.concat(additional).map(row => row.name)].sort(), archivedNames)
  assert.deepEqual(probes.map(row => row.name).sort(),
    catalog.filter(row => row.usage === 'probe').map(row => row.name).sort())

  for (const row of priority) {
    const fixture = catalog.find(entry => entry.name === row.name)
    for (const type of finderTypes(fixture.finder)) {
      assert.ok(row.mapping.includes('`' + type + '`'), `${row.name} priority matrix UTI: ${type}`)
    }
    if (fixture.finder.endsWith('markdown') || fixture.finder === 'com.markwriter.markdown-alias') continue
    for (const fragment of fixture.fragments ?? []) {
      const language = /^data-language="([a-z]+)"$/.exec(fragment)?.[1]
      if (language) assert.ok(row.grammar.includes('`' + language + '`'), `${row.name} priority matrix grammar: ${language}`)
    }
  }
})

function finderTypes(description) {
  return description.match(/\b(?:public|com|org|net)\.[a-zA-Z0-9.-]+\b/g) ?? []
}

test('keeps catalog Finder types aligned with extension declarations and custom filename tags', async () => {
  const extension = await readFile(join(root, 'native/quicklook/Info.plist'), 'utf8')
  const supported = /<key>QLSupportedContentTypes<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(extension)[1]
  const declarations = new Set([...supported.matchAll(/<string>([^<]+)<\/string>/g)].map(match => match[1]))
  const sourceTypes = await readFile(join(root, 'native/quicklook/SourceTypes.plist'), 'utf8')
  const fixtureTags = new Map(sourceTypes.split('<key>UTTypeIdentifier</key>').slice(1).map(declaration => {
    const type = /<string>([^<]+)<\/string>/.exec(declaration)[1]
    const tags = /<key>public\.filename-extension<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(declaration)[1]
    return [type, [...tags.matchAll(/<string>([^<]+)<\/string>/g)].map(match => match[1])]
  }))
  for (const fixture of catalog) {
    for (const type of finderTypes(fixture.finder)) {
      assert.ok(declarations.has(type), `${fixture.name} Finder declaration: ${type}`)
      if (fixtureTags.has(type)) {
        const suffix = fixture.name.split('.').at(-1)
        assert.ok(fixtureTags.get(type).includes(suffix), `${fixture.name} custom Finder type tag: ${type}`)
      }
    }
  }
})

test('fails without creating an archive when a required fixture is missing', async t => {
  const dir = await temporaryDirectory(t)
  const omitted = 'tools/fixtures/technical-writing-2.5.md'
  for (const path of new Set([
    'LICENSE', 'frontend/package.json', 'tools/build-samples.mjs',
    'tools/samples/fixtures.mjs', 'tools/samples/fixtures.json', 'tools/samples/README.md',
    ...catalog.flatMap(row => row.source ?? []),
  ])) {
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
