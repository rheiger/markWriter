import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { verifyReleaseAssets, peArchitecture } from './release-integrity.mjs'
import { updateReceiptPath } from './installed-update-receipts.mjs'
import { expectedPackageLicenses } from './package-licenses.mjs'

async function fixture(version = '2.1.0-alpha3') {
  const dir = await mkdtemp(join(tmpdir(), 'markwriter-manifest-'))
  const source = 'a'.repeat(40)
  const manifests = []
  for (const [platform, architecture, ext] of [
    ['macos-arm64', 'arm64', 'dmg'],
    ['windows-x64', 'x64', 'exe'],
    ['ubuntu-26.04-x64', 'x64', 'deb'],
  ]) {
    const data = Buffer.from(platform)
    const name = `MarkWriter-${version}-${platform}.${ext}`
    const packageSha256 = createHash('sha256').update(data).digest('hex')
    await writeFile(join(dir, name), data)
    manifests.push({
      version, source, platform, architecture,
      acceptance: {
        passed: true,
        packageLicenses: await expectedPackageLicenses({ platform, version, source, packageSha256 }),
      },
      signing: platform === 'macos-arm64'
        ? { status: 'ad-hoc', sealed: true, strictVerified: true }
        : { status: 'unsigned', ...(platform === 'windows-x64' ? { authenticode: 'NotSigned' } : {}) },
      iconInspection: { verified: true },
      asset: { name, size: data.length, sha256: packageSha256 },
    })
  }
  return { dir, manifests, expected: { version, source } }
}
test('accepts exact qualified bytes and rejects tampering before publication',async()=>{const f=await fixture();await verifyReleaseAssets(f.dir,f.manifests,f.expected);await writeFile(join(f.dir,f.manifests[0].asset.name),'tampered');await assert.rejects(verifyReleaseAssets(f.dir,f.manifests,f.expected))})
test('rejects mixed source, failed acceptance, wrong architectures and target substitution',async()=>{for(const change of [m=>m[0].source='b'.repeat(40),m=>m[0].acceptance.passed=false,m=>m[0].architecture='x64',m=>m[0].platform='windows-x64',m=>m[0].asset.name='../outside.dmg']){const f=await fixture();change(f.manifests);await assert.rejects(verifyReleaseAssets(f.dir,f.manifests,f.expected))}})

test('reads PE Machine instead of inferring application architecture from runner',()=>{const data=Buffer.alloc(80);data.write('MZ');data.writeUInt32LE(64,60);data.write('PE\0\0',64);data.writeUInt16LE(0x14c,68);assert.equal(peArchitecture(data),'x86');data.writeUInt16LE(0x8664,68);assert.equal(peArchitecture(data),'x64');assert.throws(()=>peArchitecture(Buffer.from('not PE')))})

test('rejects unsealed macOS bundles and missing installed icon qualification',async()=>{for(const change of [m=>delete m[0].signing,m=>m[0].signing.sealed=false,m=>m[0].signing.strictVerified=false,m=>delete m[1].iconInspection]){const f=await fixture();change(f.manifests);await assert.rejects(verifyReleaseAssets(f.dir,f.manifests,f.expected))}})

test('rejects signed Windows and Ubuntu packages', async () => {
  const windows = await fixture()
  windows.manifests[1].signing.authenticode = 'Valid'
  await assert.rejects(verifyReleaseAssets(windows.dir, windows.manifests, windows.expected), /Windows Authenticode/)

  const ubuntu = await fixture()
  ubuntu.manifests[2].signing.status = 'signed'
  await assert.rejects(verifyReleaseAssets(ubuntu.dir, ubuntu.manifests, ubuntu.expected), /must be unsigned/)
})

test('requires matching offline license bytes, paths and package checks for every installer', async () => {
  for (const change of [
    manifest => { delete manifest.acceptance.packageLicenses },
    manifest => { manifest.acceptance.packageLicenses.files[0].sha256 = 'c'.repeat(64) },
    manifest => { manifest.acceptance.packageLicenses.files[1].path = 'unrelated.txt' },
    manifest => { manifest.acceptance.packageLicenses.packageSha256 = 'd'.repeat(64) },
    manifest => { manifest.acceptance.packageLicenses.checks = [] },
  ]) {
    const { dir, manifests, expected } = await fixture()
    await verifyReleaseAssets(dir, manifests, expected)
    change(manifests[1])
    await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /Exact offline package license receipt required/)
  }
})

test('requires installed backup evidence on every target and a macOS profile rollback receipt', async () => {
  const {dir, manifests, expected} = await fixture('2.27.3')
  await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /Installed backup qualification/)
  for (const manifest of manifests) {
    const prefix = manifest.platform === 'macos-arm64' ? 'editor-export/' : ''
    manifest.acceptance.backupGenerations = {path: prefix + 'backup-generations.json', sha256: 'a'.repeat(64)}
  }
  await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /profile rollback qualification/)
  manifests[0].acceptance.backupProfileRollback = {path: 'editor-export/backup-profile-rollback.json', sha256: 'b'.repeat(64)}
  await verifyReleaseAssets(dir, manifests, expected)
  delete manifests[2].acceptance.backupGenerations
  await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /Installed backup qualification/)
})

