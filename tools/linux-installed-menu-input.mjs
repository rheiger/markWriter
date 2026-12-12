import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readlink, realpath } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ownedDescendants, processInventory } from './owned-process.mjs'

const execute = promisify(execFile)
const xdotool = async (...args) => (await execute('xdotool', args, { encoding: 'utf8', timeout: 3000 })).stdout.replace(/\r?\n$/, '')
const pointerPath = fileURLToPath(new URL('./linux-installed-menu-pointer.py', import.meta.url))
const nativePointer = async client => JSON.parse((await execute('/usr/bin/python3', ['-B', pointerPath, client],
 { encoding: 'utf8', timeout: 3000 })).stdout)
const numbers = text => Object.fromEntries(text.split('\n').map(line => {
 const [key, value] = line.split('=')
 return [key, /^-?\d+$/.test(value) ? Number(value) : NaN]
}))

export async function clickInstalledLinuxMenu({ driverPid, binary, observe, evidence = {} }, {
 x11 = xdotool, inventory = processInventory, canonicalPath = realpath, executable = pid => readlink(`/proc/${pid}/exe`),
 readPointer = nativePointer,
} = {}) {
 const expected = await canonicalPath(binary)
 const owned = ownedDescendants(await inventory(), driverPid).filter(row => row.path === expected)
 assert.equal(owned.length, 1, 'Expected exactly one installed editor owned by the driver')
 const pid = owned[0].pid
 evidence.pid = pid
 const initial = await observe()
 const { title } = initial
 assert.ok(typeof title === 'string' && title.length, 'Expected the current WebView editor title')
 evidence.title = title
 // The window title follows the current document asynchronously. Read the
 // names literally so fixture filenames cannot be interpreted as patterns.
 let clients = []
 const deadline = Date.now() + 2000
 do {
  // A new WebView can respond before X11 maps the first titled window.
  // xdotool reports that empty search as exit 1. Retry just the lookup,
  // within the existing deadline and before any pointer action.
  const found = await x11('search', '--onlyvisible', '--all', '--pid', String(pid), '--name', '.')
   .catch(error => {
    // A popup can disappear while xdotool enumerates or inspects it. Discard that
    // entire enumeration and still require exact identity on a fresh search.
    const disappeared = /^X Error of failed request:\s+BadWindow\b/.test(error.stderr) &&
     /Major opcode of failed request:\s+(?:15\s+\(X_QueryTree\)|3\s+\(X_GetWindowAttributes\))/.test(error.stderr)
    if (error.code === 1 && error.stdout === '' && (error.stderr === '' || disappeared)) return null
    throw error
   })
  const visible = found === null ? [] : found.split('\n')
  assert.ok(visible.every(id => /^[1-9]\d*$/.test(id)), 'Expected visible installed X11 client IDs')
  const titles = await Promise.all(visible.map(id => x11('getwindowname', id)))
  clients = visible.filter((_, index) => titles[index] === title)
  if (clients.length) break
  await delay(50)
 } while (Date.now() < deadline)
 assert.ok(clients.length, 'No visible X11 client matches the current editor title')
 async function initialWindow(command) {
  try { return await x11(command) }
  catch (error) {
   if (error.code === 1) return null
   throw error
  }
 }
 const active = await initialWindow('getactivewindow')
 evidence.activeBefore = active
 // The suite opens a second editor window. Only its focused WebView can
 // identify the active client when the same process owns several windows.
 const client = clients.length === 1 ? clients[0] : initial.focus && clients.includes(active) ? active : null
 assert.ok(client, 'Cannot identify the active MarkWriter editor among several X11 clients')
 evidence.window = client
 async function verifyOwner() {
  assert.equal(await x11('getwindowpid', client), String(pid), 'X11 editor owner changed')
  assert.equal(await x11('getwindowname', client), title, 'X11 editor title changed')
  assert.equal(await executable(pid), expected, 'X11 editor executable changed')
 }
 await verifyOwner()
 if (active !== client) await x11('windowactivate', '--sync', client)
 assert.equal(await x11('getactivewindow'), client, 'Installed editor is not the active X11 client')
 if (await initialWindow('getwindowfocus') !== client) await x11('windowfocus', '--sync', client)
 assert.equal(await x11('getwindowfocus'), client, 'Installed editor does not have X11 input focus')
 const point = await observe()
 const { x, y, width, height, scale } = point
 assert.equal(point.title, title, 'WebView editor title changed before pointer motion')
 assert.ok(Number.isFinite(scale) && scale > 0 && Number.isInteger(x) && Number.isInteger(y) &&
   x >= 0 && x < width && y >= 0 && y < height, 'Invalid menu point in the WebView')
 const localX = Math.floor((x + 0.5) * scale)
 const localY = Math.floor((y + 0.5) * scale)
 const geometry = numbers(await x11('getwindowgeometry', '--shell', client))
 evidence.geometry = geometry
 assert.ok(geometry.WINDOW === Number(client) && geometry.WIDTH === Math.round(width * scale) &&
   geometry.HEIGHT === Math.round(height * scale), 'Installed WebView does not match its X11 client geometry')
 await x11('mousemove', '--window', client, String(localX), String(localY))
 // The native move must hover the same live button that the WebDriver
 // hit-test identified. A title bar or a different window cannot satisfy it.
 const hovered = await observe(true)
 assert.deepEqual([hovered.x, hovered.y, hovered.width, hovered.height, hovered.scale, hovered.title], [x, y, width, height, scale, title],
   'Menu or viewport moved under the native pointer')
 await verifyOwner()
 assert.equal(await x11('getactivewindow'), client, 'Active X11 client changed before the menu click')
 assert.equal(await x11('getwindowfocus'), client, 'X11 input focus changed before the menu click')
 // xdotool's mouse-location window can be an Openbox frame. Read through
 // the real X11 hit path and require the exact client-relative native point.
 const pointer = await readPointer(client)
 evidence.pointer = pointer
 assert.equal(pointer.client, Number(client), 'Native pointer is outside the verified X11 editor')
 assert.deepEqual([pointer.x, pointer.y], [localX, localY], 'Native pointer moved away from the verified menu point')
 // No target-window option: xdotool uses XTEST for the actual press and
 // release. Never attempt a second click after dispatch starts.
 await x11('click', '--clearmodifiers', '1')
}
