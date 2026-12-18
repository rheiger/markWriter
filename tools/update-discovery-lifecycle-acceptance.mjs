import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const day = 86_400_000
const label = 'return window.__TAURI_INTERNALS__.metadata.currentWindow.label'
const notice = 'return document.querySelector(".update-notice")?.textContent.includes(arguments[0]) ?? false'
const dialog = 'return document.querySelector("dialog[open]")?.textContent.includes(arguments[0]) ?? false'

const button = text => `//dialog//button[normalize-space(.)="${text}"]`
const count = (rows, event) => rows.filter(row => row.event === event).length

async function notices({ handles, switchTo, run }, version) {
  const visible = []
  for (const handle of await handles()) {
    await switchTo(handle)
    if (await run(notice, version)) visible.push(handle)
  }
  return visible
}

async function settled({ trace, wait }, offset, minimum, kind = 'available') {
  return wait(async () => {
    const rows = (await trace()).slice(offset)
    const results = rows.filter(row => row.event === 'result' && row.result.kind === kind)
    return results.length >= minimum && rows
  }, `${minimum} automatic ${kind} result(s)`)
}

export async function verifyClosingInitiator(context) {
  const { handles, switchTo, run, wait, trace, advance, setControl, menu, click, expected } = context
  const windows = await handles()
  if (windows.length < 2) return []
  let main
  for (const handle of windows) {
    await switchTo(handle)
    if (await run(label) === 'main') main = handle
  }
  assert.ok(main, 'restored primary window')
  await switchTo(main)
  const offset = (await trace()).length
  await advance(day, { mode: 'healthy', hold: true, allowedWindows: ['main'] })
  await wait(async () => (await trace()).slice(offset).some(row =>
    row.event === 'page' && row.page === 1 && row.window === 'main'), 'initiator entered held discovery')
  await setControl({ allowedWindows: null })
  await wait(async () => {
    const rows = (await trace()).slice(offset)
    const event = expected === 'candidate' ? 'join' : 'page'
    const members = new Set(rows.filter(row => row.event === event).map(row => row.window))
    return members.size >= (expected === 'candidate' ? windows.length - 1 : windows.length)
  }, 'surviving windows entered pending discovery')
  await menu('Window', 'Close Window')
  await wait(async () => !(await handles()).includes(main), 'initiator closed while page 1 was held')
  await switchTo(windows.find(handle => handle !== main))
  await menu('Help', 'Check for Updates…')
  await wait(() => run(dialog, 'Checking for updates'), 'surviving caller joined the held discovery')
  if (expected === 'candidate') {
    await wait(async () => (await trace()).slice(offset).some(row => row.event === 'join' && row.trigger === 'manual'),
      'surviving manual caller joined the native scan')
  }
  await setControl({ hold: false })
  await wait(() => run(dialog, '3.14.15'), 'surviving caller received the update')
  await click(button('Close'))
  const closeRows = await settled(context, offset, expected === 'candidate' ? 1 : windows.length - 1)
  if (expected === 'candidate') {
    assert.equal(count(closeRows, 'scan'), 1)
    assert.equal(count(closeRows, 'page'), 6)
    assert.equal(count(closeRows, 'result'), 1)
  }
  const beforeLater = (await trace()).length
  await menu('Window', 'New Window')
  const added = await wait(async () => (await handles()).find(handle => !windows.includes(handle)), 'later native window opens')
  await switchTo(added)
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__?.editorWindows().then(windows => windows.every(window => window.ready))'), 'later window ready')
  const laterLabel = await run(label)
  await wait(async () => (await trace()).slice(beforeLater).some(row =>
    row.event === 'request' && row.window === laterLabel), 'later window reached the scheduler')
  if (expected === 'baseline') await settled(context, beforeLater, 1)
  await delay(350)
  const laterRows = (await trace()).slice(beforeLater).filter(row => row.window === laterLabel)
  const expectedLater = expected === 'candidate' ? 0 : 1
  assert.equal(count(laterRows, 'scan'), expectedLater)
  assert.equal(count(laterRows, 'page'), expectedLater * 6)
  return [
    { scenario: 'initiator closed while discovery was pending', scans: count(closeRows, 'scan'),
      pages: count(closeRows, 'page'), trace: closeRows },
    { scenario: 'later window opened before the next deadline', scans: count(laterRows, 'scan'),
      pages: count(laterRows, 'page'), trace: laterRows },
  ]
}

export async function verifyRemindersAndSkips(context) {
  const { profile, clock, advance, setControl, trace, menu, run, wait, click, switchTo, expected } = context
  const automaticScans = expected === 'candidate' ? 1 : (await context.handles()).length
  const choices = async () => JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).updateChoices
  await advance(1_000, { mode: 'healthy' })
  await menu('Help', 'Check for Updates…')
  await wait(() => run(dialog, '3.14.15'), 'highest stable release in the manual dialog')
  await click(button('Remind Me Later'))
  const until = clock() + day
  await wait(async () => (await choices())?.['3.14.15']?.until === until, 'reminder persisted')
  await wait(() => run('return !document.querySelector("dialog[open]")'), 'reminder dialog closed')

  const beforeDeadline = (await trace()).length
  await advance(day - 1)
  await settled(context, beforeDeadline, automaticScans)
  assert.equal((await notices(context, '3.14.15')).length, 0, 'automatic notice suppressed before reminder expiry')

  const beforeReminder = (await trace()).length
  await advance(1)
  const reminderRows = await settled(context, beforeReminder, automaticScans)
  const reminded = await wait(async () => {
    const visible = await notices(context, '3.14.15')
    return visible.length && visible
  }, 'reminder became actionable at its deadline')
  if (expected === 'candidate') assert.equal(reminded.length, 1)
  await switchTo(reminded[0])
  await click('//button[normalize-space(.)="View update"]')
  await click(button('Skip This Release'))
  await wait(async () => (await choices())?.['3.14.15']?.kind === 'skip', 'skip persisted')
  await wait(() => run('return !document.querySelector("dialog[open]")'), 'skip dialog closed')

  const beforeSkip = (await trace()).length
  await advance(day)
  await settled(context, beforeSkip, automaticScans)
  assert.equal((await notices(context, '3.14.15')).length, 0, 'skipped release suppressed on the next automatic check')
  await menu('Help', 'Check for Updates…')
  await wait(() => run(dialog, '3.14.15'), 'manual check returns the skipped release')
  await click(button('Close'))

  const beforeLater = (await trace()).length
  await setControl({ mode: 'later' })
  await advance(day)
  const laterRows = await settled(context, beforeLater, automaticScans)
  const later = await wait(async () => {
    const visible = await notices(context, '3.14.16')
    return visible.length && visible
  }, 'later eligible release is actionable')
  if (expected === 'candidate') assert.equal(later.length, 1)
  return [
    { scenario: 'reminder becomes actionable at the saved deadline', notices: reminded.length,
      scans: count(reminderRows, 'scan'), pages: count(reminderRows, 'page'), trace: reminderRows },
    { scenario: 'skip suppresses the chosen release and leaves a later release eligible',
      manualShowsSkippedRelease: true, laterNotices: later.length, trace: laterRows },
  ]
}
