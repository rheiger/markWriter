import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('..', import.meta.url))
const source = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const bundle = platform => JSON.parse(source(`src-tauri/tauri.${platform}.conf.json`)).bundle

test('Markdown editor declarations retain platform-specific suffixes and multi-file dispatch', () => {
  const [mac] = bundle('macos').fileAssociations
  assert.deepEqual(mac.ext, ['md', 'markdown', 'mdown', 'mkd'])
  assert.equal(mac.role, 'Editor')
  assert.equal(mac.rank, 'Default')
  assert.equal(mac.mimeType, 'text/markdown')
  assert.deepEqual(bundle('linux').fileAssociations, [{ ext: ['md', 'markdown', 'mkd'], mimeType: 'text/markdown' }])
  const desktop = source('src-tauri/linux/markwriter.desktop')
  assert.match(desktop, /^Exec={{exec}} %F$/m)
  assert.match(desktop, /^MimeType={{mime_type}};$/m)
  // NSIS hooks own registration and guarded removal. A second, generated
  // association would run the bundler's unconditional APP_ASSOCIATE macro.
  assert.equal(bundle('windows').fileAssociations, undefined)
  assert.equal(JSON.parse(source('src-tauri/tauri.conf.json')).bundle.fileAssociations, undefined)
  const hooks = source('src-tauri/windows/hooks.nsh')
  for (const action of ['Register', 'Remove']) {
    const pattern = new RegExp(`!insertmacro MW_${action}Extension "([^"]+)"`, 'g')
    assert.deepEqual([...hooks.matchAll(pattern)].map(match => match[1]), ['.md', '.markdown'])
  }
  assert.doesNotMatch(hooks, /UserChoice/i)
  assert.equal(hooks.match(/shell32::SHChangeNotify\(/g)?.length, 2)
})

test('PowerShell rejects incomplete registration, stale entries and unrequested switches',
  { skip: process.platform !== 'win32' }, () => {
    execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', 'tools/test-editor-registration.ps1'], { cwd: root })
  })

test('the offline Finder observer type-checks without registering a host application',
  { skip: process.platform !== 'darwin' }, () => {
    execFileSync('xcrun', ['swiftc', '-warnings-as-errors', '-typecheck', 'tools/macos-editor-associations.swift'], { cwd: root })
  })

test('Ubuntu one-time opens preserve explicit choices even when Gio returns the same fallback',
  { skip: process.platform === 'win32' }, () => {
    execFileSync('python3', ['-I', '-B', 'tools/test-ubuntu-association-choices.py'], { cwd: root })
  })
