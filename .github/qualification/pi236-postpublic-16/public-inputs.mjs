// Public byte custody and stored-ZIP checks. No package is installed here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { crc32 } from 'node:zlib'

export const inventory = [
  "INSTALL-UPGRADE-ROLLBACK.md",
  "MarkWriter-2.36.16-debian-13-x64-dolphin-preview.deb",
  "MarkWriter-2.36.16-debian-13-x64-sushi-preview.zip",
  "MarkWriter-2.36.16-macos-arm64.dmg",
  "MarkWriter-2.36.16-samples.zip",
  "MarkWriter-2.36.16-ubuntu-26.04-x64-dolphin-preview.deb",
  "MarkWriter-2.36.16-ubuntu-26.04-x64-sushi-preview.zip",
  "MarkWriter-2.36.16-ubuntu-26.04-x64.deb",
  "MarkWriter-2.36.16-windows-x64.exe",
  "SHA256SUMS",
  "THIRD_PARTY_NOTICES.txt",
  "dolphin-debian.preview.json",
  "dolphin.preview.json",
  "explorer.preview.json",
  "macos-arm64.manifest.json",
  "macos-finder-acceptance.json",
  "release-manifest.json",
  "sushi-debian.preview.json",
  "sushi.preview.json",
  "ubuntu-26.04-x64.manifest.json",
  "windows-x64.manifest.json"
]
export const version = '2.36.16'
export const releaseURL = 'https://github.com/rheiger/markWriter/releases/tag/v2.36.16'
const downloads = 'https://github.com/rheiger/markWriter/releases/download/v2.36.16/'
export const installerName = 'MarkWriter-2.36.16-windows-x64.exe'
export const sampleName = 'MarkWriter-2.36.16-samples.zip'
export const manifestName = 'windows-x64.manifest.json'
const names = ['SHA256SUMS', manifestName, installerName, sampleName]
export const sha256 = data => createHash('sha256').update(data).digest('hex')
const shaPattern = /^[0-9a-f]{64}$/
const allowed = /^[A-Za-z0-9._-]+$/
const plain = name => allowed.test(name) && name !== '.' && name !== '..'

export function approvedIndex(index, source, url) {
  assert.match(source ?? '', /^[0-9a-f]{40}$/, 'Full separately approved release SHA required')
  assert.equal(url, releaseURL, 'Use the public repository release tag URL')
  assert.ok(!['4f2d8757affcdd571581c1938dbcf17361753759', '1461e8bcdf3f1c43423e208ab5031d3b1d671876', '62caffd85ef2e4982ca61e799ad206b944449299', '6f5551aefbe5da93e9919a79c696ac29b7f7ec04', '22b95e788de5afef8aea140fdc0833c1c67024c1', 'aae425f0656ce112e113bf03e7be4dccb5ac4f80', 'c9b0fa8a130da75e42d73888992e0f081279120a', '0b30352ecd2a95a464c28c4b02fd46fc81ff97d2', 'b0ca28c54f81d69f4b7ca4f272e05f1ca194f06e', '055d266424a9bd1c295c7cef64129cab66792d4a', '6a8fda8fe57e7309bf84bc5c36e69296c066c89c', '4572b96afd4d19b32c19b265dff79e9a1ea8845c', 'a0f004b844fc20e8f100b63189667f5173419091', 'c58120ea02df1ef5ae2780676f729943f9070254', '8c8d817778ae4c83f103af9dc6eaed8511ca651d', '7ffe2fbbefde75504f4eecb53b1f09615bd538b0', '23e514a9b6b6a08f602341772cdf0f515744b77f', '9af4e460d663f89a2534c409f48f799116d62c53', '23e8d945e84068c90cf0325b5b442ab92ba0df32'].includes(source), 'Retired release source')
  assert.equal(index.passed, true, 'Requires a passing independent release inventory')
  assert.equal(index.kind, 'reviewed-public-inventory', 'Requires sanitized reviewed public pins')
  assert.deepEqual(index.identity, { phase: 'tagged', version, source })
  assert.equal(Object.keys(index.files).length, 21, 'Expected all 21 2.36.16 release assets')
  assert.deepEqual(Object.keys(index.files).sort(), inventory, 'Exact release inventory required')
  assert.deepEqual(index.files[sampleName], { size: 21939, sha256: 'a806cef8ec9879287d06f8d04a071921100874fe84405985ec2db6a40020bf80' })
  for (const [name, pin] of Object.entries(index.files)) {
    assert.ok(plain(name) && Number.isSafeInteger(pin.size) && pin.size > 0 && shaPattern.test(pin.sha256),
      'Invalid pinned release asset record')
  }
  for (const name of names) assert.ok(Object.hasOwn(index.files, name), 'Missing public asset pin')
  assert.ok(!['e1637da52486b08915353bbddd23087d534ccd821d896770297921d9cd952c8a', 'e3037f423446e7cfa86d220a04447fae0f26b0c4a8852d00a0e4b2f2951e973d', '883a922772fff4899275964b8e8c846010c22d15942b26505906cf02dc57bf21', 'e07ceb74d6d184dcf02e4056685cd3a450f2f5997edb6182cd65513238dec3b3', '8b0644834a45d0fb56cf2f10e96014134e191fac26a217a108f30e0dcdf8dfd2', '8aacb04556b83d521c830bbf74bb153f444a1bad8c1b21738807507125a506ad', '1dba0c8737c04c33f18a6975f79a69bea65d8befdb2fde7934f2c468d4b73def', '3be841b31f69fe7b58c6c043a1c36b31634c3908b6becf2e74ca89d67cfbf82c', '0897b83c438afc2949f9fb9c8e78243c69f5531fe28c24ca87c809fcd46fa30c', '1a147135aebeb25e12c18a5e5a99235e785b93d301eb2ddc724d5ac4ed1c91e7'].includes(index.files[installerName].sha256), 'Retired installer')
  return index.files
}

