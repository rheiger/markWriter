import assert from 'node:assert/strict'

// The maintainer authorized this stable release after installed qualification.
export const releasePolicy = Object.freeze({ version: '2.34.0', publicationAuthorized: true, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.34.0.md' })

export const rollbackBaseline = Object.freeze({
  version: '2.33.3',
  source: 'c0d8cf4de07f73499a0258b4580c0606197100ce',
  packages: {
    'macos-arm64': {
      packageSha256: 'e3e9853eacf5ca35b06c9141f0ce544693bb96bc7dd587e031e00cc802025bca',
      executableSha256: '2259097226dd3d0e7800d18d662456d67b5fa92425ccebb2856ccacd80e23318',
    },
    'windows-x64': {
      packageSha256: '98108a102e91dafd38f2824dfeb3aefac705980174c2ba600df3d3a25076fddd',
      executableSha256: 'cf68be313a4e80e85733acb9877241d8da5a860d79cd45dbf61bb43b9508346b',
    },
    'ubuntu-26.04-x64': {
      packageSha256: 'dd99995acc018e8aedadceb2a87db0f0657c6469b71a81c1e534cfa92fdc97ce',
      executableSha256: '974a4da026aaeac5a9dd85cc4060dfd7ecd00bf7e48514a5a1fa37fd52d71b80',
    },
  },
})

export function includesNativeSampleDownload(version) {
  return /^2\.3[234]\./.test(version)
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
