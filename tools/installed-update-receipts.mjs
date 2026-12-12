import assert from 'node:assert/strict'
import { sha256 } from './profile-rollback-acceptance.mjs'
import { updateFixture, expectedUpdateDialog, verifyUpdateDialog } from './update-check-acceptance.mjs'

export function updateReceiptPath(platform, network) {
  assert.ok(['offline', 'online'].includes(network))
  if (platform === 'macos-arm64') return `updates-macos/update-check-${network}.json`
  return (network === 'online' ? 'update-online/' : '') + 'update-check-evidence.json'
}

export function verifyUpdateReceipt(receipt, { platform, network, version, publicVersion, source, executableSha256 }) {
  const nodePlatform = { 'macos-arm64': 'darwin', 'windows-x64': 'win32', 'ubuntu-26.04-x64': 'linux' }[platform]
  const mac = nodePlatform === 'darwin'
  const arch = mac ? 'arm64' : 'x64'
  assert.ok(nodePlatform)
  for (const [key, value] of Object.entries({
    network, version, source, executableSha256, platform: nodePlatform, passed: true,
    selectionPreserved: true, undoPreserved: true, retryExercised: network === 'offline',
  })) assert.equal(receipt[key], value, 'Installed update receipt mismatch for ' + key)
  if (network === 'online' || mac) assert.equal(receipt.publicVersion, publicVersion)
  if (nodePlatform === 'linux') assert.equal(receipt.ubuntu2604, true)
  if (!mac) {
    assert.equal(receipt.arch, arch)
    assert.equal(receipt.activeDocumentUnchanged, true)
    assert.equal(receipt.fixtureBytesUnchanged, true)
  }
  assert.equal(mac ? receipt.fixtureSha256 : receipt.sha256,
    sha256(mac ? 'Intro paragraph.\n' : updateFixture), 'Exact update fixture digest required')
  verifyUpdateDialog(mac ? receipt.dialog : { status: receipt.status, buttons: receipt.buttons },
    expectedUpdateDialog({ platform: nodePlatform, network, version, publicVersion, arch, osRelease: 'ID=ubuntu\nVERSION_ID="26.04"\n' }))
}

export function verifyUpdateSummary(summary, platform) {
  assert.match(summary?.publicVersion, /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/)
  for (const network of ['offline', 'online']) {
    assert.equal(summary[network]?.path, updateReceiptPath(platform, network))
    assert.match(summary[network].sha256, /^[a-f0-9]{64}$/)
  }
  assert.notEqual(summary.online.sha256, summary.offline.sha256)
}
