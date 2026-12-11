import assert from 'node:assert/strict'

// The maintainer authorized this stable release after installed qualification.
export const releasePolicy = Object.freeze({ version: '2.35.10', publicationAuthorized: true, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.35.md' })

export const rollbackBaseline = Object.freeze({
  version: '2.34.0',
  source: 'e916c0ddd9c1b24c20e44703896f5605dbdb337b',
  packages: {
    'macos-arm64': {
      packageSha256: '0a18ac3e72001f3d8ce12b20cf39a4c4bea882be7813c75f95cf1058aae7a4ea',
      executableSha256: '8c6d6fb6791c48ac8b4159170a6bd6dd71cb86c141356e1fce5138b57dacb97e',
    },
    'windows-x64': {
      packageSha256: 'f0014516b1f05975d19b5f801290d5019545bd0dded7ca76bf06fe631c6325a9',
      executableSha256: '2383b2b5ffaf20585f1a12ea1168b56ed808d1069463d935053d4986dc0a7ced',
    },
    'ubuntu-26.04-x64': {
      packageSha256: 'c2aa334e6cdfc0b87ea6c7a0dad1200b9c0166e0a8cf5b8e70488e13889a3df1',
      executableSha256: '67952d251ab40cc48d5944416e8b0f63a9ba85f22c80157503b261820aa0f867',
    },
  },
})

export function includesNativeSampleDownload(version) {
  return /^2\.3[2345]\./.test(version)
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
