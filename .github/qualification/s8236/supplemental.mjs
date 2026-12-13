import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, realpath, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ownedDescendants, processInventory } from './owned-process.mjs'

const exec = promisify(execFile)
const dialogXPath = '//dialog[@open and @aria-label="Preview Setup"]'
const conditions = {
  'dolphin-offline': {
    addon: 'dolphin', title: 'Dolphin thumbnails',
    action: 'Download and open Dolphin package…', confirm: 'Download and open',
    step: 'locatePackage', reason: 'networkUnavailable', manager: 'dolphin', absent: 'markwriter-dolphin-preview',
  },
  'sushi-no-handler': {
    addon: 'sushi', title: 'GNOME Files / Sushi',
    action: 'Open Sushi package handler…', confirm: 'Open package handler',
    step: 'installPackage', reason: 'operationFailed', manager: 'nautilus', absent: 'gnome-sushi',
  },
}
const present = async path => await stat(path).then(() => true, err => {
  if (err.code === 'ENOENT') return false
  throw err
})
const write = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })

export function checkDiagnostic(diagnostic, condition) {
  assert.deepEqual(Object.keys(diagnostic).sort(), ['exitStatus', 'reason', 'step'])
  assert.equal(diagnostic.step, condition.step)
  assert.equal(diagnostic.reason, condition.reason)
  if (condition.addon === 'dolphin') assert.equal(diagnostic.exitStatus, null)
  else assert.ok(Number.isInteger(diagnostic.exitStatus) && diagnostic.exitStatus > 0 && diagnostic.exitStatus <= 255)
}

export function armRecheckObserver(heading) {
  const slot = '__markwriterS8Recheck'
  if (window[slot]) throw new Error('Recheck observer is already armed')
  const dialogs = [...document.querySelectorAll('dialog[open][aria-label="Preview Setup"]')]
  if (dialogs.length !== 1) throw new Error('Expected one open Preview Setup dialog')
  const setup = dialogs[0]
  const buttons = label => [...setup.querySelectorAll('button')].filter(node => node.textContent.trim() === label)
  const matches = buttons('Recheck setup')
  if (matches.length !== 1) throw new Error('Expected one Recheck button')
  const button = matches[0]
  const busyText = 'Checking this system…'
  const statusNode = node => node.nodeType === Node.ELEMENT_NODE &&
    node.matches('[role="status"]') && node.textContent.trim() === busyText
  const state = () => ({
    sameOpenDialog: setup.isConnected && setup.open &&
      document.querySelector('dialog[open][aria-label="Preview Setup"]') === setup,
    sameButton: button.isConnected && buttons('Recheck setup').length === 1 && buttons('Recheck setup')[0] === button,
    ready: !button.disabled && button.getAttribute('aria-disabled') === 'false',
    busy: [...setup.querySelectorAll('[role="status"]')].some(statusNode),
    platformReady: buttons('Open companion downloads').length === 1 &&
      setup.innerText.includes('Detected file managers'),
    failureVisible: [...setup.querySelectorAll('.preview-setup-failure h3')]
      .some(node => node.textContent.trim() === heading),
    error: [...setup.querySelectorAll('[role="alert"]')].some(node =>
      /Could not check this system|Saved preview setup diagnostics could not be read/.test(node.textContent)),
  })
  const settled = value => value.sameOpenDialog && value.sameButton && value.ready &&
    !value.busy && value.platformReady && value.failureVisible && !value.error
  const initial = state()
  if (!settled(initial)) throw new Error('Recheck dialog has not settled')
  let trustedClicks = 0
  const transitions = []
  const statusMutations = []
  const acceptClick = event => {
    if (!event.isTrusted || !button.contains(event.target)) return
    trustedClicks++
  }
  const observe = records => {
    if (trustedClicks !== 1) return
    const attributes = records.filter(record =>
      record.type === 'attributes' && record.target === button && record.attributeName === 'aria-disabled')
    attributes.forEach((record, index) => {
      // Old values retain the order even if two commits reach one observer callback.
      const next = index + 1 < attributes.length
        ? attributes[index + 1].oldValue
        : button.getAttribute('aria-disabled')
      if (record.oldValue !== next) transitions.push([record.oldValue, next])
    })
    for (const record of records) {
      if (record.type !== 'childList') continue
      if ([...record.addedNodes].some(statusNode)) statusMutations.push('appeared')
      if ([...record.removedNodes].some(statusNode)) statusMutations.push('disappeared')
    }
  }
  setup.addEventListener('click', acceptClick, true)
  const observer = new MutationObserver(observe)
  observer.observe(setup, {
    subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['aria-disabled'],
  })
  window[slot] = {
    read() {
      observe(observer.takeRecords())
      return { initial, final: state(), trustedClicks, transitions, statusMutations }
    },
    remove() {
      observer.disconnect()
      setup.removeEventListener('click', acceptClick, true)
      delete window[slot]
    },
  }
  return true
}

