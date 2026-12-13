// Published Windows installer verification through the ordinary Help menus.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep, toNamespacedPath } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { readStage, sampleEntries, sampleName, releaseURL, version } from './public-inputs.mjs'
const exec = promisify(execFile)

assert.equal(process.argv.length, 6, 'Usage: node observe-postpublic.mjs REVIEWED-INDEX SOURCE RELEASE-URL PREPARED')
const [plan, pinnedSource, pinnedReleaseURL, prepared] = process.argv.slice(2)
assert.match(pinnedSource, /^[0-9a-f]{40}$/)
assert.equal(pinnedReleaseURL, releaseURL)
const fixture = 'markwriter public release observation fixture'
const port = 4444
const env = process.env
const sha256 = value => createHash('sha256').update(value).digest('hex')
const samePath = (a, b) => a.toLowerCase() === b.toLowerCase()

// Emit fixed categories only. Helper output can include desktop titles and paths.
function pickerFailure(error) {
  if (error?.killed) return 'native-helper-terminated'
  if (error?.code === 'ENOENT') return 'native-helper-unavailable'
  switch (String(error?.stderr ?? '').trim()) {
    case 'native-preflight': return 'native-preflight'
    case 'native-initialize': return 'native-initialize'
    case 'native-owner-not-found': return 'native-owner-not-found'
    case 'native-dialog-not-foreground': return 'native-dialog-not-foreground'
    case 'native-ownership-changed': return 'native-ownership-changed'
    case 'native-address-band': return 'native-address-band'
    case 'native-address-focus': return 'native-address-focus'
    case 'native-address-set': return 'native-address-set'
    case 'native-address-submit': return 'native-address-submit'
    case 'native-address-not-confirmed': return 'native-address-not-confirmed'
    case 'native-select-folder-button': return 'native-select-folder-button'
    case 'native-selection-changed': return 'native-selection-changed'
    case 'native-select-folder-click': return 'native-select-folder-click'
    case 'native-dialog-still-visible': return 'native-dialog-still-visible'
  }
  return 'native-helper-failed'
}

// Rust canonicalizes the chosen folder. Compare only the two exact spellings
// of our known, absolute local drive path. Never resolve or open UI-provided text.
function exactSavedPath(saved, expected) {
  return typeof saved === 'string' && /^[A-Za-z]:\\/.test(expected) &&
    (samePath(saved, expected) || samePath(saved, toNamespacedPath(expected)))
}

function inside(root, path) {
  const child = relative(root, path)
  return Boolean(child && child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child))
}

async function exactPath(value) {
  assert.ok(value && isAbsolute(value), 'Absolute path required')
  const actual = await realpath(value)
  assert.ok(samePath(actual, resolve(value)), 'Path must resolve directly')
  return actual
}

assert.ok(process.platform === 'win32' && process.arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
  env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Windows' && /^win25(?:-|$)/.test(env.ImageOS ?? '') &&
  env.GITHUB_REPOSITORY === 'rheiger/markWriter' && process.versions.node.startsWith('24.'),
'This observation requires Node 24 on the disposable MarkWriter Windows Server 2025 GitHub runner')
const workspace = await exactPath(env.GITHUB_WORKSPACE)
assert.ok(samePath(workspace, await realpath(process.cwd())), 'Run from the checked-out worktree')
const evidence = await exactPath(join(workspace, 'postpublic-observation'))
assert.ok((await lstat(evidence)).isDirectory(), 'Precreate postpublic-observation in the worktree')
const receiptPath = join(evidence, 'public-app.json')
const screenshotPath = join(evidence, 'public-update.png')

let phase = 'preflight'
let driver
let session
let driverExited = false
let driverError = false
const receipt = {
  schemaVersion: 1,
  scope: 'published-v2.36.16-windows-installed-help',
  platform: 'win32',
  arch: 'x64',
  runnerImage: env.ImageOS,
  source: pinnedSource,
  workflowCommit: env.GITHUB_SHA,
  workflowRun: env.GITHUB_RUN_ID,
  workflowAttempt: env.GITHUB_RUN_ATTEMPT,
  reviewedIndexSha256: sha256(await readFile(plan)),
  version,
  completedObservation: false,
}

async function request(method, path, body, timeout = 10_000) {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  })
  const payload = await response.json()
  if (!response.ok || payload.value?.error) throw new Error('WebDriver request failed')
  return payload.value
}

const run = script => request('POST', '/session/' + session + '/execute/sync', { script, args: [] })

