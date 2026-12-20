import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { releaseChecksFor, releasePolicy, draftReleaseArgs, rollbackBaselineFor } from './release-policy.mjs'

test('the current candidate can stage only its authorized release as a draft', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(releasePolicy.version, version)
  const baseline = rollbackBaselineFor(version)
  assert.equal(releasePolicy.publicationAuthorized, false)
  assert.throws(() => draftReleaseArgs(version, ['SHA256SUMS']), /separate reviewed release instruction/)
  assert.throws(() => draftReleaseArgs(baseline.version, ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs(version, ['../SHA256SUMS']), /Flat release asset names/)
})

test('release checks carry forward across the 2.39 to 2.40 boundary', () => {
  const { baseline, ...checks } = releaseChecksFor('2.39.1')
  assert.equal(baseline.version, '2.38.1')
  assert.deepEqual(checks, {
    mixedFenceRollback: true, sampleHelp: true, nativeSamples: true, renderedBlockInput: true,
    installedEditorEvidence: false, previewGutters: true, archivePreview: true, installedUpdates: true,
  })
  for (const candidate of ['2.40.1', '2.40.2', '2.40.12']) {
    const { baseline, ...current } = releaseChecksFor(candidate)
    assert.deepEqual(current, { ...checks, installedEditorEvidence: true })
    assert.equal(baseline.version, '2.39.1')
    assert.equal(baseline.source, '971d1a9d4296df647cd3c9b647fc52de0fd5b658')
    assert.deepEqual(Object.keys(baseline.packages).sort(), ['macos-arm64', 'ubuntu-26.04-x64', 'windows-x64'])
    for (const { packageSha256, executableSha256 } of Object.values(baseline.packages)) {
      assert.match(packageSha256, /^[a-f0-9]{64}$/)
      assert.match(executableSha256, /^[a-f0-9]{64}$/)
      assert.notEqual(packageSha256, executableSha256)
    }
  }
  assert.equal(releaseChecksFor('2.36.3').installedUpdates, false)
  assert.equal(releaseChecksFor('2.36.4').installedUpdates, true)
  assert.equal(releaseChecksFor('2.33.2').previewGutters, false)
  assert.equal(releaseChecksFor('2.33.3').previewGutters, true)
  assert.throws(() => releaseChecksFor('2.41.1'), /No verified rollback baseline/)
  assert.throws(() => releaseChecksFor('3.0.1'), /No verified rollback baseline/)
  assert.throws(() => rollbackBaselineFor('2.40.invalid'), /No verified rollback baseline/)
})
