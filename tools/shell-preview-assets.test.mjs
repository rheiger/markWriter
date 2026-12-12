import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { recordShellPreviewAsset, verifyShellPreviewAssets } from './shell-preview-assets.mjs'

const source = 'a'.repeat(40)
const version = '2.35.1'
const sha = data => createHash('sha256').update(data).digest('hex')
const targets = [
  ['explorer', 'windows-x64.exe', 'Windows Server 2025 x64'],
  ['sushi', 'ubuntu-26.04-x64-sushi-preview.zip', 'Ubuntu 26.04 x64 / GNOME Sushi'],
  ['dolphin', 'ubuntu-26.04-x64-dolphin-preview.deb', 'Ubuntu 26.04 x64 / KDE Dolphin'],
  ['dolphin-debian', 'debian-13-x64-dolphin-preview.deb', 'Debian 13 amd64 / GNOME / Dolphin'],
]

async function staged(t, fixtureVersion = version, components = targets) {
  const directory = await mkdtemp(join(tmpdir(), 'markwriter-preview-assets-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  for (const [component, suffix, baseline] of components) {
    await writeFile(join(directory, `MarkWriter-${fixtureVersion}-${suffix}`), `test ${component}`)
    await recordShellPreviewAsset(directory, { version: fixtureVersion, source, component, acceptance: {
      passed: true, baseline, cases: ['installed shell preview', 'scoped cleanup'],
      assetSha256: sha(`test ${component}`), installedSha256: sha('installed fixture'),
    } })
  }
  return directory
}

test('shell preview release requires four tested artifacts from the release source', async t => {
  const directory = await staged(t)
  const results = await verifyShellPreviewAssets(directory, { version, source })
  assert.deepEqual(results.map(item => item.component), targets.map(([id]) => id))
  await assert.rejects(verifyShellPreviewAssets(directory, { version, source: 'b'.repeat(40) }), /source/)
  await rm(join(directory, 'sushi.preview.json'))
  await assert.rejects(verifyShellPreviewAssets(directory, { version, source }), /sushi\.preview\.json/)
})

test('shell preview release detects changed package bytes and rejects failed acceptance', async t => {
  const directory = await staged(t)
  await writeFile(join(directory, `MarkWriter-${version}-${targets[0][1]}`), 'test CHANGED!')
  await assert.rejects(verifyShellPreviewAssets(directory, { version, source }), /checksum/)
  await assert.rejects(recordShellPreviewAsset(directory, { version, source, component: 'explorer',
    acceptance: { passed: false, baseline: 'test', cases: ['shell launch'] },
  }), /acceptance/)
})

test('the receipt must identify the exact archive present during installed acceptance', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'markwriter-preview-assets-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, `MarkWriter-${version}-${targets[0][1]}`), 'explorer package')
  await assert.rejects(recordShellPreviewAsset(directory, { version, source, component: 'explorer',
    acceptance: { passed: true, baseline: 'test', cases: ['shell launch'],
      assetSha256: sha('different package'), installedSha256: sha('installed fixture') },
  }), /tested shell preview asset/i)
})

test('v2.34 retains its original three shell preview records', async t => {
  const previous = targets.filter(([component]) => component !== 'dolphin-debian')
  const directory = await staged(t, '2.34.0', previous)
  const records = await verifyShellPreviewAssets(directory, { version: '2.34.0', source })
  assert.deepEqual(records.map(record => record.component), previous.map(([component]) => component))
})

test('v2.35 requires the additional Debian qualification record', async t => {
  const directory = await staged(t)
  await rm(join(directory, 'dolphin-debian.preview.json'))
  await assert.rejects(verifyShellPreviewAssets(directory, { version, source }), /dolphin-debian\.preview\.json/)
})

test('Debian Sushi requires its own installed evidence starting with 2.36.2', async t => {
  const component = ['sushi-debian', 'debian-13-x64-sushi-preview.zip', 'Debian 13 amd64 / GNOME Files']
  const prior = await staged(t, '2.36.1')
  assert.equal((await verifyShellPreviewAssets(prior, { version: '2.36.1', source })).length, 4)
  const version = '2.36.2'
  const directory = await staged(t, version, [...targets, component])
  const results = await verifyShellPreviewAssets(directory, { version, source })
  assert.deepEqual(results.map(record => record.component), [...targets, component].map(([id]) => id))
  await rm(join(directory, 'sushi-debian.preview.json'))
  await assert.rejects(verifyShellPreviewAssets(directory, { version, source }), /sushi-debian\.preview\.json/)
})