async function wait(check, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (driverExited || driverError) throw new Error('WebDriver exited')
    const value = await check()
    if (value) return value
    await delay(120)
  }
  throw new Error('Observation deadline')
}

async function click(using, value) {
  const element = await request('POST', '/session/' + session + '/element', { using, value })
  const id = element['element-6066-11e4-a52e-4f735466cecf']
  assert.ok(/^[A-Za-z0-9_.-]+$/.test(id), 'Expected a WebDriver element')
  await request('POST', '/session/' + session + '/element/' + id + '/click', {})
}

async function menu(name, option) {
  await click('xpath', '//button[normalize-space(.)="' + name + '"]')
  await click('xpath', '//button[normalize-space(.)="' + option + '" or .//span[normalize-space(.)="' + option + '"]]')
}

const snapshot = () => run(String.raw`
  const editor = document.querySelector('[data-active=true]');
  const tab = document.querySelector('[role=tab][aria-selected=true]');
  if (!editor || !tab) return null;
  return {
    owner: editor.getAttribute('data-document-id'),
    text: [...editor.querySelectorAll('.cm-content > .cm-line')].map(line => line.textContent).join('\n'),
    dirty: !!tab.querySelector('[aria-label=Unsaved]'),
  };
`)

try {
  const binary = await exactPath(env.MARKWRITER_BINARY)
  assert.ok(samePath(binary, join(await exactPath(env.ProgramFiles), 'MarkWriter', 'markwriter.exe')),
    'Use the default installed Program Files application')
  const tree = await exec('git', ['--no-optional-locks', 'rev-parse', 'HEAD^{tree}'], { cwd: workspace, timeout: 15_000 })
  assert.equal(tree.stdout.trim(), '817986951162f6454acba0c7e2cea2784d27bc1f')
  receipt.sourceTree = tree.stdout.trim()
  const current = await exec('git', ['--no-optional-locks', 'rev-parse', 'HEAD'], { cwd: workspace, timeout: 15_000 })
  assert.equal(current.stdout.trim(), pinnedSource, 'Use the exact published release checkout')
  const changes = await exec('git', ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no'],
    { cwd: workspace, timeout: 15_000 })
  assert.equal(changes.stdout.trim(), '', 'Tagged source must be clean')
  const fromSource = target => pathToFileURL(join(workspace, 'tools', target)).href
  const { readSampleEntries } = await import(fromSource('samples/fixtures.mjs'))
  const { expectedUpdateDialog, verifyUpdateDialog } = await import(fromSource('update-check-acceptance.mjs'))
  const planData = JSON.parse(await readFile(plan, 'utf8'))
  const stage = await readStage(prepared, planData, pinnedSource, pinnedReleaseURL, await readSampleEntries())
  receipt.publicBytes = stage.verified
  receipt.executableSha256 = sha256(await readFile(binary))
  assert.equal(receipt.executableSha256, stage.verified.installedExecutableSha256, 'Public Windows executable pin mismatch')

  const runnerTemp = await exactPath(env.RUNNER_TEMP)
  const profile = await exactPath(env.MARKWRITER_PROFILE_DIR)
  assert.ok(inside(runnerTemp, profile), 'Use a fresh isolated profile below RUNNER_TEMP')
  assert.deepEqual(await readdir(profile), ['preferences.json'], 'Start with a preferences-only profile')
  const preferenceFile = join(profile, 'preferences.json')
  assert.ok((await lstat(preferenceFile)).isFile(), 'Preferences must be a regular file')
  const preferences = JSON.parse((await readFile(preferenceFile, 'utf8')).replace(/^\uFEFF/, ''))
  assert.ok(preferences.version === 1 && preferences.config?.automaticUpdateChecks === false,
    'Disable automatic checks before opening the published editor')
  const nativeDriver = await exactPath(env.MARKWRITER_NATIVE_DRIVER)
  const webview = await exactPath(env.MARKWRITER_WEBVIEW_RUNTIME)
  const webviewFolder = await exactPath(env.WEBVIEW2_BROWSER_EXECUTABLE_FOLDER)
  assert.ok(inside(runnerTemp, nativeDriver) && basename(nativeDriver).toLowerCase() === 'msedgedriver.exe' &&
    basename(webview).toLowerCase() === 'msedgewebview2.exe' && samePath(dirname(webview), webviewFolder),
  'Require the configured WebView2 executable folder and its staged Edge driver')

  phase = 'start-driver'
  const driverPath = join(homedir(), '.cargo', 'bin', 'tauri-driver.exe')
  const driverEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/token|secret|password|authorization/i.test(key)))
  driver = spawn(driverPath, ['--port', String(port), '--native-port', '4445', '--native-driver', nativeDriver],
    { stdio: 'ignore', env: driverEnv })
  driver.once('error', () => { driverError = true })
  driver.once('exit', () => { driverExited = true })
  await wait(async () => {
    const result = await request('GET', '/status', undefined, 1_500).catch(() => null)
    return result?.ready === true
  })
  const created = await request('POST', '/session', {
    capabilities: { alwaysMatch: { 'tauri:options': { application: binary } } },
  }, 45_000)
  assert.ok(typeof created.sessionId === 'string' && /^[A-Za-z0-9_.-]+$/.test(created.sessionId))
  session = created.sessionId
  await wait(() => run('return Boolean(document.querySelector("button[role=switch]"))'))
  assert.ok(await run('return typeof window.__MARKWRITER_ACCEPTANCE__ === "undefined"'), 'Ordinary app required')

  phase = 'verify-about'
  await menu('Help', 'About MarkWriter')
  const about = await wait(() => run('return document.querySelector("dialog[open].about-dialog .about-version")?.textContent.trim()'))
  assert.equal(about, 'Version 2.36.16')
  receipt.about = about
  await click('xpath', '//dialog[contains(@class,"about-dialog") and @open]//button[normalize-space(.)="Close"]')
  await wait(() => run('return !document.querySelector("dialog[open].about-dialog")'))

  phase = 'seed-dirty-owner'
  const priorOwner = (await snapshot())?.owner
  await menu('File', 'New')
  await wait(async () => {
    const state = await snapshot()
    return state?.owner && state.owner !== priorOwner
  })
  if (!await run('return document.querySelector("button[role=switch]")?.getAttribute("aria-checked") === "true"')) {
    await click('css selector', 'button[role=switch]')
  }
  const source = '[data-active=true] .cm-content'
  await wait(() => run('return Boolean(document.querySelector("[data-active=true] .cm-content")?.getClientRects().length)'))
  const empty = await wait(snapshot)
  assert.ok(typeof empty.owner === 'string' && /^[0-9a-f-]{36}$/i.test(empty.owner) && !empty.dirty && empty.text === '')
  await click('css selector', source)
  await request('POST', '/session/' + session + '/actions', { actions: [{
    type: 'key',
    id: 'public-fixture',
    actions: [...fixture].flatMap(value => [{ type: 'keyDown', value }, { type: 'keyUp', value }]),
  }] })
  await wait(async () => {
    const state = await snapshot()
    return state?.owner === empty.owner && state.dirty && state.text === fixture
  })
  receipt.fixture = { owner: empty.owner, sourceSha256: sha256(fixture), dirtyBefore: true }

  phase = 'observe-actual-help-menu'
  assert.ok(await run('return !document.querySelector(\'dialog[open][aria-label="Check for Updates"]\')'))
  receipt.requestedAt = new Date().toISOString()
  await menu('Help', 'Check for Updates…')
  const observed = await wait(() => run(String.raw`
    const dialog = document.querySelector('dialog[open][aria-label="Check for Updates"]');
    const live = dialog?.querySelector('[role=status]');
    if (!live) return false;
    const text = live.children.length ? [...live.children].map(node => node.textContent.trim()).join(' ') : live.textContent.trim();
    if (!text || text === 'Checking for updates…') return false;
    return {
      status: text,
      buttons: [...dialog.querySelectorAll('button')].filter(button => button.getClientRects().length)
        .map(button => ({ label: button.textContent.trim(), enabled: !button.disabled })),
    };
  `), 60_000)
  receipt.observedAt = new Date().toISOString()
  const expected = expectedUpdateDialog({
    network: 'online', version, publicVersion: version, platform: 'win32', arch: 'x64',
  })
  try {
    assert.ok(observed.buttons.every(button => button.enabled), 'Unexpected disabled update control')
    verifyUpdateDialog({ status: observed.status, buttons: observed.buttons.map(button => button.label) }, expected)
  } catch (error) {
    // The project helper returns a fixed classification; never save raw service text.
    receipt.update = { passed: false, failure: /^Installed update check: [a-z ]+$/.test(error.message)
      ? error.message : 'Unexpected update action state' }
    throw error
  }
  receipt.update = { passed: true, status: observed.status, buttons: observed.buttons }

  phase = 'capture-dialog'
  const screenshot = Buffer.from(await request('GET', '/session/' + session + '/screenshot'), 'base64')
  assert.ok(screenshot.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Expected a PNG screenshot')
  await writeFile(screenshotPath, screenshot, { flag: 'wx' })
  receipt.update.screenshot = { path: basename(screenshotPath), sha256: sha256(screenshot) }

  phase = 'verify-dirty-owner'
  await click('xpath', '//dialog[@aria-label="Check for Updates"]//button[normalize-space(.)="Close"]')
  await wait(() => run('return !document.querySelector(\'dialog[open][aria-label="Check for Updates"]\')'))
  const after = await wait(snapshot)
  receipt.fixture.ownerPreserved = after.owner === empty.owner
  receipt.fixture.dirtyAfter = after.dirty
  receipt.fixture.sourcePreserved = after.text === fixture
  assert.ok(receipt.fixture.ownerPreserved && receipt.fixture.dirtyAfter && receipt.fixture.sourcePreserved,
    'The published update check changed the synthetic dirty document')
  phase = 'prepare-native-sample-folder'
  const destination = await mkdtemp(join(runnerTemp, 'markwriter-public-samples-'))
  const helper = join(runnerTemp, 'markwriter-postpublic-tools', 'select-public-folder.ps1')
  assert.equal(sha256(await readFile(helper)), '23f659d77c57f6964422d28288df1c9c308f8db400d9a65d8a7a37df479baa24')
  assert.ok(samePath(destination, await exactPath(destination)) && (await lstat(destination)).isDirectory())
  assert.deepEqual(await readdir(destination), [], 'Expected an empty synthetic destination')
  phase = 'invoke-help-samples'
  await menu('Help', 'Download Sample Files…')
  phase = 'choose-native-sample-folder'
  const picker = await exec('pwsh', [
    '-NoProfile', '-NonInteractive', '-File', helper, '-Path', destination,
  ], {
    cwd: workspace, timeout: 85_000, windowsHide: true,
    env: driverEnv,
  }).catch(error => {
    phase = pickerFailure(error)
    throw error
  })
  phase = 'native-picker-completion-marker'
  assert.ok(picker.stderr === '' && picker.stdout.trim() === 'Completed OS dialog: Choose Folder for MarkWriter Samples',
    'Expected evidence of the ordinary native destination chooser')

  phase = 'verify-actual-help-download'
  const downloadOutcome = await wait(() => run(String.raw`
    const panel = document.querySelector('section[aria-label="Sample download"]');
    if (panel?.querySelector('[role=alert]')) return { failed: true };
    const status = panel?.querySelector('[role=status]');
    const saved = status?.querySelector('strong')?.textContent;
    if (status?.textContent.startsWith('Sample ZIP saved to ') && saved) return { saved };
    return false;
  `), 90_000)
  phase = downloadOutcome.failed ? 'public-sample-alert' : 'public-sample-destination'
  assert.ok(exactSavedPath(downloadOutcome.saved, join(destination, sampleName)),
    'The installed app did not report the expected saved download')
  phase = 'public-sample-file-and-bytes'
  assert.deepEqual(await readdir(destination), [sampleName], 'Expected only the ZIP written by the app')
  const downloaded = await readFile(join(destination, sampleName))
  assert.ok(downloaded.equals(stage.files[sampleName]), 'App-saved archive differs from verified public bytes')
  assert.equal(sampleEntries(downloaded).size, 51)
  phase = 'public-sample-image-and-owner'
  // WebDriver screenshots show the application confirmation, not the native chooser.
  const sampleImage = Buffer.from(await request('GET', '/session/' + session + '/screenshot'), 'base64')
  assert.ok(sampleImage.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Expected a PNG screenshot')
  const sampleImagePath = join(evidence, 'public-sample.png')
  await writeFile(sampleImagePath, sampleImage, { flag: 'wx' })
  const finalOwner = await snapshot()
  assert.ok(finalOwner?.owner === empty.owner && finalOwner.dirty && finalOwner.text === fixture,
    'The sample download changed the synthetic owner')
  receipt.sample = {
    passed: true, nativeChooser: 'Choose Folder for MarkWriter Samples',
    name: sampleName, bytes: downloaded.length, sha256: sha256(downloaded), members: 51,
    fixtureOwnerPreserved: true,
    screenshot: { path: basename(sampleImagePath), sha256: sha256(sampleImage) },
  }
  receipt.completedObservation = true
} catch {
  receipt.failureStage = phase
  process.exitCode = 1
} finally {
  if (session) await request('DELETE', '/session/' + session, undefined, 5_000).catch(() => {})
  if (driver?.pid && !driverExited) driver.kill()
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
  console.log(receipt.completedObservation ? 'Public installed update and sample download verified'
    : 'Public installed observation incomplete at ' + receipt.failureStage)
}
