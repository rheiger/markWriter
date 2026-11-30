import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const receiptName = 'package-licenses.json'
const sources = ['LICENSE', 'frontend/public/THIRD_PARTY_NOTICES.txt']
const layouts = {
  'macos-arm64': {
    paths: [
      'MarkWriter.app/Contents/Resources/LICENSE.txt',
      'MarkWriter.app/Contents/Resources/THIRD_PARTY_NOTICES.txt',
    ],
    checks: ['mounted DMG', 'installed app bundle'],
  },
  'windows-x64': {
    paths: ['LICENSE.txt', 'THIRD_PARTY_NOTICES.txt'],
    checks: ['installed from default NSIS setup'],
  },
  'ubuntu-26.04-x64': {
    paths: ['usr/share/doc/mark-writer/copyright', 'usr/share/doc/mark-writer/THIRD_PARTY_NOTICES.txt'],
    checks: ['extracted DEB', 'installed Debian package'],
  },
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function expectedPackageLicenses({ platform, version, source, packageSha256 }) {
  const { paths, checks } = layouts[platform]
  const files = await Promise.all(paths.map(async (path, index) => {
    const bytes = await readFile(join(root, sources[index]))
    return { path, size: bytes.length, sha256: sha256(bytes) }
  }))
  return { passed: true, platform, version, source, packageSha256, checks, files }
}

async function verifyLicenseFiles(directory, files) {
  for (const { path, size, sha256: digest } of files) {
    const location = join(directory, path)
    assert.ok((await lstat(location)).isFile(), `Expected a regular file at ${location}`)
    const bytes = await readFile(location)
    assert.equal(bytes.length, size, `License file length for ${location}`)
    assert.equal(sha256(bytes), digest, `License file SHA-256 for ${location}`)
  }
}

function command(program, args) {
  return execFileSync(program, args, { cwd: root, encoding: 'utf8' }).trim()
}

async function verifyDebianPackage(packagePath, version, files) {
  assert.notEqual(process.getuid(), 0, 'Read license files as an unprivileged user')
  assert.equal(command('dpkg-deb', ['--field', packagePath, 'Package']), 'mark-writer')
  assert.equal(command('dpkg-deb', ['--field', packagePath, 'Version']), version)
  assert.equal(command('dpkg-query', ['--show', '--showformat=${Version}', 'mark-writer']), version)
  const ownedPaths = command('dpkg-query', ['--listfiles', 'mark-writer']).split('\n')
  for (const { path } of files) {
    assert.ok(ownedPaths.includes('/' + path), `Installed DEB owns /${path}`)
  }

  const extracted = await mkdtemp(join(tmpdir(), 'markwriter-license-deb-'))
  try {
    command('dpkg-deb', ['--extract', packagePath, extracted])
    await verifyLicenseFiles(extracted, files)
  } finally {
    await rm(extracted, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [installer, installed, mounted] = process.argv.slice(2)
  const platform = {
    darwin: 'macos-arm64',
    win32: 'windows-x64',
    linux: 'ubuntu-26.04-x64',
  }[process.platform]
  const installedBinary = process.env.MARKWRITER_BINARY
  const installedRoot = installed ?? (platform === 'windows-x64' && installedBinary && dirname(installedBinary))
  assert.ok(platform && installer && installedRoot, 'Supply installer path and installed root')
  const packagePath = resolve(installer)
  const { version } = JSON.parse(await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
  const source = process.env.GITHUB_SHA ?? command('git', ['rev-parse', 'HEAD'])
  const receipt = await expectedPackageLicenses({
    platform, version, source, packageSha256: sha256(await readFile(packagePath)),
  })

  if (platform === 'macos-arm64') {
    assert.ok(mounted, 'Supply the read-only final DMG mount')
    await verifyLicenseFiles(resolve(mounted), receipt.files)
  } else if (platform === 'ubuntu-26.04-x64') {
    assert.equal(resolve(installedRoot), '/', 'Expected ordinary Ubuntu installation')
    await verifyDebianPackage(packagePath, version, receipt.files)
  }
  await verifyLicenseFiles(resolve(installedRoot), receipt.files)

  const directory = join(root, 'package-acceptance-results')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, receiptName), JSON.stringify(receipt, null, 2) + '\n')
  console.log('Verified complete project MIT license and third-party notices', receipt)
}