function agree(data, pin) {
  assert.ok(Buffer.isBuffer(data) && data.length === pin.size && sha256(data) === pin.sha256,
    'Public bytes differ from the independent pin')
}

export function checkSums(data, pins) {
  agree(data, pins.SHA256SUMS)
  const rows = data.toString('utf8').split('\n')
  assert.equal(rows.pop(), '', 'Expected terminal checksum newline')
  const observed = new Map()
  for (const line of rows) {
    const match = /^([0-9a-f]{64})  ([A-Za-z0-9._-]+)$/.exec(line)
    assert.ok(match && plain(match[2]) && !observed.has(match[2]), 'Invalid or repeated checksum entry')
    observed.set(match[2], match[1])
  }
  assert.equal(observed.size, Object.keys(pins).length - 1)
  for (const [name, pin] of Object.entries(pins)) {
    if (name !== 'SHA256SUMS') assert.equal(observed.get(name), pin.sha256, 'Published checksum differs from the independent pin')
  }
}

export function sampleEntries(zip) {
  assert.ok(zip.length >= 22 && zip.length <= 16 * 1024 * 1024, 'Sample archive length out of bounds')
  const end = zip.length - 22
  assert.equal(zip.readUInt32LE(end), 0x06054b50, 'Expected an unspanned ZIP with no comment')
  assert.equal(zip.readUInt32LE(end + 4), 0)
  assert.equal(zip.readUInt16LE(end + 8), 51)
  assert.equal(zip.readUInt16LE(end + 10), 51)
  assert.equal(zip.readUInt16LE(end + 20), 0)
  const central = zip.readUInt32LE(end + 16)
  assert.equal(central + zip.readUInt32LE(end + 12), end, 'Central directory bounds differ')
  const result = new Map()
  let offset = central
  let expectedLocal = 0
  while (offset < end) {
    assert.ok(offset + 46 <= end && zip.readUInt32LE(offset) === 0x02014b50, 'Malformed central record')
    assert.equal(zip.readUInt32LE(offset + 8), 0, 'Samples are stored without flags or compression')
    const checksum = zip.readUInt32LE(offset + 16)
    const size = zip.readUInt32LE(offset + 24)
    assert.equal(zip.readUInt32LE(offset + 20), size)
    const length = zip.readUInt16LE(offset + 28)
    assert.equal(zip.readUInt32LE(offset + 30), 0, 'Unexpected ZIP extra/comment')
    assert.equal(zip.readUInt16LE(offset + 34), 0)
    const local = zip.readUInt32LE(offset + 42)
    assert.ok(offset + 46 + length <= end && local === expectedLocal && local + 30 + length + size <= central)
    const nameBytes = zip.subarray(offset + 46, offset + 46 + length)
    const name = nameBytes.toString('utf8')
    assert.ok(plain(name) && !result.has(name), 'Unsafe or repeated sample entry')
    assert.equal(zip.readUInt32LE(local), 0x04034b50)
    assert.equal(zip.readUInt32LE(local + 6), 0)
    assert.equal(zip.readUInt32LE(local + 14), checksum)
    assert.equal(zip.readUInt32LE(local + 18), size)
    assert.equal(zip.readUInt32LE(local + 22), size)
    assert.equal(zip.readUInt16LE(local + 26), length)
    assert.equal(zip.readUInt16LE(local + 28), 0)
    assert.ok(zip.subarray(local + 30, local + 30 + length).equals(nameBytes))
    const data = zip.subarray(local + 30 + length, local + 30 + length + size)
    assert.equal(crc32(data), checksum, 'Sample member CRC mismatch')
    result.set(name, data)
    expectedLocal = local + 30 + length + size
    offset += 46 + length
  }
  assert.equal(result.size, 51)
  assert.equal(expectedLocal, central, 'Unexpected data before sample central directory')
  return result
}

