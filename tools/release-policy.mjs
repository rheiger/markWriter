import assert from 'node:assert/strict'

// PI 2.31 requires its own explicit release authorization.
export const releasePolicy = Object.freeze({ version: '2.31.4', publicationAuthorized: false, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.31.4.md' })

export const rollbackBaseline = Object.freeze({
  version: '2.30.2',
  source: 'e5d56b7e293430ed9738addc57d02dd3a8b560d0',
  packages: {
    'macos-arm64': {
      packageSha256: 'eebe8594f0b7a2412feeef8ffd3e09e378e5bda3a1dbcc6580fb209495762e0b',
      executableSha256: 'ed43cc3d063b4f003768d5e5ac747603b84ed5e85e7aacf16575febb2cf1650e',
    },
    'windows-x64': {
      packageSha256: '949a8644844da4757650e9055feb570436aecc281282ebf57e392621b5f8f4a3',
      executableSha256: '157b42f551b02401f202ae13b20c18b2d11107dfb2f81e92acf36bc8219a87a9',
    },
    'ubuntu-26.04-x64': {
      packageSha256: '1eee6939c428344264ba384b7f393a477e9698004dad05652773433009cebef9',
      executableSha256: '1f6cd382d1924d324598a294ad58cfa51adf705f98b470e3cbca141da122f2d2',
    },
  },
})

export function draftReleaseArgs(version, names) {
  assert.equal(version, releasePolicy.version, 'Only the reviewed release version can be staged')
  assert.ok(names.length && names.every(name => /^[\w.-]+$/.test(name)), 'Flat release asset names required')
  assert.equal(releasePolicy.publicationAuthorized, true, 'Candidate publication requires a separate reviewed release instruction')
  return ['release', 'create', 'v' + version, ...names.map(name => 'release-assets/' + name),
    '--verify-tag', '--draft', '--prerelease=' + releasePolicy.prerelease,
    '--latest=' + releasePolicy.makeLatest, '--title', 'MarkWriter v' + version,
    '--notes-file', 'docs/releases/' + version + '.md']
}
