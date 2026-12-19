import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { releasePolicy, draftReleaseArgs, rollbackBaselineFor } from './release-policy.mjs'

test('the current candidate can stage only its authorized release as a draft', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(releasePolicy.version, version)
  const baseline = rollbackBaselineFor(version)
  if (/^2\.3[7-9]\./.test(version)) {
    assert.equal(releasePolicy.publicationAuthorized, false)
    assert.throws(() => draftReleaseArgs(version, ['SHA256SUMS']), /separate reviewed release instruction/)
  } else {
    assert.ok(draftReleaseArgs(version, ['SHA256SUMS']).includes('--draft'))
  }
  assert.throws(() => draftReleaseArgs(baseline.version, ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs(version, ['../SHA256SUMS']), /Flat release asset names/)
})
