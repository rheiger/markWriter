import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releasePolicy, draftReleaseArgs } from './release-policy.mjs'

test('the 2.25.4 candidate requires new publication authorization', () => {
  assert.equal(releasePolicy.version, '2.25.4')
  assert.equal(releasePolicy.publicationAuthorized, false)
  assert.throws(() => draftReleaseArgs('2.25.4', ['SHA256SUMS']), /separate reviewed release instruction/)
  assert.throws(() => draftReleaseArgs('2.24.3', ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs('2.25.4', ['../SHA256SUMS']), /Flat release asset names/)
})
