import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const project = new URL('../../', import.meta.url)
const catalog = new URL('./fixtures.json', import.meta.url)
const namePattern = /^[A-Za-z0-9._-]+$/
const isBasename = name => typeof name === 'string' && namePattern.test(name) && name !== '.' && name !== '..'

async function fileBytes(source, rootPath) {
  if (!source.split('/').every(isBasename)) throw new Error(`Invalid fixture source: ${source}`)
  const path = fileURLToPath(new URL(source, project))
  const resolved = relative(rootPath, await realpath(path))
  const info = await lstat(path)
  if (resolved === '..' || resolved.startsWith(`..${sep}`) || isAbsolute(resolved) || !info.isFile()) {
    throw new Error(`Expected a regular fixture inside the repository: ${source}`)
  }
  return readFile(path)
}

async function readFixtures() {
  const rows = JSON.parse(await readFile(catalog, 'utf8'))
  const rootPath = await realpath(project)
  const seen = new Set(['readme.md', 'license'])
  return Promise.all(rows.map(async row => {
    const { name, usage, source, text, hex } = row
    if (!isBasename(name) || seen.has(name.toLowerCase())) {
      throw new Error(`Invalid or duplicate sample fixture name: ${name}`)
    }
    seen.add(name.toLowerCase())
    if (!['sample', 'control', 'probe'].includes(usage)) {
      throw new Error(`Invalid fixture usage: ${name}`)
    }
    if ([source, text, hex].filter(value => typeof value === 'string').length !== 1) {
      throw new Error(`Expected one fixture byte source: ${name}`)
    }
    if (hex !== undefined && !/^(?:[0-9a-f]{2})+$/.test(hex)) {
      throw new Error(`Invalid hexadecimal fixture bytes: ${name}`)
    }
    const data = source !== undefined
      ? await fileBytes(source, rootPath)
      : Buffer.from(text ?? hex, text !== undefined ? 'utf8' : 'hex')
    if (data.length === 0) throw new Error(`Empty sample fixture: ${name}`)
    return { ...row, data }
  }))
}

function compareNames(a, b) {
  return Buffer.compare(Buffer.from(a.name), Buffer.from(b.name))
}

function archiveReadme(introduction, fixtures) {
  const rows = fixtures.map(({ name, usage, finder, expected }) =>
    `| \`${name}\` | ${usage === 'control' ? 'Control' : 'Sample'} | ${finder} | ${expected} |`)
  return Buffer.from([
    introduction.trimEnd(),
    '',
    '## Sample inventory',
    '',
    '| Filename | Role | Finder routing or registration | Expected output |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n'), 'utf8')
}

export async function readSampleEntries() {
  const [fixtures, introduction, license] = await Promise.all([
    readFixtures(),
    readFile(new URL('./README.md', import.meta.url), 'utf8'),
    readFile(new URL('LICENSE', project)),
  ])
  const downloadable = fixtures.filter(fixture => fixture.usage !== 'probe').sort(compareNames)
  return [
    ...downloadable.map(({ name, data }) => ({ name, data })),
    { name: 'README.md', data: archiveReadme(introduction, downloadable) },
    { name: 'LICENSE', data: license },
  ].sort(compareNames)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [output] = process.argv.slice(2)
  if (!output || process.argv.length !== 3) {
    throw new Error('Usage: node tools/samples/fixtures.mjs NEW_PROBE_DIRECTORY')
  }
  const fixtures = await readFixtures()
  await mkdir(output)
  await Promise.all(fixtures.map(({ name, data }) =>
    writeFile(join(output, name), data, { flag: 'wx' })))
}
