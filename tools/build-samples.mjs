#!/usr/bin/env node
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'

const sourceFiles = [
  ['LICENSE', '../LICENSE'],
  ['README.md', './samples/README.md'],
  ['mixed-fences.md', './fixtures/mixed-fences/mixed.md'],
  ['source-fidelity.md', './fixtures/source-fidelity/installed.input.md'],
  ['technical-writing.md', './fixtures/technical-writing-2.5.md'],
]

async function readEntry([name, path]) {
  const url = new URL(path, import.meta.url)
  const info = await lstat(url)
  if (!info.isFile() || info.size === 0) {
    throw new Error(`Expected a nonempty regular file at ${path}`)
  }
  return { name: Buffer.from(name), data: await readFile(url) }
}

// Small, stored ZIP entries avoid platform-specific tools, compression output,
// permissions, and timestamps. The DOS date is always 1980-01-01.
function storedZip(entries) {
  const records = []
  const directory = []
  let offset = 0

  for (const { name, data } of entries) {
    const checksum = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0) // Local file header
    local.writeUInt16LE(10, 4) // ZIP 1.0
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    records.push(local, name, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0) // Central directory entry
    central.writeUInt16LE(10, 4)
    central.writeUInt16LE(10, 6)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    directory.push(central, name)
    offset += local.length + name.length + data.length
  }

  const index = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0) // End of central directory
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...records, index, end])
}

const [destination] = process.argv.slice(2)
if (!destination || process.argv.length !== 3) {
  throw new Error('Usage: node tools/build-samples.mjs OUTPUT_DIRECTORY')
}

const { version } = JSON.parse(await readFile(new URL('../frontend/package.json', import.meta.url), 'utf8'))
if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
  throw new Error('Expected a numeric MarkWriter release version in frontend/package.json')
}

const entries = await Promise.all(sourceFiles.map(readEntry))
await mkdir(destination, { recursive: true })
const output = join(destination, `MarkWriter-${version}-samples.zip`)
await writeFile(output, storedZip(entries), { flag: 'wx' })
console.log(output)
