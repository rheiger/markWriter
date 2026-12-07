import assert from 'node:assert/strict'

// PI 2.33 requires its own explicit release authorization.
export const releasePolicy = Object.freeze({ version: '2.33.1', publicationAuthorized: false, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.33.1.md' })

export const rollbackBaseline = Object.freeze({
  version: '2.32.3',
  source: '3f18d659db56f95f1a5f85cb3357e7c2f2e9e1aa',
  packages: {
    'macos-arm64': {
      packageSha256: 'ea6e14fdec99a8f3ebcc115092e90dbe6b95b17cca0b31a314a9b00976d62e15',
      executableSha256: '6fef4e7308affb399ad838f7f2dbd674b5715c9599be1a8a23fd8d270a3ca21c',
    },
    'windows-x64': {
      packageSha256: '426810bbf1fec1fcf2c92dc5486efd9a69e4908a2ce0f18497c3637f34be660a',
      executableSha256: 'b31e5ec332ffd5d4e1a9fb30cb853e7a1dee7f142772f9e09720d7da2c3b1fbf',
    },
    'ubuntu-26.04-x64': {
      packageSha256: '1f64ef6ee0371856d712d231f375d0a698d5ef91ab5d6f894002c5ace0a0b8c1',
      executableSha256: 'ed089e6ad81f432f9503226b13de3e47fe3df346b8ed9d371fdb76553ce0758a',
    },
  },
})

export function includesNativeSampleDownload(version) {
  return /^2\.3[23]\./.test(version)
}

export function draftReleaseArgs(version, names) {
  assert.equal(version, releasePolicy.version, 'Only the reviewed release version can be staged')
  assert.ok(names.length && names.every(name => /^[\w.-]+$/.test(name)), 'Flat release asset names required')
  assert.equal(releasePolicy.publicationAuthorized, true, 'Candidate publication requires a separate reviewed release instruction')
  return ['release', 'create', 'v' + version, ...names.map(name => 'release-assets/' + name),
    '--verify-tag', '--draft', '--prerelease=' + releasePolicy.prerelease,
    '--latest=' + releasePolicy.makeLatest, '--title', 'MarkWriter v' + version,
    '--notes-file', 'docs/releases/' + version + '.md']
}
