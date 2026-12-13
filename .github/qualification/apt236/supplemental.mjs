import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, unlink, readFile, realpath, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ownedDescendants, processInventory } from './owned-process.mjs'

const exec = promisify(execFile)
const dialogXPath = '//dialog[@open and @aria-label="Preview Setup"]'
const conditions = {
  'sushi-apt-cancel': {
    addon: 'sushi', title: 'GNOME Files / Sushi',
    action: 'Open Sushi package handler…', confirm: 'Open package handler',
    manager: 'nautilus', absent: 'gnome-sushi',
  },
}
const present = async path => await stat(path).then(() => true, err => {
  if (err.code === 'ENOENT') return false
  throw err
})
const write = (path, data) => writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })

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

// Passive startup observations only. The original menu helper still owns
// all target validation, focus, pointer movement and the single click.
export async function waitForFirstEditor({ pid, owner, x11, sleep, now, events }) {
  const deadline = now() + 12000
  let last = null
  for (let n = 0; n < 90 && now() < deadline; n++) {
    assert.equal(await owner(), pid, 'The installed editor process changed before Help')
    let ids
    try {
      const found = await x11('search', '--onlyvisible', '--all', '--pid', String(pid), '--name', '.')
      ids = found.split('\n')
    } catch (error) {
      if (error.code !== 1 || error.stdout !== '' || error.stderr !== '') throw error
      ids = []
    }
    assert.ok(ids.length <= 12 && ids.every(id => /^[1-9]\d*$/.test(id)) && new Set(ids).size === ids.length)
    const clients = await Promise.all(ids.map(async id => {
      assert.equal(await x11('getwindowpid', id), String(pid), 'Window owner changed')
      const title = await x11('getwindowname', id)
      return {id, title: ['Untitled','MarkWriter'].includes(title) ? title : 'other'}
    }))
    events.push({pid, clients})
    const matches = clients.filter(c => c.title === 'Untitled')
    assert.ok(matches.length <= 1, 'Ambiguous initial editor')
    const current = matches[0]?.id ?? null
    if (current && current === last && now() < deadline) return current
    last = current
    await sleep(150)
  }
  throw new Error('Initial exact X11 client did not stabilize before Help')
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
  const consent = async (name, screenshotName, beforeClick) => {
    const current = ownedDescendants(await processInventory(), driverPid).filter(row => row.path === binary)
    assert.equal(current.length, 1)
    const driver = join(root, 'tools/preview-setup-native-linux.py')
    const pid = String(current[0].pid)
    const observed = await exec('/usr/bin/python3', ['-B', driver, 'observe', pid, name], { timeout: 18000 })
    await exec('scrot', [join(artifacts, screenshotName + '.png')], { timeout: 4000 })
    if (beforeClick) await beforeClick()
    const chosen = await exec('/usr/bin/python3', ['-B', driver, 'choose', pid, name], { timeout: 18000 })
    const before = JSON.parse(observed.stdout)
    const action = JSON.parse(chosen.stdout)
    assert.equal(before.window, action.window)
    assert.equal(action.button, name)
    return {...action, editorPID:current[0].pid}
  }

  const helper = join(root,'tools/apt-cancel.py')
  const probe = async (...args) => {
    const p = await exec('/usr/bin/python3',['-IB',helper,...args],{timeout:40000})
    return JSON.parse(p.stdout)
  }
  const stock = await probe('preflight')
  await write(join(artifacts,'stock.json'),stock)
  assert.equal(stock.handler,'apturl.desktop')
  const heading = condition.title + ' setup failed'
  const attention = 'Preview setup needs attention for ' + condition.title + '.'
  const modified = '/* synthetic prior viewer, intentionally modified */\n'
  const owner = async () => {
    const owned = ownedDescendants(await processInventory(),driverPid).filter(row => row.path === binary)
    assert.equal(owned.length,1)
    return owned[0].pid
  }
  const events = []
  try {
    const pid = await owner()
    const client = await waitForFirstEditor({pid,owner,events,now:() => performance.now(),
      sleep:ms => new Promise(resolve => setTimeout(resolve,ms)),
      x11:async (...args) => (await exec('/usr/bin/xdotool',args,{timeout:1500})).stdout.replace(/\r?\n$/,'')})
    await write(join(artifacts,'pre-help.json'),{pid,client,events})
  } catch (error) {
    await write(join(artifacts,'pre-help-failed.json'),{events})
    await exec('/usr/bin/scrot',[join(artifacts,'pre-help-failed.png')],{timeout:3000}).catch(() => {})
    throw error
  }
  await help()
  await button(condition.action)
  const cancelled = await consent('Cancel', 'cancel-consent')
  await wait(() => text('Setup cancelled. Previous diagnostics are unchanged.'), 'cancelled through installed app')
  assert.equal(await present(diag), false)
  // Establish a genuine prior warning by the same post-confirm re-probe used by stock installed acceptance.
  await button(condition.action)
  const conflicted = await consent(condition.confirm, 'conflict-consent', async () => {
    const folder = join(process.env.XDG_DATA_HOME, 'sushi/viewers')
    await mkdir(folder,{recursive:true,mode:0o700})
    assert.equal(await realpath(folder),folder)
    await writeFile(sushiViewer,modified,{flag:'wx',mode:0o600})
  })
  await wait(() => text(heading),'verified viewer-conflict warning')
  const original = await readFile(diag)
  const retained = JSON.parse(original)
  await writeFile(join(artifacts,'warning-before.json'),original,{flag:'wx'})
  assert.deepEqual(retained.failures.sushi.diagnostic, {step:'checkPrerequisites',reason:'viewerConflict',exitStatus:null})
  assert.equal(retained.failures.dolphin,null)
  await write(join(artifacts,'retained-failure.json'),retained)
  await snapshot('condition-failed')
  assert.equal(await readFile(sushiViewer,'utf8'),modified)
  await unlink(sushiViewer)
  await button('Recheck setup')
  await wait(() => text(condition.action),'Sushi action returns after removing synthetic conflict')
  assert.deepEqual(await readFile(diag), original)
  const apps = ownedDescendants(await processInventory(), driverPid).filter(row => row.path === binary)
  assert.equal(apps.length,1)
  await button(condition.action)
  const marker = await probe('preflight')
  assert.equal(marker.pins,stock.pins)
  const approved = await consent(condition.confirm,'confirm-condition')
  assert.equal(approved.editorPID,apps[0].pid)
  const question = await probe('cancel',String(marker.tick),String(apps[0].pid)).catch(async error => {
    // The editor's own WebView only, after failure. Never click, select, reactivate, or retry.
    try {
      const evidence = await run(`
        const groups = document.querySelectorAll('dialog[open][aria-label="Preview Setup"] [role="group"][aria-label="GNOME Files / Sushi package result"]')
        const g = groups.length === 1 ? groups[0] : null
        const unconfirmed = !!g?.innerText?.includes('Sent the GNOME Files / Sushi request to the system handler. Installation is unconfirmed.')
        if (unconfirmed) g.scrollIntoView({block:'center'})
        return {groups:groups.length,unconfirmed,untouched:g?.querySelector('select')?.value==='',
          recordDisabled:g?.querySelector('button')?.disabled===true}
      `)
      await write(join(artifacts,'editor-after-handler-error.json'),evidence)
      await snapshot('editor-after-handler-error')
    } catch { /* Preserve the original failure even if WebDriver can no longer observe the app. */ }
    throw error
  })
  assert.equal(question.button,'Cancel')
  assert.equal(question.editorPID,apps[0].pid)
  await write(join(artifacts,'question.json'),{...question,requestTick:marker.tick})
  const group = '[role="group"][aria-label="GNOME Files / Sushi package result"]'
  const sent = 'Sent the GNOME Files / Sushi request to the system handler. Installation is unconfirmed.'
  const feedback = async () => run(`
    const groups=[...document.querySelectorAll('dialog[open][aria-label="Preview Setup"] '+arguments[0])]
    const g=groups[0], s=g?.querySelector('select'), b=g?.querySelector('button')
    return {count:groups.length, text:g?.innerText?.includes(arguments[1])||false,
      value:s?.value??null, interactive:!!s&&!s.disabled, record:!!b&&!b.disabled,
      button:b?.textContent?.trim()??null}
  `,group,sent)
  const idle = {count:1,text:true,value:'',interactive:true,record:false,button:'Record result locally'}
  const observedIdle = await wait(async () => {const value=await feedback();assert.deepEqual(value,idle);return value},'unconfirmed handoff in the original window')
  await run('document.querySelector(arguments[0]).scrollIntoView({block:"center"})',group)
  await snapshot('unconfirmed')
  assert.deepEqual(await readFile(diag),original)
  const option = dialogXPath+'//*[@role="group" and @aria-label="GNOME Files / Sushi package result"]//select/option[@value="cancelled" and normalize-space(.)="I cancelled the package prompt"]'
  await click(option)
  const selected = {...idle,value:'cancelled',record:true}
  const observedSelected = await wait(async () => {const value=await feedback();assert.deepEqual(value,selected);return value},'ordinary cancelled selection')
  await snapshot('feedback')
  await button('Record result locally')
  await wait(async () => (await feedback()).count===0 &&
    await text('Setup cancelled. Previous diagnostics are unchanged.'),'result consumed by original handoff')
  assert.deepEqual(await readFile(diag),original)
  await run(`const row=[...document.querySelectorAll('dialog[open] [role="status"]')].find(
    n=>n.textContent.trim()==='Setup cancelled. Previous diagnostics are unchanged.')
    if(!row) throw new Error('Missing cancellation status')
    row.scrollIntoView({block:'center'})`)
  await snapshot('recorded')
  await write(join(artifacts,'feedback.json'),{idle:observedIdle,selected:observedSelected,question:question.button,unchanged:true})
  await writeFile(join(artifacts,'warning-after-cancel.json'),await readFile(diag),{flag:'wx'})
  await restart()
  await wait(() => text(attention), 'startup warning surviving restart')
  assert.deepEqual(await readFile(diag),original)
  await writeFile(join(artifacts,'warning-after-restart.json'),await readFile(diag),{flag:'wx'})
  await snapshot('restarted-warning')
  await help()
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
  assert.equal((await feedback()).count,0)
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
  assert.deepEqual(await readFile(diag),original)
  assert.equal(await present(sushiViewer),false)
  assert.equal(await present(packageCache),false)
  await write(join(artifacts, 'result.json'), {
    scope:'Stock AptURL handoff and cancellation only', externalCancel:true, conflictConsent:conflicted,
    feedback:'cancelled', confirmedInstallation:false,
    supplemental: true, passed: true, lane, version, source: process.env.GITHUB_SHA, condition,
    cancel: cancelled, consent: approved, persistedAcrossRestart: true, noPackageOrViewerPlaced: true,
    editorSaveAndExport: true, recheckCompleted: Boolean(recheck), diagnostic: retained.failures[condition.addon].diagnostic,
  })
}

export { conditions }
