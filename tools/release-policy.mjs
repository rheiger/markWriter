import assert from 'node:assert/strict'

// Draft staging only. Tagging and stable publication require separate installed reviews.
export const releasePolicy = Object.freeze({ version: '2.39.1', publicationAuthorized: false, prerelease: false, makeLatest: true, installationGuide: 'docs/install-2.39.md' })

const pi236RollbackBaseline = Object.freeze({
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

const pi237RollbackBaseline = Object.freeze({
  version: '2.36.16',
  source: '64795ad80cca27f2ec67552e80607361e932a198',
  packages: {
    'macos-arm64': {
      packageSha256: '7212963485093bdcbf4b2eb2cf8eb48846ab11c00f0629cb990959a727c7425d',
      executableSha256: '804b5b8811ddc11e8e05361208f3d62fc6d9fdf6980f2dcd962fc4476360f888',
    },
    'windows-x64': {
      packageSha256: 'a4406b3cece4a98967e75b2746f982d778960db65904ff62eae294ac4c4a5f30',
      executableSha256: 'd159b075011b901fafba0df5b331e02f3c2cb5f2d7aead38b5edd739ee11d3ed',
    },
    'ubuntu-26.04-x64': {
      packageSha256: '7a5a4188d521fdb19f22ea1d42fec9a9234ad14f39ef7ca40e544576de8f9f3e',
      executableSha256: '26ae4380a2fff40093005b6fd00219640ad52b77628346492884282780823354',
    },
  },
})

const pi238RollbackBaseline = Object.freeze({
  version: '2.37.1',
  source: 'b802069d73c7878af433ce26941cc00ae308226f',
  packages: {
    'macos-arm64': {
      packageSha256: '2d306781496e25ee5840f90ebbcd8a360ef474518d313829653d074eb455aa35',
      executableSha256: '54f994054577e023737de6960908755087a97ba65cc711f90232a19bfa167af5',
    },
    'windows-x64': {
      packageSha256: '977c2b029a228c0208f30457c0562420b78802a9bc4be0a71ce816f61e60d4bf',
      executableSha256: '166b68412c846c9d8b096b273940b2abc4fb20d441b229467c3c0c998b21808c',
    },
    'ubuntu-26.04-x64': {
      packageSha256: 'ef9e4bab0147ff488a02bf28583c4e2e5517940673d60a97ac89213be6878266',
      executableSha256: '6f1122dc3af1aa15e931e3188a765067975ac2eb8be86b08b10a30e8163b36b7',
    },
  },
})

const pi239RollbackBaseline = Object.freeze({
  version: '2.38.1',
  source: 'dd76c6856e67a9f8525f87822b014992335f2e76',
  packages: {
    'macos-arm64': {
      packageSha256: 'ac4434537a3aed1833f39e0cc64edc03ad97c2dc01f98b6d53155ec2cc442596',
      executableSha256: '6b289aed48072651dd16d32b06f1ad1dac9816b8494c4ae121035885cfe9e5f7',
    },
    'windows-x64': {
      packageSha256: '6dece3f02569c6fc9bc082ee5ce7852b2f8392d4fb150b0ee4bd77695d762a84',
      executableSha256: '3c953a9e16adc75c4b7b1fc19950de86e8d47a8dd81d997e5c5b032c1e8c6465',
    },
    'ubuntu-26.04-x64': {
      packageSha256: 'd379729a6d6c2ec52aaa09479176cba27d67f69266306835456f1a2e5997f4d0',
      executableSha256: '6d55151cdab84b058596ecc6848bedcd5dddd2e3fdf39b212d0151fa0c86af53',
    },
  },
})

export function rollbackBaselineFor(version) {
  if (version.startsWith('2.36.')) return pi236RollbackBaseline
  if (version.startsWith('2.37.')) return pi237RollbackBaseline
  if (version.startsWith('2.38.')) return pi238RollbackBaseline
  if (version.startsWith('2.39.')) return pi239RollbackBaseline
  assert.fail('No verified rollback baseline for ' + version)
}

export function includesMixedFenceRollback(version) {
  return /^2\.3[0-9]\./.test(version)
}

export function includesInstalledUpdateQualification(version) {
  const match = /^2\.(36|37|38|39)\.(\d+)$/.exec(version)
  return match !== null && (match[1] !== '36' || Number(match[2]) >= 4)
}

export function includesNativeSampleDownload(version) {
  return /^2\.3[2-9]\./.test(version)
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