export function verifyFiles(files, index, source, url, expectedEntries) {
  const pins = approvedIndex(index, source, url)
  for (const name of names) agree(files[name], pins[name])
  checkSums(files.SHA256SUMS, pins)
  const manifest = JSON.parse(files[manifestName].toString('utf8'))
  assert.equal(manifest.source, source)
  assert.equal(manifest.version, version)
  assert.equal(manifest.platform, 'windows-x64')
  assert.deepEqual(manifest.asset, { name: installerName, ...pins[installerName] })
  assert.equal(manifest.binaryInspection.format, 'PE')
  assert.equal(manifest.binaryInspection.architecture, 'x64')
  assert.match(manifest.binaryInspection.sha256, shaPattern)
  assert.deepEqual(manifest.signing, { status: 'unsigned', authenticode: 'NotSigned', trusted: false })
  const entries = sampleEntries(files[sampleName])
  if (expectedEntries) {
    assert.equal(expectedEntries.length, 51)
    for (const item of expectedEntries) {
      assert.ok(entries.get(item.name)?.equals(item.data), 'Reviewed sample member bytes differ: ' + item.name)
    }
  }
  return {
    source, releaseURL: url, version,
    installerSha256: pins[installerName].sha256, installedExecutableSha256: manifest.binaryInspection.sha256,
    checksumsSha256: pins.SHA256SUMS.sha256, windowsManifestSha256: pins[manifestName].sha256,
    sampleSha256: pins[sampleName].sha256, sampleSize: pins[sampleName].size, sampleMembers: entries.size,
  }
}

async function download(name, pin) {
  const response = await fetch(downloads + name, { signal: AbortSignal.timeout(60_000) })
  assert.ok(response.ok && response.body, 'Anonymous GitHub release download failed')
  const chunks = []
  let count = 0
  for await (const chunk of response.body) {
    count += chunk.length
    assert.ok(count <= pin.size, 'Public response exceeded the independently pinned size')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function stagePublic(index, source, url, output) {
  const pins = approvedIndex(index, source, url)
  const files = {}
  files.SHA256SUMS = await download('SHA256SUMS', pins.SHA256SUMS)
  checkSums(files.SHA256SUMS, pins)
  for (const name of names.slice(1)) files[name] = await download(name, pins[name])
  const verified = verifyFiles(files, index, source, url)
  await mkdir(output)
  for (const name of names) await writeFile(join(output, name), files[name], { flag: 'wx' })
  await writeFile(join(output, 'verified-input.json'), JSON.stringify(verified, null, 2) + '\n', { flag: 'wx' })
  return verified
}

export async function readStage(directory, index, source, url, expectedEntries) {
  const files = {}
  for (const name of names) files[name] = await readFile(join(directory, name))
  return { files, verified: verifyFiles(files, index, source, url, expectedEntries) }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  assert.equal(process.argv.length, 6, 'Usage: node public-inputs.mjs REVIEWED-INDEX SOURCE RELEASE-URL NEW-OUTPUT')
  const [plan, source, url, output] = process.argv.slice(2)
  const index = JSON.parse(await readFile(plan, 'utf8'))
  process.stdout.write(JSON.stringify(await stagePublic(index, source, url, output), null, 2) + '\n')
}

