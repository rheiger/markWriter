import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256 } from './profile-rollback-acceptance.mjs'
import { updateFixture } from './update-check-acceptance.mjs'
import { verifyUpdateReceipt, verifyUpdateSummary } from './installed-update-receipts.mjs'

const identity = {
  platform: 'ubuntu-26.04-x64', network: 'online', version: '2.36.4', publicVersion: '2.35.10',
  source: 'b'.repeat(40), executableSha256: 'c'.repeat(64),
}
const receipt = {
  ...identity, platform: 'linux', arch: 'x64', passed: true, ubuntu2604: true, fixtureBytesUnchanged: true,
  activeDocumentUnchanged: true, retryExercised: false, status: 'Version 2.36.4 is up to date.',
  buttons: ['Close'], sha256: sha256(updateFixture), selectionPreserved: true, undoPreserved: true,
}

test('the online receipt binds the executable, public version, document and exact dialog', () => {
  verifyUpdateReceipt(receipt, identity)
  for (const changes of [
    { status: 'Could not check for updates.' }, { network: 'offline' }, { passed: false },
    { publicVersion: '2.36.0' }, { executableSha256: 'd'.repeat(64) }, { source: 'a'.repeat(40) },
    { undoPreserved: false }, { selectionPreserved: false }, { ubuntu2604: false }, { buttons: [] }, { sha256: '0'.repeat(64) },
  ]) assert.throws(() => verifyUpdateReceipt({ ...receipt, ...changes }, identity))
})

test('two distinct receipts are mandatory in each release manifest', () => {
  const summary = {
    publicVersion: identity.publicVersion,
    offline: { path: 'updates-macos/update-check-offline.json', sha256: 'b'.repeat(64) },
    online: { path: 'updates-macos/update-check-online.json', sha256: 'a'.repeat(64) },
  }
  verifyUpdateSummary(summary, 'macos-arm64')
  assert.throws(() => verifyUpdateSummary(summary, 'windows-x64'))
  assert.throws(() => verifyUpdateSummary({ ...summary, offline: undefined }, 'macos-arm64'))
  summary.online.sha256 = summary.offline.sha256
  assert.throws(() => verifyUpdateSummary(summary, 'macos-arm64'))
})
