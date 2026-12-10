import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releasePolicy, draftReleaseArgs } from './release-policy.mjs'

test('the 2.35.8 candidate can stage only its authorized release as a draft', () => {
  assert.equal(releasePolicy.version, '2.35.8')
  assert.equal(releasePolicy.publicationAuthorized, true)
  assert.ok(draftReleaseArgs('2.35.8', ['SHA256SUMS']).includes('--draft'))
  assert.throws(() => draftReleaseArgs('2.34.0', ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs('2.35.8', ['../SHA256SUMS']), /Flat release asset names/)
})
