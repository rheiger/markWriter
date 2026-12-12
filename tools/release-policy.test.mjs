import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { releasePolicy, draftReleaseArgs, rollbackBaseline } from './release-policy.mjs'

test('the current candidate can stage only its authorized release as a draft', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(releasePolicy.version, version)
  assert.equal(rollbackBaseline.version, '2.35.10')
  assert.equal(releasePolicy.publicationAuthorized, true)
  assert.ok(draftReleaseArgs(version, ['SHA256SUMS']).includes('--draft'))
  assert.throws(() => draftReleaseArgs(rollbackBaseline.version, ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs(version, ['../SHA256SUMS']), /Flat release asset names/)
})
