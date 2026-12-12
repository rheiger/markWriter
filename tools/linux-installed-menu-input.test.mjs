import assert from 'node:assert/strict'
import test from 'node:test'
import { clickInstalledLinuxMenu } from './linux-installed-menu-input.mjs'

const binary = '/usr/bin/markwriter'
const client = '111'
const pid = 21

function fixture({ initialSearchFailure = null, foreign = false, ambiguous = false, focusedDocument = false, changedOwner = false,
 stolenFocus = false, wrongPointer = false, movedPointer = false, shiftedMenu = false, wrongGeometry = false, failedClick = false, noActiveWindow = false, title = 'Untitled' } = {}) {
 const calls = []
 let active = noActiveWindow ? null : foreign ? '999' : '888'
 let focus = active
 let moved = false
 let ownerReads = 0
 const point = { x: 31, y: 26, width: 1024, height: 768, scale: 1, focus: focusedDocument, title }
 if (ambiguous && focusedDocument) active = focus = client
 const io = {
  canonicalPath: async path => path,
  executable: async () => binary,
  readPointer: async () => ({ client: wrongPointer ? null : 111, x: movedPointer ? 35 : 31, y: 26,
   rootX: 131, rootY: 106, ancestors: wrongPointer ? [1, 888] : [1, 100, 111] }),
  inventory: async () => [{ pid: 20, parent: 1, path: '/usr/bin/WebKitWebDriver' },
   { pid, parent: foreign ? 1 : 20, path: binary }],
  x11: async (...args) => {
   const [command] = args
   calls.push(args)
   switch (command) {
   case 'search':
    if (initialSearchFailure && calls.length === 1) throw initialSearchFailure
    return ambiguous ? '112\n111' : client
   case 'getactivewindow':
    if (!active) throw Object.assign(new Error('no active X11 window'), { code: 1 })
    return stolenFocus && moved ? '999' : active
   case 'getwindowfocus':
    if (!focus) throw Object.assign(new Error('no X11 focus'), { code: 1 })
    return focus
   case 'windowactivate': active = client; return ''
   case 'windowfocus': focus = client; return ''
   case 'getwindowpid': return changedOwner && ++ownerReads === 2 ? '22' : String(pid)
   case 'getwindowname': return title
   case 'getwindowgeometry': return `WINDOW=111\nX=101\nY=99\nWIDTH=1024\nHEIGHT=${wrongGeometry ? 720 : 768}\nSCREEN=0`
   case 'mousemove': moved = true; return ''
   case 'click': if (failedClick) throw Error('click transport lost'); return ''
   default: throw Error('Unexpected X11 command ' + command)
   }
  },
 }
 const evidence = {}
 const click = () => clickInstalledLinuxMenu({ driverPid: 20, binary, evidence,
  observe: async hover => hover && shiftedMenu ? { ...point, x: point.x + 1 } : point }, io)
 return { calls, click, evidence }
}

test('reactivates and focuses the unique owned editor before a single physical click', async () => {
 const { calls, click, evidence } = fixture()
 await click()
 assert.deepEqual(calls.filter(([command]) => ['windowactivate', 'windowfocus', 'mousemove', 'click'].includes(command)), [
  ['windowactivate', '--sync', client], ['windowfocus', '--sync', client],
  ['mousemove', '--window', client, '31', '26'], ['click', '--clearmodifiers', '1'],
 ])
 assert.equal(evidence.activeBefore, '888')
})

test('activates a unique editor when the window manager has no active window', async () => {
 const { calls, click, evidence } = fixture({ noActiveWindow: true })
 await click()
 assert.equal(evidence.activeBefore, null)
 assert.deepEqual(calls.at(-1), ['click', '--clearmodifiers', '1'])
})

test('allows the focused WebDriver window among two clients without reactivation', async () => {
 const { calls, click } = fixture({ ambiguous: true, focusedDocument: true, title: 'same [file].md' })
 await click()
 assert.ok(!calls.some(([command]) => command === 'windowactivate'))
 assert.deepEqual(calls.at(-1), ['click', '--clearmodifiers', '1'])
})

for (const [options, reason] of [
 [{ foreign: true }, /editor owned by the driver/],
 [{ ambiguous: true }, /identify the active MarkWriter editor/],
 [{ ambiguous: true, noActiveWindow: true }, /identify the active MarkWriter editor/],
 [{ wrongGeometry: true }, /match its X11 client geometry/],
 [{ shiftedMenu: true }, /moved under the native pointer/],
 [{ changedOwner: true }, /editor owner changed/],
 [{ wrongPointer: true }, /outside the verified X11 editor/],
 [{ movedPointer: true }, /moved away from the verified menu point/],
 [{ stolenFocus: true }, /Active X11 client changed/],
]) {
 test('rejects ' + Object.keys(options).join(' + ') + ' before sending a click', async () => {
  const { calls, click } = fixture(options)
  await assert.rejects(click, reason)
  assert.ok(!calls.some(([command]) => command === 'click'))
 })
}

test('does not retry a click after dispatch might have started', async () => {
 const { calls, click } = fixture({ failedClick: true })
 await assert.rejects(click, /click transport lost/)
 assert.equal(calls.filter(([command]) => command === 'click').length, 1)
})


test('waits for the first titled X11 window before opening the installed menu', async () => {
 const initialSearchFailure = Object.assign(new Error('not yet mapped'), { code: 1, stdout: '', stderr: '' })
 const { calls, click } = fixture({ initialSearchFailure })
 await click()
 assert.equal(calls.filter(([command]) => command === 'search').length, 2)
 assert.equal(calls.filter(([command]) => command === 'click').length, 1)
})

test('a real X11 search error still prevents input', async () => {
 const initialSearchFailure = Object.assign(new Error('display lost'), { code: 1, stdout: '', stderr: 'display lost' })
 const { calls, click } = fixture({ initialSearchFailure })
 await assert.rejects(click, /display lost/)
 assert.deepEqual(calls.map(([command]) => command), ['search'])
})

for (const opcode of ['15 (X_QueryTree)', '3 (X_GetWindowAttributes)']) {
 test(`repeats enumeration when a transient window disappears during ${opcode}`, async () => {
  const initialSearchFailure = Object.assign(new Error('window gone'), {
   code: 1, stdout: '', stderr: `X Error of failed request:  BadWindow (invalid Window parameter)\n  Major opcode of failed request:  ${opcode}\n`,
  })
  const { calls, click } = fixture({ initialSearchFailure })
  await click()
  assert.equal(calls.filter(([command]) => command === 'search').length, 2)
  assert.equal(calls.filter(([command]) => command === 'click').length, 1)
 })
}

test('rejects partial X11 enumeration even if a window disappeared', async () => {
 const initialSearchFailure = Object.assign(new Error('partial result'), {
  code: 1, stdout: '4001\n', stderr: 'X Error of failed request:  BadWindow (invalid Window parameter)\n  Major opcode of failed request:  3 (X_GetWindowAttributes)\n',
 })
 const { calls, click } = fixture({ initialSearchFailure })
 await assert.rejects(click, /partial result/)
 assert.deepEqual(calls.map(([command]) => command), ['search'])
})
