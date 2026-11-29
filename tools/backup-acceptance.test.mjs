import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { includesBackupQualification, readBackupHistory } from './backup-acceptance.mjs'

test('require installed backup qualification from 2.27 onward', () => {
  assert.equal(includesBackupQualification('2.26.2'), false)
  assert.equal(includesBackupQualification('2.27.0'), true)
  assert.equal(includesBackupQualification('2.28.1'), true)
  assert.equal(includesBackupQualification('3.0.0'), true)
})

test('installed acceptance enumerates the exact selected history and rejects damaged or ambiguous records', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'markwriter-backup-acceptance-')))
  t.after(() => rm(root, { force: true, recursive: true }))
  const profile = join(root, 'profile')
  const original = join(root, 'original.md')
  const unrelated = join(root, 'other.md')
  const history = join(profile, 'document-backups', 'owned')
  const collision = join(profile, 'document-backups', 'other')
  await writeFile(original, 'current original')
  await writeFile(unrelated, 'sentinel')
  assert.deepEqual(await readBackupHistory(profile, original), [])
  await mkdir(history, { recursive: true })
  await mkdir(collision)
  const expected = [Buffer.from('newer\r\n'), Buffer.from('')]
  const generations = []
  for (const bytes of expected) {
    const file = randomUUID() + '.md'
    generations.push({ file, sha256: createHash('sha256').update(bytes).digest('hex') })
    await writeFile(join(history, file), bytes)
  }
  const record = { version: 1, path: original, generations }
  const writeRecord = (dir, value) => writeFile(join(dir, 'history.json'), JSON.stringify(value))
  await writeRecord(history, record)
  await writeRecord(collision, { version: 1, path: unrelated, generations: [] })
  assert.deepEqual((await readBackupHistory(profile, original)).map(generation => generation.bytes), expected)

  await writeFile(join(history, generations[0].file), 'corrupted')
  await assert.rejects(() => readBackupHistory(profile, original), { code: 'ERR_ASSERTION' })
  await writeFile(join(history, generations[0].file), expected[0])
  await writeRecord(collision, { ...record, generations: [] })
  await assert.rejects(() => readBackupHistory(profile, original), /Only one history owns/)
})