export function requireCompletedRecheck(observed) {
  const settled = {
    sameOpenDialog: true, sameButton: true, ready: true, busy: false,
    platformReady: true, failureVisible: true, error: false,
  }
  assert.deepEqual(observed.initial, settled)
  assert.equal(observed.trustedClicks, 1)
  assert.deepEqual(observed.transitions, [['false', 'true'], ['true', 'false']])
  assert.deepEqual(observed.statusMutations, ['appeared', 'disappeared'])
  assert.deepEqual(observed.final, settled)
}

export async function verifyUbuntuPreviewSetup(context) {
  const { root, profile, dir, artifacts, version, driverPid, binary,
    run, click, wait, menu, open, mode, dialog, restart, screenshot } = context
  const lane = (await readFile(join(root, 'S8-CONDITION'), 'utf8')).trim()
  const condition = conditions[lane]
  assert.ok(condition)
  assert.equal(version, '2.36.16')
  assert.equal(await realpath(binary), '/usr/bin/markwriter')
  const status = async name => {
    const { stdout } = await exec('/usr/bin/dpkg-query', ['-W', '-f=${db:Status-Status}:${Architecture}:${Version}', name])
      .catch(error => {
        if (error.code !== 1) throw error
        return { stdout: '' }
      })
    return stdout
  }
  assert.match(await status(condition.manager), /^installed:amd64:/)
  assert.doesNotMatch(await status(condition.absent), /^installed:/)
  const { stdout: ifaces } = await exec('ip', ['-o', 'link', 'show'])
  assert.deepEqual(ifaces.trim().split('\n').map(line => line.split(': ')[1]), ['lo'])
  for (const family of ['-4', '-6']) {
    const { stdout: route } = await exec('ip', [family, 'route', 'show', 'default'])
    assert.equal(route.trim(), '')
  }
  if (lane === 'sushi-no-handler') {
    await exec('/usr/bin/python3', ['-c', 'from gi.repository import Gio; assert Gio.AppInfo.get_default_for_uri_scheme("apt") is None'])
    await writeFile(join(artifacts, 'apt-handler.txt'), 'No apt URI handler for this desktop user.\n', { flag: 'wx' })
  }
  const diag = join(profile, 'preview-setup.json')
  const packageCache = join(profile, 'preview-packages')
  const sushiViewer = join(process.env.XDG_DATA_HOME, 'sushi/viewers/markwriterMarkdown.js')
  assert.equal(await present(diag), false)
  assert.equal(await present(packageCache), false)
  assert.equal(await present(sushiViewer), false)
  const snapshot = async name => writeFile(join(artifacts, name + '.png'), Buffer.from(await screenshot(), 'base64'), { flag: 'wx' })
  const text = phrase => run('return document.body.innerText.includes(arguments[0])', phrase)
  const button = async label => {
    const path = `${dialogXPath}//button[normalize-space(.)="${label}"]`
    await wait(() => run(`const e=document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE).singleNodeValue;
     return !!e && !e.disabled && e.getAttribute('aria-disabled') !== 'true'`, path), 'enabled ' + label)
    await click(path)
  }
  const help = () => menu('Help', 'Preview Setup…')
  const consent = async (name, screenshotName) => {
    const current = ownedDescendants(await processInventory(), driverPid).filter(row => row.path === binary)
    assert.equal(current.length, 1)
    const driver = join(root, 'tools/preview-setup-native-linux.py')
    const pid = String(current[0].pid)
    const observed = await exec('/usr/bin/python3', ['-B', driver, 'observe', pid, name], { timeout: 18000 })
    await exec('scrot', [join(artifacts, screenshotName + '.png')], { timeout: 4000 })
    const chosen = await exec('/usr/bin/python3', ['-B', driver, 'choose', pid, name], { timeout: 18000 })
    const before = JSON.parse(observed.stdout)
    const action = JSON.parse(chosen.stdout)
    assert.equal(before.window, action.window)
    assert.equal(action.button, name)
    return action
  }

  await help()
  await button(condition.action)
  const cancelled = await consent('Cancel', 'cancel-consent')
  await wait(() => text('Setup cancelled. Previous diagnostics are unchanged.'), 'cancelled through installed app')
  assert.equal(await present(diag), false)
  await button(condition.action)
  const approved = await consent(condition.confirm, 'confirm-condition')
  const retained = await wait(async () => {
    if (!(await present(diag))) return null
    return JSON.parse(await readFile(diag, 'utf8'))
  }, 'recoverable real condition', 60000)
  checkDiagnostic(retained.failures[condition.addon].diagnostic, condition)
  const other = condition.addon === 'sushi' ? 'dolphin' : 'sushi'
  assert.equal(retained.failures[other], null)
  assert.equal(await present(packageCache), false)
  assert.equal(await present(sushiViewer), false)
  await write(join(artifacts, 'retained-failure.json'), retained)
  await wait(() => text(condition.title + ' setup failed'), 'visible retained diagnostic')
  await snapshot('condition-failed')
  await restart()
  const attention = 'Preview setup needs attention for ' + condition.title + '.'
  await wait(() => text(attention), 'startup warning surviving restart')
  await snapshot('restarted-warning')
  await help()
  const heading = condition.title + ' setup failed'
  await wait(() => run(`
    const windows = [...document.querySelectorAll('dialog[open][aria-label="Preview Setup"]')];
    if (windows.length !== 1) return false;
    const setup = windows[0];
    const buttons = [...setup.querySelectorAll('button')];
    const recheck = buttons.find(b => b.textContent.trim() === 'Recheck setup');
    return recheck?.getAttribute('aria-disabled') === 'false' && !recheck.disabled &&
      buttons.some(b => b.textContent.trim() === 'Open companion downloads') &&
      setup.innerText.includes('Detected file managers') && setup.innerText.includes(arguments[0]);
  `, heading), 'settled Preview Setup before new Recheck')
  assert.equal(await run('return (' + armRecheckObserver.toString() + ')(arguments[0])', heading), true)
  let recheck
  try {
    await button('Recheck setup')
    recheck = await wait(async () => {
      const observed = await run('return window.__markwriterS8Recheck.read()')
      requireCompletedRecheck(observed)
      return observed
    }, 'trusted Recheck click, busy, and successful completion in the same dialog')
    assert.deepEqual(JSON.parse(await readFile(diag, 'utf8')), retained)
    await write(join(artifacts, 'recheck.json'), recheck)
    await snapshot('rechecked-condition')
  } catch (error) {
    const observed = await run('return window.__markwriterS8Recheck.read()').catch(() => null)
    await write(join(artifacts, 'recheck-incomplete.json'), { observed, error: String(error) })
    throw error
  } finally {
    await run('window.__markwriterS8Recheck?.remove()')
  }
  await button('Close')

  const fixture = join(dir, 's8-real-condition.md')
  const expected = '# S8 real-condition test\n\nPreserve this **editor** path.\n'
  await writeFile(fixture, '')
  await open(fixture, 's8-real-condition.md')
  await mode(true)
  assert.equal(await run(`const p=document.querySelector('[data-active=true] .cm-content');
    p.focus(); return document.execCommand('insertText',false,arguments[0]);`, expected), true)
  await menu('File', 'Save')
  await wait(async () => await readFile(fixture, 'utf8') === expected, 'exact native Save')
  const output = join(dir, 's8-real-condition.html')
  await menu('File', 'Export as HTML...')
  await dialog(output)
  await wait(async () => await present(output) && (await readFile(output, 'utf8')).includes('<strong>editor</strong>'),
    'native Export as HTML')
  assert.equal(await text(attention), true)
  assert.doesNotMatch(await status(condition.absent), /^installed:/)
  assert.deepEqual(JSON.parse(await readFile(diag, 'utf8')), retained)
  await writeFile(join(artifacts, 'saved.md'), await readFile(fixture))
  await writeFile(join(artifacts, 'exported.html'), await readFile(output))
  await write(join(artifacts, 'result.json'), {
    supplemental: true, passed: true, lane, version, source: process.env.GITHUB_SHA, condition,
    cancel: cancelled, consent: approved, persistedAcrossRestart: true, noPackageOrViewerPlaced: true,
    editorSaveAndExport: true, recheckCompleted: Boolean(recheck), diagnostic: retained.failures[condition.addon].diagnostic,
  })
}

export { conditions }