for (const [candidate, baseline, requiresNativeSamples, requiresUpdates] of [
  ['2.30.2', '2.29.3', false],
  ['2.31.6', '2.30.2', false],
  ['2.31.9', '2.30.2', false],
  ['2.32.3', '2.31.9', true],
  ['2.33.1', '2.32.3', true],
  ['2.34.0', '2.33.3', true],
  ['2.35.1', '2.34.0', true],
  ['2.36.1', '2.35.10', true],
  ['2.36.16', '2.35.10', true, true],
  ['2.37.1', '2.36.16', true, true],
  ['2.37.9', '2.36.16', true, true],
  ['2.38.1', '2.37.1', true, true],
  ['2.38.12', '2.37.1', true, true],
  ['2.39.1', '2.38.1', true, true],
  ['2.39.12', '2.38.1', true, true],
  ['2.40.1', '2.39.1', true, true],
  ['2.40.2', '2.39.1', true, true],
  ['2.40.12', '2.39.1', true, true],
  ['2.41.1', '2.40.2', true, true],
  ['2.41.2', '2.40.2', true, true],
  ['2.41.12', '2.40.2', true, true],
]) {
  test(`requires mixed fences and v${baseline} profile rollback evidence for v${candidate}`, async () => {
    const { dir, manifests, expected } = await fixture(candidate)
    const requiresEditorEvidence = Number(candidate.split('.')[1]) >= 40
    const sha256 = 'a'.repeat(64)
    for (const manifest of manifests) {
      const macOS = manifest.platform === 'macos-arm64'
      const prefix = macOS ? 'editor-export/' : ''
      manifest.acceptance.backupGenerations = {path: prefix + 'backup-generations.json', sha256}
      manifest.acceptance.mixedFences = {
        path: prefix + 'mixed-fence-evidence.json', sha256,
        exports: {
          enabled: {path: prefix + 'mixed-fence-enabled.html', sha256},
          disabled: {path: prefix + 'mixed-fence-disabled.html', sha256},
          ...(macOS ? {globalOff: {path: prefix + 'mixed-fence-global-off.html', sha256}} : {}),
        },
      }
      if (requiresEditorEvidence) {
        manifest.acceptance.mixedFences.explicitFences = true
        if (macOS) manifest.acceptance.mixedFences.baselineVersion = baseline
        else Object.assign(manifest.acceptance, {
          source: expected.source, version: candidate, platform: manifest.platform === 'windows-x64' ? 'win32' : 'linux',
          renderedBlockInput: ['Heading 2', 'Numbered List', 'Bullet List', 'Code Block'],
        })
      }
      if (!macOS) manifest.acceptance.profileRollback = {path: 'profile-rollback.json', sha256, baselineVersion: baseline}
      if (requiresNativeSamples) {
        manifest.acceptance.editorLineNumbers = {path: prefix + 'editor-line-numbers.json', sha256, fixtureSha256: sha256}
        manifest.acceptance.sampleDownload = {path: prefix + 'sample-download.json', sha256, archiveSha256: sha256}
      }
      if (requiresUpdates) {
        manifest.acceptance.updateChecks = {
          publicVersion: baseline,
          offline: {path: updateReceiptPath(manifest.platform, 'offline'), sha256},
          online: {path: updateReceiptPath(manifest.platform, 'online'), sha256: 'b'.repeat(64)},
        }
      }
    }
    await verifyReleaseAssets(dir, manifests, expected)
    if (requiresEditorEvidence) {
      for (const change of [
        m => delete m[1].acceptance.renderedBlockInput,
        m => m[2].acceptance.renderedBlockInput.pop(),
        m => m[2].acceptance.version = baseline,
        m => m[1].acceptance.source = 'b'.repeat(40),
        m => delete m[2].acceptance.mixedFences.explicitFences,
        m => m[0].acceptance.mixedFences.baselineVersion = candidate,
        m => delete m[1].acceptance.profileRollback,
        m => delete m[0].acceptance.backupGenerations,
        m => delete m[2].acceptance.updateChecks.offline,
        m => delete m[0].acceptance.packageLicenses,
        m => m[1].acceptance.profileRollback.baselineVersion = candidate,
        m => m[2].acceptance.updateChecks.online.sha256 = m[2].acceptance.updateChecks.offline.sha256,
      ]) {
        const stale = structuredClone(manifests)
        change(stale)
        await assert.rejects(verifyReleaseAssets(dir, stale, expected))
      }
    }
    if (requiresUpdates) {
      const { updateChecks } = manifests[0].acceptance
      const { online } = updateChecks
      delete updateChecks.online
      await assert.rejects(verifyReleaseAssets(dir, manifests, expected), {
        expected: updateReceiptPath(manifests[0].platform, 'online'),
      })
      updateChecks.online = online
    }
    if (requiresNativeSamples) {
      const lineNumbers = manifests[1].acceptance.editorLineNumbers
      delete manifests[1].acceptance.editorLineNumbers
      await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /Installed editor line numbers qualification/)
      manifests[1].acceptance.editorLineNumbers = lineNumbers
      const sample = manifests[2].acceptance.sampleDownload
      delete manifests[2].acceptance.sampleDownload
      await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /Installed native sample download qualification/)
      manifests[2].acceptance.sampleDownload = sample
    }
    manifests[2].acceptance.profileRollback.baselineVersion = '2.28.3'
    await assert.rejects(verifyReleaseAssets(dir, manifests, expected), { expected: baseline })
    manifests[2].acceptance.profileRollback.baselineVersion = baseline
    delete manifests[0].acceptance.mixedFences.exports.globalOff
    await assert.rejects(verifyReleaseAssets(dir, manifests, expected), /mixed-fence HTML receipt/)
  })
}
