import { verifyUpdateSummary } from './installed-update-receipts.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { includesBackupQualification } from './backup-acceptance.mjs'
import { expectedPackageLicenses } from './package-licenses.mjs'
import { releaseChecksFor, rollbackBaselineFor, includesMixedFenceRollback, includesNativeSampleDownload, includesInstalledUpdateQualification } from './release-policy.mjs'

export function verifyInstalledEditor(acceptance, { platform, source, version }) {
 if (!releaseChecksFor(version).installedEditorEvidence || platform === 'macos-arm64') return
 assert.equal(acceptance.source, source, 'Installed editor source')
 assert.equal(acceptance.version, version, 'Installed editor version')
 assert.equal(acceptance.platform, platform === 'windows-x64' ? 'win32' : 'linux', 'Installed editor platform')
 assert.deepEqual(acceptance.renderedBlockInput, ['Heading 2', 'Numbered List', 'Bullet List', 'Code Block'],
   'Installed rendered block input qualification required')
}

export async function verifyReleaseAssets(directory, manifests, expected) {
 const targets={'macos-arm64':['arm64','dmg'],'windows-x64':['x64','exe'],'ubuntu-26.04-x64':['x64','deb']}
 assert.equal(manifests.length,3,'Three qualified target manifests required')
 assert.deepEqual(manifests.map(m=>m.platform).sort(),Object.keys(targets).sort(),'Exact qualified target matrix required')
 assert.match(expected.source,/^[0-9a-f]{40}$/,'Full source SHA required')
 for(const m of manifests){
  assert.equal(m.version,expected.version);assert.equal(m.source,expected.source);assert.equal(m.acceptance.passed,true)
  verifyInstalledEditor(m.acceptance, m)
  assert.equal(m.iconInspection?.verified,true,'Installed native icon qualification required')
  if(m.platform==='macos-arm64'){
   assert.equal(m.signing?.status,'ad-hoc','Expected qualified ad-hoc signature')
   assert.equal(m.signing.sealed,true,'Whole macOS bundle resource seal required')
   assert.equal(m.signing.strictVerified,true,'Strict installed bundle verification required')
  } else {
   assert.equal(m.signing?.status,'unsigned','Non-macOS packages must be unsigned')
   if(m.platform==='windows-x64')assert.equal(m.signing.authenticode,'NotSigned','Windows Authenticode inspection required')
  }
  if (includesBackupQualification(expected.version)) {
   const macOS = m.platform === 'macos-arm64'
   const backup = m.acceptance.backupGenerations
   assert.equal(backup?.path, (macOS ? 'editor-export/' : '') + 'backup-generations.json', 'Installed backup qualification required')
   assert.match(backup.sha256, /^[0-9a-f]{64}$/, 'Installed backup receipt digest required')
   if (macOS && expected.version.startsWith('2.27.')) {
    const rollback = m.acceptance.backupProfileRollback
    assert.equal(rollback?.path, 'editor-export/backup-profile-rollback.json', 'Installed profile rollback qualification required')
    assert.match(rollback.sha256, /^[0-9a-f]{64}$/, 'Installed profile rollback receipt digest required')
   }
  }
  if (includesMixedFenceRollback(expected.version)) {
   const macOS = m.platform === 'macos-arm64'
   const prefix = macOS ? 'editor-export/' : ''
   const mixedFences = m.acceptance.mixedFences
   assert.equal(mixedFences?.path, prefix + 'mixed-fence-evidence.json', 'Installed mixed-fence qualification required')
   assert.match(mixedFences.sha256, /^[0-9a-f]{64}$/)
   if (releaseChecksFor(expected.version).installedEditorEvidence) {
    assert.equal(mixedFences.explicitFences, true, 'Installed explicit sed and RPM export qualification required')
    if (macOS) assert.equal(mixedFences.baselineVersion, rollbackBaselineFor(expected.version).version)
   }
   const exports = macOS ? [['enabled', 'enabled'], ['disabled', 'disabled'], ['globalOff', 'global-off']]
     : [['enabled', 'enabled'], ['disabled', 'disabled']]
   for (const [phase, suffix] of exports) {
    assert.equal(mixedFences.exports?.[phase]?.path, prefix + `mixed-fence-${suffix}.html`, 'Installed mixed-fence HTML receipt required')
    assert.match(mixedFences.exports[phase].sha256, /^[0-9a-f]{64}$/)
   }
   if (!macOS) {
    const minor = expected.version.split('.')[1]
    const legacyBaseline = {30: '2.29.3', 31: '2.30.2', 32: '2.31.9', 33: '2.32.3', 34: '2.33.3', 35: '2.34.0'}
    const baselineVersion = legacyBaseline[minor] ?? rollbackBaselineFor(expected.version).version
    const rollback = m.acceptance.profileRollback
    assert.equal(rollback?.path, 'profile-rollback.json', 'Installed profile rollback qualification required')
    assert.equal(rollback.baselineVersion, baselineVersion)
    assert.match(rollback.sha256, /^[0-9a-f]{64}$/)
   }
  }
  if (includesNativeSampleDownload(expected.version)) {
   const lineNumbers = m.acceptance.editorLineNumbers
   const prefix = m.platform === 'macos-arm64' ? 'editor-export/' : ''
   const download = m.acceptance.sampleDownload
   assert.equal(download?.path, prefix + 'sample-download.json', 'Installed native sample download qualification required')
   assert.match(download.sha256, /^[0-9a-f]{64}$/)
   assert.match(download.archiveSha256, /^[0-9a-f]{64}$/)
   assert.equal(lineNumbers?.path, prefix + 'editor-line-numbers.json', 'Installed editor line numbers qualification required')
   assert.match(lineNumbers.sha256, /^[0-9a-f]{64}$/)
   assert.match(lineNumbers.fixtureSha256, /^[0-9a-f]{64}$/)
  }
  if (includesInstalledUpdateQualification(expected.version)) {
   verifyUpdateSummary(m.acceptance.updateChecks, m.platform)
  }
  const [architecture,extension]=targets[m.platform];assert.equal(m.architecture,architecture)
  assert.equal(m.asset.name,`MarkWriter-${expected.version}-${m.platform}.${extension}`)
  const data=await readFile(join(directory,m.asset.name));assert.equal(data.length,m.asset.size)
  assert.equal(createHash('sha256').update(data).digest('hex'),m.asset.sha256,'Final asset checksum mismatch')
  assert.deepEqual(m.acceptance.packageLicenses, await expectedPackageLicenses({
   platform: m.platform, version: m.version, source: m.source, packageSha256: m.asset.sha256,
  }), 'Exact offline package license receipt required')
 }
}

export function peArchitecture(data) {
 assert.ok(data.length>=64 && data.toString('ascii',0,2)==='MZ','PE DOS header')
 const offset=data.readUInt32LE(0x3c);assert.ok(offset+6<=data.length && data.toString('ascii',offset,offset+4)==='PE\0\0','PE signature')
 const architecture={0x8664:'x64',0x14c:'x86',0xaa64:'arm64'}[data.readUInt16LE(offset+4)]
 assert.ok(architecture,'Known PE architecture required');return architecture
}
