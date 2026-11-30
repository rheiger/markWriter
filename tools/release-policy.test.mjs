import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releasePolicy, draftReleaseArgs } from './release-policy.mjs'

test('the 2.30.2 candidate requires new publication authorization', () => {
  assert.equal(releasePolicy.version, '2.30.2')
  assert.equal(releasePolicy.publicationAuthorized, false)
  assert.throws(() => draftReleaseArgs('2.30.2', ['SHA256SUMS']), /separate reviewed release instruction/)
  assert.throws(() => draftReleaseArgs('2.29.3', ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs('2.30.2', ['../SHA256SUMS']), /Flat release asset names/)
})
