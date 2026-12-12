import assert from 'node:assert/strict'
import test from 'node:test'
import { retryOfflineUpdate, expectedUpdateDialog, ubuntu2604, updateFixture, updateFixtureInput, verifyUpdateDialog } from './update-check-acceptance.mjs'

const ubuntu = 'ID=ubuntu\nVERSION_ID="26.04"\n'
const candidate = { network: 'online', version: '2.36.4', publicVersion: '2.35.10' }
const offline = { status: 'Could not reach the release service. Check your connection and try again.', buttons: ['Close', 'Retry'] }
const current = { status: 'Version 2.36.4 is up to date.', buttons: ['Close'] }
const available = { status: 'Version 2.36.10 is available (installed: 2.36.4).',
  buttons: ['Close', 'Skip This Release', 'Remind Me Later', 'Open installer download'] }

for (const target of [
  { platform: 'win32', arch: 'x64' }, { platform: 'darwin', arch: 'arm64' },
  { platform: 'linux', arch: 'x64', osRelease: ubuntu },
]) {
  test(`${target.platform} requires distinct offline, ahead, current and newer results`, () => {
    const expected = overrides => expectedUpdateDialog({ ...target, ...candidate, ...overrides })
    assert.deepEqual(expected({ network: 'offline' }), offline)
    assert.deepEqual(expected({}), current)
    assert.deepEqual(expected({ publicVersion: '2.36.4' }), current)
    assert.deepEqual(expected({ publicVersion: '2.36.10' }), available)
    assert.deepEqual(expected({ publicVersion: '3.0.0' }).buttons, available.buttons)
    assert.throws(() => expected({ network: undefined }))
    for (const value of [undefined, '', 'v2.36.4', '2.36.04', '2.36.4-rc1', '2.36.18446744073709551616']) {
      assert.throws(() => expected({ publicVersion: value }))
      assert.throws(() => expected({ version: value }))
    }
  })
}

test('only the qualified distro and architecture can offer a Linux installer', () => {
  assert.ok(ubuntu2604("ID='ubuntu'\nVERSION_ID=26.04\n"))
  for (const osRelease of [undefined, 'ID=debian\nVERSION_ID=13', 'ID=ubuntu\nVERSION_ID=24.04',
    'ID_LIKE=ubuntu\nVERSION_ID=26.04', ubuntu + 'ID=other\n', ubuntu + 'ID="ubuntu\n', ubuntu + 'X'.repeat(16 * 1024)]) {
    assert.equal(ubuntu2604(osRelease), false)
  }
  for (const target of [
    { platform: 'linux', arch: 'arm64', osRelease: ubuntu },
    { platform: 'linux', arch: 'x64', osRelease: 'ID=debian\nVERSION_ID=13' },
    { platform: 'darwin', arch: 'x64' }, { platform: 'win32', arch: 'arm64' },
  ]) {
    assert.deepEqual(expectedUpdateDialog({ ...target, ...candidate, publicVersion: '2.36.10' }), {
      status: available.status + 'Installer matching is unavailable for this platform.',
      buttons: ['Close', 'Skip This Release', 'Remind Me Later', 'Open release page'],
    })
  }
})

test('online acceptance rejects every partial, failed, stale or ambiguous outcome without logging raw output', () => {
  for (const observed of [
    offline, { status: 'Could not check for updates. Try again later.' },
    { status: 'Could not check for updates. GitHub is limiting requests. Wait before trying again.' },
    { status: 'Could not check for updates. The release list was incomplete. Try again later.' },
    { status: 'Could not check for updates. The release service is unavailable. Try again later.' },
    { status: 'Version 2.36.5 is up to date.', buttons: ['Close'] },
    { ...current, buttons: ['Close', 'Open release page'] },
    { ...available, buttons: ['Close', 'Skip This Release', 'Remind Me Later', 'Open release page'] },
    { ...current, status: current.status + ' private URL and token' },
  ]) {
    for (const expected of [current, available]) {
      assert.throws(() => verifyUpdateDialog(observed, expected), error =>
        error.message.startsWith('Installed update check:') && !error.message.includes('private'))
    }
  }
  verifyUpdateDialog(current, current)
  verifyUpdateDialog(available, available)
  assert.throws(() => verifyUpdateDialog(current, offline))
  assert.throws(() => verifyUpdateDialog(available, offline))
})

test('the trusted fixture input selects exactly the original word and releases all modifiers', () => {
  const held = new Set()
  const control = '\uE009', shift = '\uE008'
  let text = updateFixture, anchor = text.length, head = anchor
  function send(actions) {
    for (const { type, value } of actions) {
      if (type === 'keyUp') {
        assert.ok(held.delete(value))
        continue
      }
      assert.equal(type, 'keyDown')
      assert.ok(!held.has(value))
      held.add(value)
      if (value === control || value === shift) continue
      if (held.has(control)) {
        assert.ok(value === '\uE011' || value === '\uE010')
        head = value === '\uE011' ? 0 : text.length
      } else if (value === '\uE012') head--
      else {
        text = text.slice(0, head) + (held.has(shift) ? value.toUpperCase() : value) + text.slice(head)
        head++
      }
      if (!held.has(shift) || value !== '\uE012') anchor = head
    }
    assert.equal(held.size, 0)
  }
  const input = updateFixtureInput()
  send(input.insert)
  assert.equal(text, ' Unsaved update-check edit.' + updateFixture)
  send(input.select)
  assert.equal(text.slice(head, anchor), 'existing')
})

test('offline retry cannot reuse the original error when the click does nothing', async () => {
  for (const changed of [false, true]) {
    const retry = { textContent: 'Retry', disabled: false, isConnected: true }
    const window = {}
    const document = { querySelector: () => ({ querySelectorAll: () => [retry] }) }
    const exercise = () => retryOfflineUpdate({
      run: script => Function('window', 'document', script)(window, document),
      click: async () => { if (changed) retry.isConnected = false },
      wait: async (check, message) => assert.equal(await check(), true, message),
    })
    if (changed) await exercise()
    else await assert.rejects(exercise, /Retry leaves the first offline result/)
    assert.equal(Object.hasOwn(window, '__previousUpdateRetry'), false)
  }
})
