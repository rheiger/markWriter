import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ownedDescendants, processInventory } from './owned-process.mjs'

const execute = promisify(execFile)
const consentHelper = fileURLToPath(new URL('./preview-setup-native-linux.py', import.meta.url))
const setup = 'dialog[open][aria-label="Preview Setup"]'
const setupXPath = '//dialog[@open and @aria-label="Preview Setup"]'
const offer = '//button[normalize-space(.)="Don’t ask again"]'
const install = 'Install bundled Files viewer…'
const attention = 'Preview setup needs attention for GNOME Files / Sushi.'
const absent = 'Matching user viewer is absent.'
const matching = 'Matching user viewer is present. Test it in Files.'
const sample = '# MarkWriter Preview Test\n\nThis is **bold** text.\n\n- First item\n- Second item\n'

async function readOptional(path) {
  try { return await readFile(path) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

export async function verifyUbuntuPreviewSetup({
  root, profile, dir, artifacts, version, driverPid, binary,
  run, click, wait, menu, open, mode, dialog, restart, screenshot,
}) {
  const viewerDir = join(process.env.XDG_DATA_HOME, 'sushi/viewers')
  const viewer = join(viewerDir, 'markwriterMarkdown.js')
  const diagnostics = join(profile, 'preview-setup.json')
  const decision = join(profile, 'preview-offer.json')
  const mimeapps = join(process.env.XDG_CONFIG_HOME, 'mimeapps.list')
  const initialAssociations = await readOptional(mimeapps)
  const trace = []
  const bodyHas = text => run('return document.body.innerText.includes(arguments[0])', text)
  const setupHas = text => run('return document.querySelector(arguments[0])?.innerText.includes(arguments[1])', setup, text)
  const button = async name => {
    const xpath = `${setupXPath}//button[normalize-space(.)="${name}"]`
    await wait(() => run(`
      const button = document.evaluate(arguments[0], document, null, XPathResult.FIRST_ORDERED_NODE_TYPE).singleNodeValue;
      return !!button && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
    `, xpath), `enabled Preview Setup control ${name}`)
    await click(xpath)
  }
  const help = async () => {
    await menu('Help', 'Preview Setup…')
    await wait(() => setupHas('The matching Sushi package is installed.'), 'Help sees the pinned Sushi prerequisite')
  }
  const close = async () => {
    await button('Close')
    await wait(() => run('return !document.querySelector(arguments[0])', setup), 'Preview Setup closed')
  }
  const consent = async (command, label) => {
    const installed = await realpath(binary)
    const owner = ownedDescendants(await processInventory(), driverPid).filter(process => process.path === installed)
    assert.equal(owner.length, 1, 'Expected a single installed editor owned by the WebDriver test')
    const { stdout } = await execute('/usr/bin/python3', ['-B', consentHelper, command, String(owner[0].pid), label],
      { encoding: 'utf8', timeout: 18000 }).catch(async error => {
      await execute('scrot', ['--overwrite', join(artifacts, 'native-consent-failure.png')], { timeout: 4000 }).catch(() => {})
      throw error
    })
    trace.push(JSON.parse(stdout))
    await writeFile(join(artifacts, 'native-consent.json'), JSON.stringify(trace, null, 2) + '\n')
  }

  await wait(() => bodyHas('Optional file previews are available for GNOME Files / Sushi'), 'first-run optional offer')
  assert.equal(await readOptional(viewer), null, 'first launch leaves the viewer absent')
  await click(offer)
  await wait(async () => (await readOptional(decision)) && !(await bodyHas('Don’t ask again')), 'opt-out saved')
  assert.deepEqual(JSON.parse(await readFile(decision, 'utf8')), { version, choice: 'never' })
  await restart()
  // Opening Help dismisses the offer. Observe the restarted editor first.
  for (let sample = 0; sample < 12; sample++) {
    assert.equal(await bodyHas('Don’t ask again'), false, 'no opt-out prompt after restart')
    assert.equal(await bodyHas('Review preview setup'), false, 'no setup offer after restart')
    await delay(200)
  }
  assert.deepEqual(JSON.parse(await readFile(decision, 'utf8')), { version, choice: 'never' })
  await help()
  for (const text of ['Ubuntu 26.04', 'x86-64 (amd64)', 'GNOME', 'GNOME Files (Nautilus)', '50.0-0ubuntu0.1',
    absent, 'Test and troubleshoot offline', 'sha256sum --ignore-missing -c SHA256SUMS', 'sh ./install.sh disable']) {
    assert.equal(await setupHas(text), true, `Help exposes ${text}`)
  }
  assert.deepEqual(await run(`
    const sample = [...document.querySelectorAll(arguments[0] + ' label')].find(label => label.textContent === 'Sample Markdown');
    return [sample?.control?.readOnly, sample?.control?.value];
  `, setup), [true, sample])
  await close()
  assert.equal(await bodyHas('Don’t ask again'), false, 'first-run offer stays opted out after restart')
  assert.deepEqual(JSON.parse(await readFile(decision, 'utf8')), { version, choice: 'never' })

  await help()
  await button(install)
  // Insert a competing, synthetic copy only once native consent is visible.
  // The production handler must re-probe before making any filesystem change.
  await consent('observe', 'Install viewer')
  const modified = '/* synthetic prior viewer, intentionally modified */\n'
  await mkdir(viewerDir, { recursive: true, mode: 0o700 })
  await writeFile(viewer, modified, { flag: 'wx' })
  await consent('choose', 'Install viewer')
  await wait(() => setupHas('Optional setup failed. A viewer already exists or has been modified.'), 'real repair fails safely')
  assert.equal(await readFile(viewer, 'utf8'), modified)
  assert.equal(await setupHas('An existing or modified viewer may conflict.'), true)
  const retained = JSON.parse(await readFile(diagnostics, 'utf8'))
  assert.deepEqual(retained.failures.sushi.diagnostic,
    { step: 'checkPrerequisites', reason: 'viewerConflict', exitStatus: null })
  assert.equal(retained.failures.dolphin, null)
  await writeFile(join(artifacts, 'retained-failure.json'), JSON.stringify(retained, null, 2) + '\n')

  await restart()
  await wait(() => bodyHas(attention), 'persistent startup warning')
  await help()
  const [readOnly, log] = await run(`
    const label = [...document.querySelectorAll(arguments[0] + ' label')]
      .find(item => item.textContent === 'GNOME Files / Sushi diagnostic log');
    return [label?.control?.readOnly, label?.control?.value];
  `, setup)
  assert.equal(readOnly, true)
  assert.equal(log, [
    'MarkWriter Linux preview setup', 'Add-on: GNOME Files / Sushi', 'Step: Check prerequisites',
    'Reason: A viewer already exists or has been modified. Keep it and resolve the conflict before retrying.',
    'Exit status: Unavailable',
  ].join('\n'))
  await writeFile(join(artifacts, 'retained-warning.png'), Buffer.from(await screenshot(), 'base64'))
  await close()

  const fixture = join(dir, 'preview-setup-editor.md')
  await writeFile(fixture, '')
  await open(fixture, 'preview-setup-editor.md')
  await mode(true)
  assert.equal(await run(`
    const editor = document.querySelector('[data-active=true] .cm-content');
    editor.focus();
    return document.execCommand('insertText', false, arguments[0]);
  `, sample), true)
  await menu('File', 'Save')
  await wait(async () => (await readFile(fixture, 'utf8')) === sample, 'failed setup does not block exact Markdown saves')
  const exported = join(dir, 'preview-setup-export.html')
  await menu('File', 'Export as HTML...')
  await dialog(exported)
  await wait(async () => (await readOptional(exported))?.toString().includes('<strong>bold</strong>'),
    'failed setup does not block HTML export')
  assert.equal(await bodyHas(attention), true)

  await help()
  assert.equal(await readFile(viewer, 'utf8'), modified)
  await unlink(viewer)
  await button('Recheck setup')
  await wait(() => setupHas(absent), 'Recheck recognizes removal of the synthetic conflict')
  assert.deepEqual(JSON.parse(await readFile(diagnostics, 'utf8')), retained, 'recheck alone preserves the warning')
  await button(install)
  await consent('choose', 'Cancel')
  await wait(() => setupHas('Setup cancelled. Previous diagnostics are unchanged.'), 'native cancellation returns to Help')
  assert.deepEqual(JSON.parse(await readFile(diagnostics, 'utf8')), retained)
  assert.equal(await readOptional(viewer), null)

  await button(install)
  await consent('choose', 'Install viewer')
  await wait(() => setupHas('Viewer files verified for this account.'), 'successful retry after real native consent')
  assert.equal(await setupHas(matching), true)
  assert.deepEqual(JSON.parse(await readFile(diagnostics, 'utf8')).failures, { sushi: null, dolphin: null })

  const archive = join(dir, `MarkWriter-${version}-ubuntu-26.04-x64-sushi-preview.zip`)
  const unpacked = join(dir, 'matching-sushi-package')
  await execute('bash', [join(root, 'tools/build-sushi-preview-zip.sh'), 'ubuntu-26.04', dir], { timeout: 10000 })
  await execute('unzip', ['-q', archive, '-d', unpacked], { timeout: 10000 })
  const viewerBytes = await readFile(viewer)
  assert.deepEqual(viewerBytes, await readFile(join(unpacked, 'markwriterMarkdown.js')))
  const file = await lstat(viewer)
  assert.ok(file.isFile() && file.uid === process.getuid() && (file.mode & 0o022) === 0,
    'viewer is an ordinary, non-shared file owned by the desktop user')
  await writeFile(join(artifacts, 'verified-preview.png'), Buffer.from(await screenshot(), 'base64'))

  await execute('sh', [join(unpacked, 'install.sh'), 'disable'], { timeout: 10000 })
  assert.equal(await readOptional(viewer), null)
  await button('Recheck setup')
  await wait(() => setupHas(absent), 'Help reflects per-account removal from the matching ZIP')
  await close()
  assert.equal(await bodyHas(attention), false)
  assert.deepEqual(await readOptional(mimeapps), initialAssociations, 'Preview Setup does not change editor associations')
  const report = {
    passed: true, version, source: process.env.GITHUB_SHA ?? null, product: 'installed ordinary Ubuntu DEB',
    desktop: 'X11/Openbox with GNOME environment control and actual Nautilus/Sushi packages',
    network: 'offline namespace', optOut: 'never', conflict: retained.failures.sushi.diagnostic,
    viewerSha256: createHash('sha256').update(viewerBytes).digest('hex'),
    cases: ['opt-out survives restart', 'known system/status and offline Help', 'real native consent and cancellation',
      'modified viewer preserved and warning retained across restart and recheck', 'editor opens, edits, saves and exports with warning',
      'verified per-account install clears warning', 'matching ZIP removes viewer without changing file associations'],
  }
  await writeFile(join(artifacts, 'result.json'), JSON.stringify(report, null, 2) + '\n')
}
