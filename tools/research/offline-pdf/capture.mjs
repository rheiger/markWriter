#!/usr/bin/env node
// Snapshot real HTML export in a fresh browser context. Tauri IPC is replaced
// only at the final write boundary; all frontend renderers are unmodified.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isAbsolute, join, resolve } from 'node:path'
import { createServer } from '../../../frontend/node_modules/vite/dist/node/index.js'

if (process.argv.length !== 3) {
  throw new Error('Usage: node tools/research/offline-pdf/capture.mjs NEW_CAPTURE_DIRECTORY')
}

const root = fileURLToPath(new URL('../../../', import.meta.url))
const fixture = await readFile(new URL('./captured-fixture.md', import.meta.url))
const output = resolve(process.argv[2])
const source = fixture.toString('utf8')
const sha = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const playwrightModule = process.env.MARKWRITER_PDF_PLAYWRIGHT ?? 'playwright'
const { chromium } = await import(isAbsolute(playwrightModule)
  ? pathToFileURL(playwrightModule).href : playwrightModule)
const vite = await createServer({
  root: join(root, 'frontend'),
  configFile: join(root, 'frontend/vite.config.ts'),
  server: { host: '127.0.0.1', port: 0, hmr: false },
})
let browser
let deadline

try {
  await vite.listen()
  const address = vite.httpServer.address()
  const origin = `http://127.0.0.1:${address.port}`
  const executablePath = process.env.MARKWRITER_PDF_CHROMIUM
  browser = await chromium.launch({ executablePath, headless: true })
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const blocked = []
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      blocked.push(url.origin)
      await route.abort()
    } else if (url.pathname === '/__offline_pdf_capture') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>MarkWriter PDF research</title>' })
    } else {
      await route.continue()
    }
  })
  const page = await context.newPage()
  await page.goto(`${origin}/__offline_pdf_capture`, { timeout: 15_000 })
  const result = await Promise.race([
    page.evaluate(async markdown => {
      const { mockIPC } = await import('/node_modules/@tauri-apps/api/mocks.js')
      const { useAppStore } = await import('/src/store/useAppStore.ts')
      const state = () => useAppStore.getState()
      const writes = []
      mockIPC((command, args) => {
        if (command !== 'export_document') throw new Error(`Unexpected IPC ${command}`)
        writes.push({ args, activeId: state().currentDocument?.id })
      })
      const tab = (id, content) => ({
        id, title: id, content, savedContent: content, isDirty: false, lastModified: new Date(0), revision: 0,
      })
      const originalId = 'pdf-source-tab'
      const otherId = 'pdf-other-tab'
      const newer = `${markdown}\nCaptureNewerMarker.\n`
      const other = 'CaptureOtherTabMarker.'
      state().setCurrentDocument(tab(originalId, '# Synthetic saved baseline\n'))
      state().setCurrentDocument(tab(otherId, other))
      state().activateDocument(originalId)
      state().updateDocumentContent(markdown)
      state().updateConfig({ syntaxHighlighting: true, detectUnlabeledCodeFences: false })
      const capture = state().currentDocument
      const { syntaxHighlighting, detectUnlabeledCodeFences } = state().config
      const started = performance.now()
      const pending = state().exportDocument('/synthetic/captured.html', 'html')
      state().updateDocumentContent(newer)
      state().activateDocument(otherId)
      state().updateConfig({ syntaxHighlighting: false, detectUnlabeledCodeFences: true })
      await pending
      const renderMilliseconds = Math.round(performance.now() - started)
      const current = state().documents.find(doc => doc.id === originalId)
      const second = state().documents.find(doc => doc.id === otherId)
      const latest = state().config
      return {
        capture: { id: capture.id, revision: capture.revision, syntaxHighlighting, detectUnlabeledCodeFences },
        current: { id: current.id, revision: current.revision, exactNewer: current.content === newer,
          savedBaselinePreserved: current.savedContent === capture.savedContent, dirty: current.isDirty },
        second: { id: second.id, revision: second.revision, exactOther: second.content === other, dirty: second.isDirty },
        activeId: state().currentDocument?.id,
        currentSettings: {
          syntaxHighlighting: latest.syntaxHighlighting,
          detectUnlabeledCodeFences: latest.detectUnlabeledCodeFences,
        },
        renderMilliseconds, error: state().error, writes,
      }
    }, source),
    new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('Capture exceeded 45 seconds')), 45_000)
    }),
  ])
  assert.deepEqual(blocked, [], 'Capture attempted requests outside the loopback server')
  assert.equal(result.error, null)
  assert.equal(result.writes.length, 1)
  const [{ args, activeId: activeIdAtWrite }] = result.writes
  const { content, html, ...write } = args
  assert.deepEqual(Buffer.from(content, 'utf8'), fixture)
  assert.deepEqual(write, { id: result.capture.id, path: '/synthetic/captured.html', format: 'html' })
  assert.deepEqual(result.capture, {
    id: 'pdf-source-tab', revision: 1, syntaxHighlighting: true, detectUnlabeledCodeFences: false,
  })
  assert.deepEqual(result.current, {
    id: 'pdf-source-tab', revision: 2, exactNewer: true, savedBaselinePreserved: true, dirty: true,
  })
  assert.deepEqual(result.second, { id: 'pdf-other-tab', revision: 0, exactOther: true, dirty: false })
  assert.equal(activeIdAtWrite, result.second.id)
  assert.equal(result.activeId, result.second.id)
  assert.deepEqual(result.currentSettings, { syntaxHighlighting: false, detectUnlabeledCodeFences: true })
  assert.ok(html.includes('CaptureOriginalMarker') && html.includes('CaptureOriginalEnd'))
  assert.doesNotMatch(html, /CaptureNewerMarker|CaptureOtherTabMarker/)
  assert.match(html, /data-type="mermaid"[^>]*><svg/)
  assert.match(html, /class="dot-diagram"[^>]*><svg/)
  assert.match(html, /<img src="data:image\/png;base64,/)
  assert.ok(html.includes('class="hljs-comment"'), 'Captured syntax highlighting disappeared')
  assert.match(html, /<table>/)

  const { writes: _writes, ...evidence } = result
  const receipt = {
    repositoryRevision: git('rev-parse', 'HEAD'),
    rendererBlob: git('hash-object', 'frontend/src/lib/htmlExport.ts'),
    storeBlob: git('hash-object', 'frontend/src/store/useAppStore.ts'),
    lockfileSha256: sha(await readFile(join(root, 'frontend/package-lock.json'))),
    node: process.version, chromium: browser.version(),
    source: { size: fixture.length, sha256: sha(fixture) },
    html: { size: Buffer.byteLength(html), sha256: sha(html) },
    activeIdAtWrite, blockedNetworkOrigins: blocked, ...evidence,
  }
  await mkdir(output)
  await writeFile(join(output, 'captured.md'), fixture, { flag: 'wx' })
  await writeFile(join(output, 'captured.html'), html, { flag: 'wx' })
  await writeFile(join(output, 'capture.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  clearTimeout(deadline)
  try {
    await browser?.close()
  } finally {
    await vite.close()
  }
}
