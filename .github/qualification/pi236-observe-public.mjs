// Historical public Windows updater observation. No product bridge or network substitution.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const version = '2.35.10'
const binaryPin = '0aa91ae59b3f51294d0060b78fbf715ca78b3d92d749ad958ccfb358bab0b9c8'
const fixture = 'markwriter historical update fixture'
const port = 4444
const env = process.env
const sha256 = value => createHash('sha256').update(value).digest('hex')
const samePath = (a, b) => a.toLowerCase() === b.toLowerCase()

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

function classifyStatus(status) {
  if (status === 'Could not check for updates. Try again later.') return 'historical-generic-failure'
  if (status === 'Could not reach the release service. Check your connection and try again.') return 'historical-network-unavailable'
  if (status === 'Version 2.35.10 is up to date.') return 'historical-current'
  if (/^Version [0-9]+\.[0-9]+\.[0-9]+ is available \(installed: 2\.35\.10\)\.(?: ?(?:Installer matching is unavailable for this platform\.|This release has no matching installer for this platform\.))?$/.test(status)) {
    return 'historical-update-available'
  }
  return undefined
}

assert.ok(process.platform === 'win32' && process.arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
  env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Windows' && /^win25(?:-|$)/.test(env.ImageOS ?? '') &&
  env.GITHUB_REPOSITORY === 'rheiger/markWriter' && process.versions.node.startsWith('24.'),
'This observation requires Node 24 on the disposable MarkWriter Windows Server 2025 GitHub runner')
const workspace = await exactPath(env.GITHUB_WORKSPACE)
assert.ok(samePath(workspace, await realpath(process.cwd())), 'Run from the checked-out worktree')
const evidence = await exactPath(join(workspace, 'public-observation'))
assert.ok((await lstat(evidence)).isDirectory(), 'Precreate public-observation in the worktree')
const receiptPath = join(evidence, 'historical-app.json')
const screenshotPath = join(evidence, 'historical-app.png')

let phase = 'preflight'
let driver
let session
let driverExited = false
let driverError = false
const receipt = {
  schemaVersion: 1,
  scope: 'historical-public-v2.35.10-installed-app',
  platform: 'win32',
  arch: 'x64',
  runnerImage: env.ImageOS,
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
  receipt.executableSha256 = sha256(await readFile(binary))
  assert.equal(receipt.executableSha256, binaryPin, 'Public Windows executable pin mismatch')

  const runnerTemp = await exactPath(env.RUNNER_TEMP)
  const profile = await exactPath(env.MARKWRITER_PROFILE_DIR)
  assert.ok(inside(runnerTemp, profile), 'Use a fresh isolated profile below RUNNER_TEMP')
  assert.deepEqual(await readdir(profile), ['preferences.json'], 'Start with a preferences-only profile')
  const preferenceFile = join(profile, 'preferences.json')
  assert.ok((await lstat(preferenceFile)).isFile(), 'Preferences must be a regular file')
  const preferences = JSON.parse((await readFile(preferenceFile, 'utf8')).replace(/^\uFEFF/, ''))
  assert.ok(preferences.version === 1 && preferences.config?.automaticUpdateChecks === false,
    'Disable automatic checks before opening the historical editor')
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
  assert.equal(about, 'Version 2.35.10')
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
    id: 'historical-fixture',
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
  receipt.outcome = classifyStatus(observed.status) ?? 'unexpected-terminal-status'
  const labels = new Set(['Close', 'Skip This Release', 'Remind Me Later', 'Open installer download', 'Open release page'])
  assert.ok(receipt.outcome !== 'unexpected-terminal-status' && observed.buttons.some(b => b.label === 'Close' && b.enabled) &&
    observed.buttons.every(b => labels.has(b.label)), 'Unexpected historical update dialog')
  receipt.status = observed.status
  receipt.buttons = observed.buttons

  phase = 'capture-dialog'
  const screenshot = Buffer.from(await request('GET', '/session/' + session + '/screenshot'), 'base64')
  assert.ok(screenshot.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Expected a PNG screenshot')
  await writeFile(screenshotPath, screenshot, { flag: 'wx' })
  receipt.screenshot = { path: basename(screenshotPath), sha256: sha256(screenshot) }

  phase = 'verify-dirty-owner'
  await click('xpath', '//dialog[@aria-label="Check for Updates"]//button[normalize-space(.)="Close"]')
  await wait(() => run('return !document.querySelector(\'dialog[open][aria-label="Check for Updates"]\')'))
  const after = await wait(snapshot)
  receipt.fixture.ownerPreserved = after.owner === empty.owner
  receipt.fixture.dirtyAfter = after.dirty
  receipt.fixture.sourcePreserved = after.text === fixture
  assert.ok(receipt.fixture.ownerPreserved && receipt.fixture.dirtyAfter && receipt.fixture.sourcePreserved,
    'The historical update check changed the synthetic dirty document')
  receipt.completedObservation = true
} catch {
  receipt.failureStage = phase
  process.exitCode = 1
} finally {
  if (session) await request('DELETE', '/session/' + session, undefined, 5_000).catch(() => {})
  if (driver?.pid && !driverExited) driver.kill()
  await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
  console.log(receipt.completedObservation ? 'Historical app observation recorded: ' + receipt.outcome
    : 'Historical app observation incomplete at ' + receipt.failureStage)
}
