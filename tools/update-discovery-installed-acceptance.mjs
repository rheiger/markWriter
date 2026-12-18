import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { stopOwnedApplication } from './owned-process.mjs'
import { verifyEditorDuringDiscovery } from './update-discovery-editor-acceptance.mjs'
import { verifyClosingInitiator, verifyRemindersAndSkips } from './update-discovery-lifecycle-acceptance.mjs'

// Run only against the explicitly supplied, privately installed acceptance package.
const binary = resolve(process.env.MARKWRITER_BINARY || '')
assert.ok(process.env.MARKWRITER_BINARY, 'MARKWRITER_BINARY must identify the installed candidate')
assert.equal(process.getuid(), process.geteuid(), 'Run as an ordinary account')
assert.notEqual(process.getuid(), 0, 'Run as an ordinary account')
const executable = await readFile(binary)
assert.ok(executable.includes('MARKWRITER_UPDATE_TEST_DIR'), 'Expected the fixture-only acceptance executable')
const binaryDigest = createHash('sha256').update(executable).digest('hex')
const source = process.env.MARKWRITER_SOURCE
const packageSha256 = process.env.MARKWRITER_PACKAGE_SHA256
assert.match(source ?? '', /^[a-f0-9]{40}$/, 'Record the source revision')
assert.match(packageSha256 ?? '', /^[a-f0-9]{64}$/, 'Record the test DEB digest')
assert.equal(binaryDigest, process.env.MARKWRITER_EXECUTABLE_SHA256, 'Verify the installed executable digest')
const expected = process.env.MARKWRITER_EXPECTED || 'candidate'
assert.ok(['baseline', 'candidate'].includes(expected))
const windowCount = Number(process.env.MARKWRITER_WINDOW_COUNT || 12)
assert.ok([1, 2, 12].includes(windowCount), 'window count must be 1, 2 or 12')
const dir = await mkdtemp(join(tmpdir(), 'markwriter-update-355-'))
const profile = join(dir, 'profile'), testDir = join(dir, 'control')
await mkdir(profile); await mkdir(testDir)
const xdgConfig = join(dir, 'config'), xdgData = join(dir, 'data'), xdgCache = join(dir, 'cache')
await Promise.all([xdgConfig, xdgData, xdgCache].map(path => mkdir(path)))
let control = { mode: 'healthy', hold: true, now: 1893456000000, allowedWindows: [] }
async function setControl(change) {
  control = { ...control, ...change }
  const tmp = join(testDir, 'control.tmp')
  await writeFile(tmp, JSON.stringify(control)); await rename(tmp, join(testDir, 'control.json'))
}
await setControl({})
async function seedWorkspace() {
  const workspaces = []
  for (let index = 1; index <= windowCount; index++) {
    const title = `synthetic-${index}.md`
    const file = join(dir, title)
    const content = `# Synthetic window ${index}\n\nIsolated update test.\n`
    await writeFile(file, content)
    const id = randomUUID()
    const document = { id, title, content, savedContent: content, path: await realpath(file),
      isDirty: false, lastModified: new Date(0), revision: 0 }
    workspaces.push({ version: 1, activeId: id, documents: [document], fileViews: [] })
  }
  const [main, ...secondary] = workspaces
  const windows = secondary.map(workspace => ({ label: `editor-${randomUUID()}`, workspace }))
  await writeFile(join(profile, 'workspace.json'), JSON.stringify({ ...main, windows }))
}

