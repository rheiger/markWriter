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

export async function verifyUbuntuPreviewSetup(context) {
  const { root, profile, dir, artifacts, version, driverPid, binary,
    run, click, wait, menu, open, mode, dialog, restart, screenshot } = context
  const lane = (await readFile(join(root, 'S8-CONDITION'), 'utf8')).trim()
  const condition = conditions[lane]
  assert.ok(condition)
  assert.equal(version, '2.36.12')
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
  await button('Recheck setup')
  await wait(() => text(condition.title + ' setup failed'), 'Recheck cannot clear a live failure')
  assert.deepEqual(JSON.parse(await readFile(diag, 'utf8')), retained)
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
    editorSaveAndExport: true, diagnostic: retained.failures[condition.addon].diagnostic,
  })
}

export { conditions }
