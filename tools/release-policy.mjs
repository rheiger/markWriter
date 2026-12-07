import assert from 'node:assert/strict'

// PI 2.32 requires its own explicit release authorization.
export const releasePolicy = Object.freeze({ version: '2.32.3', publicationAuthorized: false, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.32.3.md' })

export const rollbackBaseline = Object.freeze({
  version: '2.31.9',
  source: '3e4e5185a698658702e9304caaa6ecbdf7e36cfa',
  packages: {
    'macos-arm64': {
      packageSha256: 'fc7cf680e82ca3b8536d2c89726798206db39a8321f5d8d554b2b80895582c35',
      executableSha256: '7d732eb0322ad092940e0f5eb6a70314f97be14ff33d98878e5fae8046ada0f1',
    },
    'windows-x64': {
      packageSha256: '2c57c14c01f99f6baf5b61d25cf2993deea65c2162159657dc20ca1551a00fc8',
      executableSha256: '8d16f5271c39edaddb75c1a281af9b895bb5aca1a02e6e019cb76381311d0658',
    },
    'ubuntu-26.04-x64': {
      packageSha256: '342aa9e587fc5b4cd817d5d839aeefc6f9c276cfc36c687efc61be4b83852313',
      executableSha256: '7d909be439b08a44f7d944a3862212a5af0a2a8e2f6f9a93858240a07240cbae',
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
