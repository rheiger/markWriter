import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highestPublicVersion } from './public-update-version.mjs'

const release = (tag_name, extra) => ({ tag_name, draft: false, prerelease: false, ...extra })

test('public CI expectation is numeric, stable and independent of release order', () => {
  const published = [release('v2.9.99'), release('v2.10.0'), release('2.8.1')]
  for (const rows of [published, published.toReversed()]) {
    assert.equal(highestPublicVersion([...rows, release('v9.0.0', { draft: true }),
      release('v8.0.0', { prerelease: true }), release('v7.4.0-rc1'), release('6.01.0'),
      release('18446744073709551616.0.0')]), '2.10.0')
  }
  assert.throws(() => highestPublicVersion([release('v3.0'), { tag_name: 'v1.0.0' }]), /No public/)
})
