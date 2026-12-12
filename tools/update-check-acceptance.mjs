// The two sessions run the installed app through its ordinary menu, without a test bridge.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { sha256 } from './profile-rollback-acceptance.mjs'

function numericVersion(value) {
  assert.match(value, /^(0|[1-9][0-9]{0,19})(\.(0|[1-9][0-9]{0,19})){2}$/, 'Canonical numeric version required')
  const parts = value.split('.').map(BigInt)
  assert.ok(parts.every(part => part < 2n ** 64n), 'Version component exceeds u64')
  return parts
}

export function ubuntu2604(osRelease) {
  // Never source /etc/os-release as a shell script. Like the app, use the last definition.
  if (!osRelease || Buffer.byteLength(osRelease) > 16 * 1024) return false
  const fields = {}
  for (const line of osRelease.split(/\r?\n/)) {
    const match = /^(ID|VERSION_ID)=(.*)$/.exec(line)
    if (match) fields[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return fields.ID === 'ubuntu' && fields.VERSION_ID === '26.04'
}

// The public version is an independent expectation supplied by the release lane.
// A completed failed request can never satisfy the positive case.
export function expectedUpdateDialog({ network, version, publicVersion, platform, arch, osRelease }) {
  const installed = numericVersion(version)
  assert.ok(['linux', 'win32', 'darwin'].includes(platform), 'Unqualified update platform')
  if (network === 'offline') return {
    status: 'Could not reach the release service. Check your connection and try again.',
    buttons: ['Close', 'Retry'],
  }
  assert.equal(network, 'online', 'Explicit online or offline update session required')
  const latest = numericVersion(publicVersion)
  const different = latest.findIndex((value, index) => value !== installed[index])
  if (different < 0 || latest[different] < installed[different]) {
    return { status: `Version ${version} is up to date.`, buttons: ['Close'] }
  }
  const supported = (platform === 'win32' && arch === 'x64') || (platform === 'darwin' && arch === 'arm64') ||
    (platform === 'linux' && arch === 'x64' && ubuntu2604(osRelease))
  return {
    status: `Version ${publicVersion} is available (installed: ${version}).` +
      (supported ? '' : 'Installer matching is unavailable for this platform.'),
    buttons: ['Close', 'Skip This Release', 'Remind Me Later', supported ? 'Open installer download' : 'Open release page'],
  }
}

export function verifyUpdateDialog(observed, expected) {
  if (isDeepStrictEqual(observed, expected)) return
  // Never repeat unrecognized service output or native diagnostics in the receipt.
  const status = observed?.status ?? ''
  const reason = status.startsWith('Could not reach the release service.') ? 'network unavailable'
    : status.includes('GitHub is limiting requests.') ? 'rate limited'
    : status.includes('The release list was incomplete.') ? 'incomplete release list'
    : status.startsWith('Could not check for updates.') ? 'check failed'
    : status === expected.status ? 'unexpected actions' : 'unexpected status or version'
  throw new Error(`Installed update check: ${reason}`)
}

export const updateFixture = '# Update check acceptance\n\nGrüße 中文 — existing document.\n'

// The first result must disappear before the same error can count as a retry.
// Keep the old node only in this isolated WebDriver session, never in the app.
export async function retryOfflineUpdate({ run, click, wait }) {
  const armed = await run(`
    const dialog = document.querySelector('dialog[open][aria-label="Check for Updates"]')
    const retry = [...dialog.querySelectorAll('button')].find(b => !b.disabled && b.textContent.trim() === 'Retry')
    if (!retry) return false
    window.__previousUpdateRetry = retry
    return true`)
  assert.equal(armed, true)
  try {
    await click('//dialog[@aria-label="Check for Updates"]//button[normalize-space(.)="Retry"]')
    await wait(() => run('return window.__previousUpdateRetry?.isConnected === false'),
      'Retry leaves the first offline result before discovery completes again')
  } finally {
    await run('delete window.__previousUpdateRetry')
  }
}

export async function verifyUpdateCheck({
  dir, artifacts, run, click, menu, mode, open, saveAs, save, wait, request, session,
  network, version, publicVersion, binary,
}) {
  const { platform, arch } = process
  assert.ok(platform === 'linux' || platform === 'win32')
  const osRelease = platform === 'linux' ? await readFile('/etc/os-release', 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return readFile('/usr/lib/os-release', 'utf8')
  }) : undefined
  const expected = expectedUpdateDialog({ network, version, publicVersion, platform, arch, osRelease })
  const receipt = {
    passed: false, platform, arch, network, version, publicVersion, source: process.env.GITHUB_SHA,
    executableSha256: sha256(await readFile(binary)), ubuntu2604: osRelease && ubuntu2604(osRelease),
  }
  const record = () => writeFile(join(artifacts, 'update-check-evidence.json'), JSON.stringify(receipt, null, 2) + '\n')
  await record()
  const source = updateFixture
  const original = join(dir, 'update-check-original.md')
  const saved = join(dir, 'update-check-saved.md')
  await writeFile(original, source, { flag: 'wx' })
  await open(original, 'update-check-original.md')
  await mode(true)
  await saveAs(saved)
  await wait(async () => await readFile(saved, 'utf8').catch(() => null) === source, 'update fixture exact Save As')
  await wait(() => run(`const t=document.querySelector('[role=tab][aria-selected=true]');return t?.textContent.includes('update-check-saved.md')&&!t.querySelector('[aria-label=Unsaved]')&&!document.querySelector('.status-item.loading')`), 'update fixture save completed')
  const snapshot = () => run(`const a=document.querySelector('[data-active=true]');return {id:a.getAttribute('data-document-id'),text:a.querySelector('.cm-content').textContent,unsaved:!!document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]')}`)
  const before = await snapshot()
  assert.equal(before.unsaved, false)
  const edit = ' Unsaved update-check edit.'
  await run(`const editor=document.querySelector('[data-active=true] .cm-content');editor.focus();document.execCommand('insertText',false,arguments[0])`, edit)
  const dirty = await wait(async () => {
    const state = await snapshot()
    return state.unsaved && state.text.includes(edit) ? state : false
  }, 'live unsaved update fixture')
  assert.equal(dirty.id, before.id)
  assert.equal(await readFile(saved, 'utf8'), source)

  const selection = 'existing'
  assert.equal(await run(`
    const editor = document.querySelector('[data-active=true] .cm-content')
    const nodes = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
    while (nodes.nextNode()) {
      const node = nodes.currentNode, start = node.data.indexOf(arguments[0])
      if (start < 0) continue
      editor.focus()
      getSelection().setBaseAndExtent(node, start, node, start + arguments[0].length)
      return true
    }
    return false`, selection), true, 'select the unique fixture word')
  const selected = () => run(`
    const editor = document.querySelector('[data-active=true] .cm-content')
    const selection = getSelection()
    return editor.contains(selection.anchorNode) && editor.contains(selection.focusNode) && selection.toString()`)
  await wait(async () => await selected() === selection && await run(`
    return [...document.querySelectorAll('[data-active=true] .cm-selectionBackground')]
      .some(node => node.getBoundingClientRect().width > 0)`), 'CodeMirror drew the dirty editor selection')
  const checkDialog = async () => {
    const observed = await wait(() => run(`
      const dialog = document.querySelector('dialog[open][aria-label="Check for Updates"]')
      const status = dialog?.querySelector('[role=status]')?.textContent.trim()
      if (!status || status === 'Checking for updates…') return false
      const buttons = [...dialog.querySelectorAll('button')].map(button =>
        !button.disabled && button.getClientRects().length ? button.textContent.trim() : null)
      return { status, buttons }`), 'installed update check completes', 35_000)
    try {
      verifyUpdateDialog(observed, expected)
    } catch (error) {
      receipt.failure = error.message
      await record()
      throw error
    }
  }
  await menu('Help', 'Check for Updates…')
  await checkDialog()
  if (network === 'offline') {
    await retryOfflineUpdate({ run, click, wait })
    await checkDialog()
  }
  Object.assign(receipt, expected, { retryExercised: network === 'offline' })
  await record()
  const shot = await request('GET', `/session/${session}/screenshot`)
  await writeFile(join(artifacts, 'update-check.png'), Buffer.from(shot, 'base64'))
  await click('//dialog[@aria-label="Check for Updates"]//button[normalize-space(.)="Close"]')
  await wait(() => run('return !document.querySelector(\'dialog[open][aria-label="Check for Updates"]\')'), 'update dialog closes')
  assert.deepEqual(await snapshot(), dirty, 'Update check leaves the unsaved document and dirty state unchanged')
  // Test the editor's stored range through a normal command. Calling focus()
  // on the raw contenteditable can itself move the caret before we measure it.
  assert.equal(await readFile(saved, 'utf8'), source)
  await click('//button[@title="Bold"]')
  const formatted = { ...dirty, text: dirty.text.replace(selection, '**' + selection + '**') }
  await wait(async () => isDeepStrictEqual(await snapshot(), formatted),
    'Bold marks only the selected word after the update dialog')
  await menu('Edit', 'Undo')
  await wait(async () => isDeepStrictEqual(await snapshot(), dirty), 'Undo restores the original dirty document')
  await menu('Edit', 'Undo')
  await wait(async () => isDeepStrictEqual(await snapshot(), before), 'Undo still restores the clean editor after discovery')
  await save()
  await wait(async () => await readFile(saved, 'utf8').catch(() => null) === source, 'update check preserves exact saved file bytes')
  const afterCheckCopy = join(dir, 'update-check-after.md')
  await saveAs(afterCheckCopy)
  await wait(async () => await readFile(afterCheckCopy, 'utf8').catch(() => null) === source, 'fresh Save As after update check preserves exact document bytes')
  Object.assign(receipt, {
    passed: true, fixtureBytesUnchanged: true, activeDocumentUnchanged: true,
    selectionPreserved: true, undoPreserved: true, sha256: sha256(await readFile(afterCheckCopy)),
    cases: [`installed Help ${network} update discovery preserves the unsaved editor, selection, Undo and saved bytes`],
  })
  await record()
  return receipt
}
