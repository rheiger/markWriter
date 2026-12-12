import assert from 'node:assert/strict'

// Draft staging only. Tagging and stable publication require separate installed reviews.
export const releasePolicy = Object.freeze({ version: '2.36.12', publicationAuthorized: true, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.36.md' })

export const rollbackBaseline = Object.freeze({
  version: '2.35.10',
  source: '23e514a9b6b6a08f602341772cdf0f515744b77f',
  packages: {
    'macos-arm64': {
      packageSha256: 'd9bcf5488e2a30313ef753c9d6d772cf5792ecb787be85c46739af1eefd143cb',
      executableSha256: 'b29b5256d99cd7b48d021c46f6fa9ad0175de0200d52ea6cdf75186c85b406f7',
    },
    'windows-x64': {
      packageSha256: '3be841b31f69fe7b58c6c043a1c36b31634c3908b6becf2e74ca89d67cfbf82c',
      executableSha256: '0aa91ae59b3f51294d0060b78fbf715ca78b3d92d749ad958ccfb358bab0b9c8',
    },
    'ubuntu-26.04-x64': {
      packageSha256: 'c2feeca391fb9dad296010bd8b3fefaceb6b30d593bbb1c27aa38f90612c4ae8',
      executableSha256: '2a915eddd5598928045a4db2e8732c1ce6b052a0edf2d69013f1bcd6cf1443bb',
    },
  },
})

export function includesNativeSampleDownload(version) {
  return /^2\.3[23456]\./.test(version)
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
