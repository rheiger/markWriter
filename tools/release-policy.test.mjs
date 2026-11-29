import { test } from 'node:test'
import assert from 'node:assert/strict'
import { releasePolicy, draftReleaseArgs } from './release-policy.mjs'

test('the 2.27.3 candidate requires new publication authorization', () => {
  assert.equal(releasePolicy.version, '2.27.3')
  assert.equal(releasePolicy.publicationAuthorized, false)
  assert.throws(() => draftReleaseArgs('2.27.3', ['SHA256SUMS']), /separate reviewed release instruction/)
  assert.throws(() => draftReleaseArgs('2.26.2', ['SHA256SUMS']), /reviewed release version/)
  assert.throws(() => draftReleaseArgs('2.27.3', ['../SHA256SUMS']), /Flat release asset names/)
})