const driver = spawn(process.env.MARKWRITER_TAURI_DRIVER || join(homedir(), '.cargo/bin/tauri-driver'), ['--port', '4444', '--native-port', '4445'], {
  detached: true, stdio: 'ignore', env: { ...process.env, MARKWRITER_PROFILE_DIR: profile, MARKWRITER_UPDATE_TEST_DIR: testDir, XDG_CONFIG_HOME: xdgConfig, XDG_DATA_HOME: xdgData, XDG_CACHE_HOME: xdgCache },
})
let launchError, session
driver.on('error', e => { launchError = e })
async function request(method, path, body) {
  const response = await fetch(`http://127.0.0.1:4444${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000) })
  const data = await response.json()
  if (!response.ok || data.value?.error) throw new Error(`${method} ${path}: ${JSON.stringify(data.value)}`)
  return data.value
}
async function wait(check, label, timeout = 60000) {
  const end = Date.now() + timeout; let last
  while (Date.now() < end) {
    if (launchError) throw launchError
    try { const result = await check(); if (result) return result } catch (e) { last = e }
    await delay(150)
  }
  throw new Error(`Timed out: ${label}: ${last || ''}`)
}
const run = (script, ...args) => request('POST', `/session/${session}/execute/sync`, { script, args })
async function advance(interval, options = {}) {
  await setControl({ ...options, now: control.now + interval })
  await run('localStorage.setItem("markwriter-update-test-now", String(arguments[0])); window.dispatchEvent(new Event("markwriter-update-test-clock"))', control.now)
}
const handles = () => request('GET', `/session/${session}/window/handles`)
const switchTo = handle => request('POST', `/session/${session}/window`, { handle })
async function click(xpath) {
  const element = await request('POST', `/session/${session}/element`, { using: 'xpath', value: xpath })
  await request('POST', `/session/${session}/element/${element['element-6066-11e4-a52e-4f735466cecf']}/click`, {})
}
async function menu(name, option) {
  await click(`//button[normalize-space(.)="${name}"]`)
  await click(`//button[normalize-space(.)="${option}" or .//span[normalize-space(.)="${option}"]]`)
}
async function trace() {
  const text = await readFile(join(testDir, 'trace.jsonl'), 'utf8').catch(e => e.code === 'ENOENT' ? '' : Promise.reject(e))
  return text.split('\n').filter(Boolean).map(line => JSON.parse(line))
}
async function start() {
  const created = await request('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: binary } } } })
  session = created.sessionId
  await request('POST', `/session/${session}/timeouts`, { script: 30000 })
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__?.editorWindows().then(ws => ws.some(w => w.label === "main" && w.ready))'), 'main window ready')
}
async function stopSession() {
  await stopOwnedApplication(driver.pid, binary)
  await request('DELETE', `/session/${session}`).catch(() => {})
  session = undefined
}
async function action(name, ...args) {
  const result = await request('POST', `/session/${session}/execute/async`, { script: 'const done=arguments[arguments.length-1]; Promise.resolve(window.__MARKWRITER_ACCEPTANCE__[arguments[0]](...arguments[1])).then(()=>done({ok:true}),e=>done({error:String(e)}))', args: [name, args] })
  assert.equal(result.ok, true, JSON.stringify(result))
}
try {
  await seedWorkspace()
  await wait(async () => (await request('GET', '/status')).ready, 'driver startup')
  await start()
  await wait(async () => (await handles()).length === windowCount, 'simultaneously restored windows')
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.editorWindows().then(ws => ws.filter(w=>w.ready).length === arguments[0])', windowCount), 'simultaneously restored windows ready')
  const documents = []
  for (const handle of await handles()) {
    await switchTo(handle)
    await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.snapshot().document?.content?.includes("Isolated update test.")'),
      'restored editor has loaded its synthetic document')
    documents.push(await run('return window.__MARKWRITER_ACCEPTANCE__.snapshot().document?.content'))
  }
  assert.equal(new Set(documents).size, windowCount)
  assert.ok(documents.every(content => content?.includes('Isolated update test.')))
  await setControl({ allowedWindows: null })
  await wait(async () => (await trace()).filter(e => e.event === 'request').length >= windowCount, 'automatic requests')
  await setControl({ hold: false })
  const expectedScans = expected === 'baseline' ? windowCount : 1
  const events = await wait(async () => {
    const rows = await trace()
    return rows.filter(e => e.event === 'result').length >= expectedScans && rows
  }, 'completed discovery scans')
  const scans = events.filter(e => e.event === 'scan')
  const pages = events.filter(e => e.event === 'page')
  assert.equal(scans.length, expectedScans)
  assert.equal(pages.length, expectedScans * 6)
  for (const scan of scans) assert.deepEqual(pages.filter(e => e.scan === scan.scan).map(e => e.page), [1,2,3,4,5,1])
  const sanitized = rows => rows.map(({ event, window, trigger, scan, page, result }) => ({ event, window, trigger, ...(scan === undefined ? {} : { scan }), ...(page === undefined ? {} : { page }), ...(result === undefined ? {} : { result: result.kind }) }))
  const evidence = [{ scenario: 'simultaneous restored windows', expected, windows: windowCount, distinctDocuments: documents.length, scans: scans.length, pages: pages.length, sequences: scans.map(s => pages.filter(e => e.scan === s.scan).map(e => e.page)), trace: sanitized(events) }]
  await action('checkpointForRestart')
  await stopSession()
  await writeFile(join(testDir, 'trace.jsonl'), '')
  await setControl({ hold: false, allowedWindows: ['main'] })
  await start()
  await wait(async () => (await handles()).length === windowCount, 'restored windows')
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.editorWindows().then(ws => ws.filter(w=>w.ready).length === arguments[0])', windowCount), 'restored windows ready')
  await wait(async () => (await trace()).some(e => e.event === 'result' && e.window === 'main'), 'first restored window completed discovery')
  await setControl({ allowedWindows: null })
  const restored = await wait(async () => {
    const rows = await trace()
    return rows.filter(e => e.event === 'request').length >= windowCount && rows.filter(e => e.event === 'result').length >= expectedScans && rows
  }, 'staggered restored discovery')
  await delay(500)
  const settled = await trace()
  const restoredScans = settled.filter(e => e.event === 'scan')
  const restoredPages = settled.filter(e => e.event === 'page')
  assert.equal(restoredScans.length, expectedScans)
  assert.equal(restoredPages.length, expectedScans * 6)
  for (const scan of restoredScans) assert.deepEqual(restoredPages.filter(e => e.scan === scan.scan).map(e => e.page), [1,2,3,4,5,1])
  assert.equal(restored.filter(e => e.event === 'request').length, windowCount)
  evidence.push({ scenario: 'staggered restored windows', windows: windowCount, scans: restoredScans.length, pages: restoredPages.length, sequences: restoredScans.map(s => restoredPages.filter(e => e.scan === s.scan).map(e => e.page)), trace: sanitized(settled) })
  await setControl({ now: control.now + 24 * 60 * 60 * 1000 })
  await run('localStorage.setItem("markwriter-update-test-now",String(arguments[0])); window.dispatchEvent(new Event("markwriter-update-test-clock"))', control.now)
  await wait(async () => (await trace()).filter(e => e.event === 'result').length >= expectedScans * 2, 'next due interval')
  await delay(500)
  const next = await trace()
  assert.equal(next.filter(e => e.event === 'scan').length, expectedScans * 2)
  assert.equal(next.filter(e => e.event === 'page').length, expectedScans * 12)
  evidence.push({ scenario: 'next due interval', scans: expectedScans, pages: expectedScans * 6, trace: sanitized(next.slice(settled.length)) })
  const lifecycle = { profile, expected, handles, switchTo, run, wait, trace, advance, setControl,
    menu, click, clock: () => control.now }
  evidence.push(...await verifyClosingInitiator(lifecycle))
  evidence.push(...await verifyRemindersAndSkips(lifecycle))
  // Explicit checks must bypass the automatic cache; Retry must start a fresh scan.
  const beforeManual = (await trace()).length
  await setControl({ mode: 'later' })
  await menu('Help', 'Check for Updates…')
  await wait(() => run('return document.querySelector(\'dialog[open]\')?.textContent.includes("3.14.16")'), 'manual fresh update')
  await click('//dialog//button[normalize-space(.)="Close"]')
  await setControl({ mode: 'rateLimited' })
  await menu('Help', 'Check for Updates…')
  await wait(() => run('return document.querySelector(\'dialog[open]\')?.textContent.includes("limiting requests")'), 'rate limit shown')
  await setControl({ mode: 'healthy' })
  await click('//dialog//button[normalize-space(.)="Retry"]')
  await wait(() => run('return document.querySelector(\'dialog[open]\')?.textContent.includes("3.14.15")'), 'retry fresh update')
  await click('//dialog//button[normalize-space(.)="Close"]')
  const manual = (await trace()).slice(beforeManual).filter(e => e.event === 'result' && e.trigger === 'manual')
  assert.equal(manual.length, 3)
  assert.deepEqual(manual.map(e => e.result.kind), ['available', 'rateLimited', 'available'])
  const manualRows = (await trace()).slice(beforeManual).filter(row => row.trigger === 'manual')
  const manualPages = manual.map(result => manualRows.filter(row => row.event === 'page' && row.scan === result.scan).map(row => row.page))
  assert.deepEqual(manualPages, [[1, 2, 3, 4, 5, 1], [1], [1, 2, 3, 4, 5, 1]])
  for (const [index, scenario] of ['manual freshness', 'synthetic rate limit', 'Retry'].entries()) {
    evidence.push({ scenario, scans: 1, pages: manualPages[index].length,
      outcome: manual[index].result.kind, ...(manual[index].result.version && { version: manual[index].result.version }),
      sequence: manualPages[index], trace: sanitized(manualRows.filter(row => row.scan === manual[index].scan)) })
  }
  for (const [mode, message] of [['networkUnavailable', 'Could not reach'], ['serviceUnavailable', 'service is unavailable'], ['incomplete', 'release list was incomplete']]) {
    await setControl({ mode })
    await menu('Help', 'Check for Updates…')
    await wait(() => run('return document.querySelector(\'dialog[open]\')?.textContent.includes(arguments[0])', message), `${mode} shown`)
    await click('//dialog//button[normalize-space(.)="Close"]')
  }
  const failures = (await trace()).filter(e => e.event === 'result' && e.trigger === 'manual').slice(-3).map(e => e.result.kind)
  assert.deepEqual(failures, ['networkUnavailable', 'serviceUnavailable', 'incomplete'])
  evidence.push({ scenario: 'distinct failure outcomes', resultKinds: failures })
  await verifyEditorDuringDiscovery({
    dir, run, wait,
    check: async outcome => {
      const before = (await trace()).length
      await advance(86_400_000, { mode: outcome === 'available' ? 'healthy' : outcome })
      const completed = await wait(async () => {
        const results = (await trace()).slice(before).filter(event => event.event === 'result')
        return results.length >= expectedScans && results
      }, 'editor background discovery settled')
      assert.ok(completed.every(event => event.trigger === 'automatic' && event.result.kind === outcome))
    },
  })
  evidence.push({ scenario: 'editor state across success and failure', focus: true, selection: true,
    activeTab: true, unsavedContent: true, undoAndRedo: true })
  if (windowCount >= 2) {
    await setControl({ mode: 'healthy', hold: true })
    const prior = await trace()
    const priorRequests = prior.filter(e => e.event === 'request' && e.trigger === 'manual').length
    const pair = (await handles()).slice(0, 2)
    for (const handle of pair) { await switchTo(handle); await menu('Help', 'Check for Updates…') }
    await wait(async () => (await trace()).filter(e => e.event === 'request' && e.trigger === 'manual').length >= priorRequests + 2, 'concurrent manual requests')
    await setControl({ hold: false })
    for (const handle of pair) {
      await switchTo(handle)
      await wait(() => run('return document.querySelector(\'dialog[open]\')?.textContent.includes("3.14.15")'), 'concurrent manual result')
      await click('//dialog//button[normalize-space(.)="Close"]')
    }
    const concurrent = (await trace()).slice(prior.length)
    const sharedScans = expected === 'candidate' ? 1 : 2
    assert.equal(concurrent.filter(e => e.event === 'scan').length, sharedScans)
    assert.equal(concurrent.filter(e => e.event === 'page').length, sharedScans * 6)
    evidence.push({ scenario: 'concurrent manual checks', scans: sharedScans,
      pages: sharedScans * 6, trace: sanitized(concurrent) })
  }
  await action('checkpointForRestart')
  await stopSession()
  const choices = JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).updateChoices
  assert.equal(choices?.['3.14.16'], undefined, 'the pending release must be eligible')
  const beforePendingOptOut = (await trace()).length
  await setControl({ mode: 'later', hold: true, allowedWindows: [] })
  await start()
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.editorWindows().then(windows => windows.filter(window => window.ready).length === arguments[0])', windowCount),
    'restored windows ready with fresh announcement state')
  await setControl({ allowedWindows: null })
  await wait(async () => {
    const pending = (await trace()).slice(beforePendingOptOut)
    return pending.filter(row => row.event === 'request').length >= windowCount &&
      pending.some(row => row.event === 'page' && row.page === 1)
  }, 'automatic discovery is pending across the restored windows')
  await menu('File', 'Settings…')
  await click('//dialog//label[contains(.,"Check for updates automatically")]//input')
  await click('//dialog//button[normalize-space(.)="Apply"]')
  for (const handle of await handles()) {
    await switchTo(handle)
    await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.snapshot().config.automaticUpdateChecks === false'), 'opt-out propagated')
  }
  await setControl({ hold: false })
  const disabledPending = await wait(async () => {
    const rows = (await trace()).slice(beforePendingOptOut)
    const results = rows.filter(row => row.event === 'result')
    if (results.length < expectedScans) return false
    assert.ok(results.every(row => row.result.kind === 'available' && row.result.version === '3.14.16'))
    return rows
  }, 'the pending eligible release settled')
  await delay(350)
  for (const handle of await handles()) {
    await switchTo(handle)
    await wait(() => run('return !document.querySelector(".update-notice")'), 'no late notice after opt-out')
  }
  evidence.push({ scenario: 'pending eligible release settles without a notice after opt-out', trace: sanitized(disabledPending) })
  const countBeforeOptOut = (await trace()).filter(e => e.event === 'request').length
  await setControl({ mode: 'healthy', now: control.now + 86400000 })
  await run('localStorage.setItem("markwriter-update-test-now",String(arguments[0])); window.dispatchEvent(new Event("markwriter-update-test-clock"))', control.now)
  await delay(500)
  assert.equal((await trace()).filter(e => e.event === 'request').length, countBeforeOptOut)
  const beforeManualOptOut = (await trace()).length
  await menu('Help', 'Check for Updates…')
  await wait(() => run('return document.querySelector(\'dialog[open]\')?.textContent.includes("3.14.15")'), 'manual check while opted out')
  await click('//dialog//button[normalize-space(.)="Close"]')
  const manualWhileOff = (await trace()).slice(beforeManualOptOut)
  assert.equal(manualWhileOff.filter(row => row.event === 'scan').length, 1)
  assert.equal(manualWhileOff.filter(row => row.event === 'page').length, 6)
  evidence.push({ scenario: 'manual check while automatic checks are disabled', scans: 1, pages: 6,
    trace: sanitized(manualWhileOff) })
  await action('checkpointForRestart')
  await stopSession()
  const beforeRestart = (await trace()).filter(e => e.event === 'request').length
  await start()
  await wait(async () => (await handles()).length === windowCount, 'opted-out windows restored')
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.editorWindows().then(ws => ws.filter(w=>w.ready).length === arguments[0])', windowCount), 'opted-out windows ready')
  await delay(500)
  assert.equal((await trace()).filter(e => e.event === 'request').length, beforeRestart)
  await advance(86_400_000)
  await delay(500)
  assert.equal((await trace()).filter(e => e.event === 'request').length, beforeRestart)
  evidence.push({ scenario: 'automatic checks disabled before launch and through the next day', scans: 0, pages: 0 })
  const report = { source, packageSha256, executableSha256: binaryDigest, evidence }
  console.log(JSON.stringify(report, null, 2))
  if (process.env.MARKWRITER_UPDATE_RESULTS) await writeFile(process.env.MARKWRITER_UPDATE_RESULTS, JSON.stringify(report, null, 2) + '\n')
} catch (error) {
  console.error('Installed acceptance failed:', String(error.message).replaceAll(dir, '[profile]').replaceAll(binary, '[binary]'))
  console.error('Trace:', JSON.stringify(await trace()))
  process.exitCode = 1
} finally {
  if (session) await request('DELETE', `/session/${session}`).catch(() => {})
  await stopOwnedApplication(driver.pid, binary).catch(() => {})
  try { process.kill(-driver.pid, 'SIGTERM') } catch {}
  await rm(dir, { recursive: true, force: true })
}
