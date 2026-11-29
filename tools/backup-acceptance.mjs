import assert from 'node:assert/strict'
import { constants } from 'node:fs'
import { copyFile, lstat, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createHash } from 'node:crypto'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const originalBytes = 'Backup A.\r\n\r\nGrüße  \r\nNo final newline'
const states = Object.fromEntries(
  ['', 'B ', 'C B ', 'D C B '].map((prefix, index) =>
    ['ABCD'[index], Buffer.from(prefix + originalBytes)]),
)

export function includesBackupQualification(version) {
  const [major, minor] = version.split('.').map(Number)
  return major > 2 || (major === 2 && minor >= 27)
}

export async function readBackupHistory(profile, original) {
  const store = join(profile, 'document-backups')
  const canonical = await realpath(original)
  const entries = await readdir(store, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const matches = []
  for (const entry of entries.filter(entry => entry.isDirectory())) {
    const dir = join(store, entry.name)
    const manifest = await readFile(join(dir, 'history.json'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (!manifest) continue
    const record = JSON.parse(manifest)
    if (await realpath(record.path).catch(() => record.path) !== canonical) continue
    assert.equal(record.version, 1)
    const generations = []
    for (const generation of record.generations) {
      assert.match(generation.file, /^[a-f0-9-]{36}\.md$/i)
      const path = join(dir, generation.file)
      assert.ok((await lstat(path)).isFile(), 'The retained generation is a regular file')
      const bytes = await readFile(path)
      assert.equal(hash(bytes), generation.sha256)
      generations.push({ path, bytes, sha256: generation.sha256 })
    }
    matches.push(generations)
  }
  assert.ok(matches.length <= 1, 'Only one history owns the canonical destination')
  return matches[0] ?? []
}

export function createInstalledBackupExercise({ profile, dir, artifacts, binary, run, wait, menu, click, dialog, mode, open, close }) {
  const original = join(dir, 'backup-original.md')
  const restored = join(dir, 'backup-restored.md')
  const observations = []
  const draft = Buffer.from('Draft ' + states.D.toString())
  const basenameOfOriginal = basename(original)
  const workspace = join(profile, 'workspace.json')
  const verifyBaseline = (name, content, savedContent = content) => wait(async () => {
    const { documents } = JSON.parse(await readFile(workspace, 'utf8'))
    return documents.find(doc => doc.path?.endsWith(name) && doc.isDirty === !content.equals(savedContent) &&
      doc.content === content.toString() && doc.savedContent === savedContent.toString())
  }, 'persisted document and saved baseline: ' + name)
  const clean = () => run(`const tab = document.querySelector('[role=tab][aria-selected=true]');
    return tab?.textContent.includes(arguments[0]) && !tab.querySelector('[aria-label=Unsaved]') &&
      !document.querySelector('.status-item.loading');`, basename(original))
  const check = async (phase, current, retained) => {
    const disk = await readFile(original)
    const generations = await readBackupHistory(profile, original)
    assert.deepEqual(disk, states[current], phase + ' original')
    assert.deepEqual(generations.map(entry => entry.bytes), retained.map(state => states[state]), phase + ' complete newest-first generations')
    const observation = { phase, current, sha256: hash(disk), generations: generations.map(({ sha256 }, index) =>
      ({ state: retained[index], sha256 })) }
    observations.push(observation)
    await writeFile(join(artifacts, 'backup-generations.json'), JSON.stringify({ passed: false, observations }, null, 2) + '\n')
    return generations
  }
  const setCount = async count => {
    await menu('File', 'Settings…')
    await wait(() => run('return !!document.querySelector("dialog[open] #backup-generations")'), 'installed backup preference')
    await click(`//select[@id="backup-generations"]/option[@value="${count}"]`)
    await wait(() => run('return document.querySelector("#backup-generations")?.value === arguments[0]', String(count)), 'backup generation count selected')
    await click('//dialog//button[normalize-space(.)="Apply"]')
    await wait(async () => {
      const { config } = JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8'))
      return config.backupGenerations === count && await run('return !document.querySelector("dialog[open]")')
    }, 'applied backup preference persisted')
  }
  const edit = async prefix => {
    await run(`const editor = document.querySelector('[data-active=true] .cm-content');
      editor.focus();
      const firstLine = editor.querySelector('.cm-line');
      getSelection().collapse(firstLine.firstChild, 0);
      document.execCommand('insertText', false, arguments[0]);`, prefix)
    await wait(() => run(`return !!document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]');`),
      'ordinary source edit is dirty')
  }
  const restoreOverDirtyOriginal = async () => {
    const preservedOriginal = join(dir, 'backup-preserved-D.md')
    const preservedDraft = join(dir, 'backup-preserved-draft.md')
    await copyFile(original, preservedOriginal, constants.COPYFILE_EXCL)
    await open(original, basenameOfOriginal)
    await mode(true)
    await edit('Draft ')
    await verifyBaseline(basenameOfOriginal, draft, states.D)
    const replacement = join(dir, 'backup-replacement.tmp')
    await copyFile(restored, replacement, constants.COPYFILE_EXCL)
    await rename(replacement, original)
    await wait(() => run(`return document.querySelector('.external-change')?.textContent.includes('The file changed on disk.')`),
      'dirty owner detects external restoration')
    await menu('File', 'Save')
    await wait(() => run(`return document.querySelector('.error-message')?.textContent.includes('Save stopped.')`),
      'Save refuses to overwrite restored bytes')
    await check('dirty-owner-save-stopped', 'B', ['C', 'B'])
    await verifyBaseline(basenameOfOriginal, draft, states.D)
    await click('//div[contains(@class,"external-change")]/button[normalize-space(.)="Save a Copy…"]')
    await dialog(preservedDraft)
    await wait(async () => (await readFile(preservedDraft)).equals(draft), 'Save a Copy secured exact draft bytes')
    await click('//button[normalize-space(.)="Reload from Disk"]')
    await wait(() => run(`return !!document.querySelector('dialog[open][aria-label="Discard unsaved edits?"]')`),
      'dirty Reload asks for confirmation')
    await click('//dialog//button[normalize-space(.)="Discard and Reload"]')
    await wait(() => run('return !document.querySelector("dialog[open]")'), 'reloaded original dialog closes')
    await verifyBaseline(basenameOfOriginal, states.B)
    await check('deliberate-reload', 'B', ['C', 'B'])
    await close()
    assert.deepEqual(await readFile(preservedOriginal), states.D)
    assert.deepEqual(await readFile(preservedDraft), draft)
  }
  return {
    async rotate() {
      await setCount(2)
      await writeFile(original, states.A, { flag: 'wx' })
      await open(original, basename(original))
      await mode(true)
      await check('opened', 'A', [])
      for (const [current, retained] of [['B', ['A']], ['C', ['B', 'A']], ['D', ['C', 'B']]]) {
        await edit(current + ' ')
        await menu('File', 'Save')
        await wait(clean, 'ordinary Save acknowledged the edited state')
        await verifyBaseline(basenameOfOriginal, states[current])
        await check('save-' + current, current, retained)
      }
      await menu('File', 'Save')
      await wait(clean, 'unchanged Save completed')
      const generations = await check('repeat-D', 'D', ['C', 'B'])
      await copyFile(generations[1].path, restored, constants.COPYFILE_EXCL)
      assert.deepEqual(await readFile(restored), states.B, 'Restore to a fresh path preserves exact older bytes')
      await close()
    },
    async reopen() {
      await check('restarted', 'D', ['C', 'B'])
      assert.equal(JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).config.backupGenerations, 2)
      await open(restored, basename(restored))
      await mode(true)
      await wait(() => run(`return document.querySelector('[data-active=true] .cm-content')?.textContent.includes('B Backup A.') &&
        !document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]');`), 'ordinary app opens restored B with a clean baseline')
      assert.deepEqual(await readFile(restored), states.B)
      await verifyBaseline(basename(restored), states.B)
      await close()
      await check('restored-copy-opened', 'D', ['C', 'B'])
      await restoreOverDirtyOriginal()
      await setCount(0)
      await check('disabled', 'B', ['C', 'B'])
      await writeFile(join(artifacts, 'backup-generations.json'), JSON.stringify({
        passed: true, platform: process.platform, arch: process.arch, source: process.env.GITHUB_SHA,
        surface: 'ordinary installed app', executableSha256: hash(await readFile(binary)), observations, restoredSha256: hash(await readFile(restored)),
      }, null, 2) + '\n')
      return 'ordinary installed backup preference, exact rotation [A] → [B,A] → [C,B], unchanged Save, restore and reopen after restart, and continued dirty-tab ownership across deliberate replacement'
    },
  }
}
