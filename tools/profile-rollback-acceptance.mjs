import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { rollbackBaselineFor } from './release-policy.mjs'

export const savedMarkdown = '# Profile rollback\r\n\r\nGrüße, café 🧪.  \r\nFinal line'
export const recoveredMarkdown = 'Z' + savedMarkdown
export const profileRollbackPhases = ['seed', 'recover', 'return']
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const knownFontSize = 19
const preferenceLabel = 'Detect language in unlabeled code fences'
const closeAbout = '//dialog//button[normalize-space(.)="Close"]'
const applySettings = '//dialog//button[normalize-space(.)="Apply"]'
const cancelSettings = '//dialog//button[normalize-space(.)="Cancel"]'
const detectionControl = `//dialog//label[normalize-space(.)="${preferenceLabel}"]/input`
const lineNumbersControl = '//dialog//label[normalize-space(.)="Show line numbers by default"]/input'

function pathKey(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

export async function exerciseProfileRollback({
  phase, state, profile, artifacts, binary, candidateVersion, menu, click, run, wait,
  mode, open, dialog, type, stop,
}) {
  assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted')
  assert.ok(profileRollbackPhases.includes(phase))
  const expectedProfile = join(state, phase === 'seed' ? 'profile' : 'trial')
  assert.equal(pathKey(await realpath(profile)), pathKey(await realpath(expectedProfile)))
  const version = phase === 'recover' ? rollbackBaselineFor(candidateVersion).version : candidateVersion
  const input = join(state, 'rollback-input.md')
  const saved = join(state, 'rollback-saved.md')
  const json = async name => JSON.parse(await readFile(join(profile, name), 'utf8'))
  const config = async () => (await json('preferences.json')).config
  const checkpoint = async (dirty, text, baseline) => {
    const savedPath = pathKey(await realpath(saved))
    return wait(async () => {
      const documentState = await json('workspace.json')
      const active = documentState.documents.find(document => document.id === documentState.activeId)
      if (!active?.path || pathKey(await realpath(active.path)) !== savedPath ||
          active.isDirty !== dirty || active.content !== text || active.savedContent !== baseline) return false
      const activeId = await run('return document.querySelector("[data-active=true]")?.dataset.documentId')
      return active.id === activeId && active
    }, 'exact active rollback owner, draft, and saved baseline')
  }
  const preference = () => run(`
    const label = [...document.querySelectorAll('dialog[open] label')]
      .find(item => item.textContent.trim() === arguments[0]);
    return label?.querySelector('input')?.checked ?? null;`, preferenceLabel)
  const openSettings = async expected => {
    await menu('File', 'Settings…')
    await wait(async () => await preference() === expected, 'visible unlabeled fence preference')
  }
  const lineNumbersSetting = () => run(`
    return document.querySelector('dialog[open] input[aria-describedby=default-line-numbers-note]')?.checked ?? null;`)
  const expectLineNumbers = enabled => wait(() => run(`
    return Boolean(document.querySelector('[data-active=true] .cm-lineNumbers')) === arguments[0];`, enabled),
  'visible line numbers follow the installed profile')

  const report = { passed: false, source: process.env.GITHUB_SHA, platform: process.platform, arch: process.arch,
    phase, version, executableSha256: sha256(await readFile(binary)) }
  const output = join(artifacts, phase + '.json')
  const record = async (fields) => {
    Object.assign(report, fields)
    await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  }
  await record({})
  await menu('Help', 'About MarkWriter')
  await wait(() => run(`return document.querySelector('dialog[open] .about-version')?.textContent === 'Version ' + arguments[0]`, version),
    'exact installed rollback version in About')
  await click(closeAbout)
  await record({ aboutVersion: version })

  if (phase === 'seed') {
    await writeFile(input, savedMarkdown, { flag: 'wx' })
    await open(input, basename(input))
    await mode(true)
    await menu('File', 'Save As...')
    await dialog(saved)
    await wait(async () => (await readFile(saved, 'utf8')) === savedMarkdown, 'native Save As preserves rollback fixture bytes')
    const clean = await checkpoint(false, savedMarkdown, savedMarkdown)
    await record({ documentId: clean.id, fixtureSha256: sha256(await readFile(saved)) })
    await expectLineNumbers(true)
    await openSettings(true)
    await click(detectionControl)
    assert.equal(await lineNumbersSetting(), true)
    await click(lineNumbersControl)
    await click(applySettings)
    await wait(async () => {
      const preferences = await config()
      return preferences.detectUnlabeledCodeFences === false && preferences.defaultLineNumbers === false
    }, 'candidate persists both opt-outs')
    await expectLineNumbers(false)
    await record({ candidateSavedLineNumbersOff: true })
    await run('document.querySelector("[data-active=true] .cm-scroller").scrollTop = 0')
    await wait(() => run(`const editor = document.querySelector('[data-active=true] .cm-content');
      const first = editor?.querySelector('.cm-line');
      if (!first || first.textContent !== '# Profile rollback') return false;
      editor.focus(); getSelection().collapse(first.firstChild, 0); return true;`), 'first rollback line focused')
    await type('Z')
    const dirty = await checkpoint(true, recoveredMarkdown, savedMarkdown)
    assert.equal(dirty.id, clean.id, 'Candidate must keep the saved document owner')
    assert.equal(await readFile(saved, 'utf8'), savedMarkdown, 'Dirty draft must leave the disk baseline intact')
    await record({ recoveredSha256: sha256(dirty.content), rollbackPreservedDetectionOff: true })
  } else {
    const seed = JSON.parse(await readFile(join(artifacts, 'seed.json'), 'utf8'))
    assert.equal(seed.passed, true)
    await mode(true)
    const dirty = phase === 'recover'
    const expectedDisk = dirty ? savedMarkdown : recoveredMarkdown
    const active = await checkpoint(dirty, recoveredMarkdown, expectedDisk)
    assert.equal(active.id, seed.documentId, 'Rollback and return must restore the exact candidate document owner')
    await wait(() => run(`return document.querySelector('[data-active=true] .cm-content .cm-line')?.textContent === 'Z# Profile rollback'
      && Boolean(document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]')) === arguments[0];`, dirty),
    'ordinary UI shows recovered title and expected dirty marker')
    assert.equal(await readFile(saved, 'utf8'), expectedDisk)
    assert.equal((await config()).detectUnlabeledCodeFences, false)
    assert.equal((await config()).defaultLineNumbers, false)
    await expectLineNumbers(false)
    await record({ documentId: active.id, recoveredSha256: sha256(active.content), rollbackPreservedDetectionOff: true })
    await openSettings(false)
    if (dirty) {
      assert.equal(await lineNumbersSetting(), false, 'the published baseline reads the candidate opt-out')
      await run(`const label = [...document.querySelectorAll('dialog[open] label')]
        .find(item => item.textContent.startsWith('Source text size'));
        const select = label?.querySelector('select');
        if (!select) throw new Error('Source text size setting not found');
        select.value = String(arguments[0]); select.dispatchEvent(new Event('change', { bubbles: true }));`, knownFontSize)
      await click(applySettings)
      await wait(async () => {
        const preferences = await config()
        return preferences.fontSize === knownFontSize && preferences.detectUnlabeledCodeFences === false &&
          preferences.defaultLineNumbers === false
      }, 'released app saves the known preference and preserves both opt-outs')
      await expectLineNumbers(false)
      await record({ baselinePreservedLineNumbersDefault: true })
      await menu('File', 'Save')
      await wait(async () => (await readFile(saved, 'utf8')) === recoveredMarkdown, 'native Save writes exact recovered bytes')
      const committed = await checkpoint(false, recoveredMarkdown, recoveredMarkdown)
      assert.equal(committed.id, seed.documentId)
    } else {
      assert.equal((await config()).fontSize, knownFontSize, 'Candidate reads the preference changed in the released app')
      assert.equal(await lineNumbersSetting(), false)
      await record({ returnedLineNumbersDefault: true })
      await click(cancelSettings)
    }
    await record({ savedSha256: sha256(await readFile(saved)), rollbackSavedKnownPreference: true })
  }
  for (const name of ['workspace.json', 'preferences.json']) {
    await writeFile(join(artifacts, phase, name), await readFile(join(profile, name)))
  }
  const interruptedPid = await stop()
  await record({ passed: true, interruptedPid })
}
