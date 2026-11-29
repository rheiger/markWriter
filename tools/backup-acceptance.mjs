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
  const crashPrefix = 'Crash probe '
  const crashDraft = Buffer.from(crashPrefix + states.D.toString())
  let crashOwner
  const basenameOfOriginal = basename(original)
  const workspace = join(profile, 'workspace.json')
  const readDocuments = async () => JSON.parse(await readFile(workspace, 'utf8')).documents
  const verifyBaseline = (name, content, savedContent = content) => wait(async () => {
    return (await readDocuments()).find(doc => doc.path?.endsWith(name) && doc.isDirty === !content.equals(savedContent) &&
      doc.content === content.toString() && doc.savedContent === savedContent.toString())
  }, 'persisted document and saved baseline: ' + name)
  const clean = () => run(`const tab = document.querySelector('[role=tab][aria-selected=true]');
    return tab?.textContent.includes(arguments[0]) && !tab.querySelector('[aria-label=Unsaved]') &&
      !document.querySelector('.status-item.loading');`, basename(original))
  const check = async (phase, current, retained, recovery) => {
    const disk = await readFile(original)
    const generations = await readBackupHistory(profile, original)
    assert.deepEqual(disk, states[current], phase + ' original')
    assert.deepEqual(generations.map(entry => entry.bytes), retained.map(state => states[state]), phase + ' complete newest-first generations')
    const observation = { phase, current, sha256: hash(disk), generations: generations.map(({ sha256 }, index) =>
      ({ state: retained[index], sha256 })), ...(recovery ? { recovery } : {}) }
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
  const retired = async () => {
    const tabsGone = await run(`return ![...document.querySelectorAll('[role=tab]')].some(tab => tab.title === arguments[0]) &&
      ![...document.querySelectorAll('[data-document-id]')].some(view => view.getAttribute('data-document-id') === arguments[1]);`,
      crashOwner.path, crashOwner.id)
    return tabsGone && !(await readDocuments()).some(doc =>
      doc.id === crashOwner.id || doc.path === crashOwner.path || doc.content.startsWith(crashPrefix))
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
      await check('repeat-D', 'D', ['C', 'B'])
      await edit(crashPrefix)
      crashOwner = await verifyBaseline(basenameOfOriginal, crashDraft, states.D)
      assert.ok(crashOwner.path && crashOwner.id, 'First restart starts with an owned draft and an exact saved baseline')
    },
    async recoverAndDiscard(terminatedPid) {
      await check('restarted', 'D', ['C', 'B'])
      assert.equal(JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).config.backupGenerations, 2)
      await click(`//button[@role="tab" and contains(., "${basenameOfOriginal}")]`)
      await mode(true)
      await wait(() => run(`const tab = document.querySelector('[role=tab][aria-selected=true]');
        const owner = document.querySelector('[data-active=true]');
        return tab?.title === arguments[0] && !!tab.querySelector('[aria-label=Unsaved]') &&
          !tab.querySelector('[aria-label="External file change"]') && owner?.getAttribute('data-document-id') === arguments[1] &&
          owner.querySelector('.cm-content')?.textContent.startsWith(arguments[2]);`,
        crashOwner.path, crashOwner.id, crashPrefix), 'dirty backup draft recovered in its original tab against unchanged disk')
      await menu('View', 'Compare with Saved Markdown…')
      const firstLine = states.D.toString().split('\r\n')[0]
      await wait(() => run(`const dialog = document.querySelector('dialog[open]');
        return ['removed', 'added'].every((kind, index) => {
          const line = dialog?.querySelector('.comparison-line.' + kind);
          return line?.querySelector('code')?.textContent === arguments[index] &&
            line.querySelector('small')?.textContent === 'CRLF';
        });`, firstLine, crashPrefix + firstLine), 'recovered draft compares against exact acknowledged D baseline')
      await click('//dialog//button[normalize-space(.)="Close"]')
      await wait(() => run('return !document.querySelector("dialog[open]")'), 'recovered comparison closed')
      const recovered = await verifyBaseline(basenameOfOriginal, crashDraft, states.D)
      assert.equal(recovered.id, crashOwner.id)
      await check('crash-recovered', 'D', ['C', 'B'], {
        documentId: crashOwner.id, draftSha256: hash(crashDraft), savedBaselineSha256: hash(states.D), terminatedPid,
      })

      await menu('File', 'Close Tab')
      await wait(() => run(`const dialog = document.querySelector('dialog[open][aria-label="Unsaved changes"]');
        return dialog?.textContent.includes(arguments[0]);`, basenameOfOriginal), 'Close asks about the exact recovered draft')
      await click('//dialog[@aria-label="Unsaved changes"]//button[normalize-space(.)="Discard"]')
      await wait(retired, 'discard releases the original tab and retires the saved recovery checkpoint')
      await check('crash-discarded', 'D', ['C', 'B'], { retiredDocumentId: crashOwner.id })
    },
    async reopen(terminatedPid) {
      await wait(() => run('return !!document.querySelector(".app-main") && !document.querySelector(".app-workspace[inert]")'),
        'second launched app restored its workspace')
      await wait(retired, 'second abrupt restart does not reopen the old owned document or its discarded draft')
      await open(original, basenameOfOriginal)
      await mode(true)
      await wait(clean, 'second process opens a new clean owner for the unchanged original')
      const opened = await verifyBaseline(basenameOfOriginal, states.D)
      assert.notEqual(opened.id, crashOwner.id, 'Fresh Open establishes a new document owner')
      const generations = await check('discard-restarted', 'D', ['C', 'B'], {
        retiredDocumentId: crashOwner.id, reopenedDocumentId: opened.id,
        savedBaselineSha256: hash(states.D), terminatedPid,
      })
      await close()

      await copyFile(generations[1].path, restored, constants.COPYFILE_EXCL)
      assert.deepEqual(await readFile(restored), states.B, 'Restore to a fresh path preserves exact older bytes')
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
      return 'ordinary installed backup preference, exact rotation [A] → [B,A] → [C,B], unchanged Save, owned-draft recovery and discard across two app restarts, exact restore, and dirty-tab conflict during deliberate replacement'
    },
  }
}
