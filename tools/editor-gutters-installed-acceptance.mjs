import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { verifyGutterRows } from './editor-gutter-geometry.mjs'
import { sha256 } from './profile-rollback-acceptance.mjs'

export async function verifyInstalledLineNumbers({ root, artifacts, dir, executable, run, wait, menu, open, close, saveAs, screenshot }) {
  const input = await readFile(join(root, 'tools/fixtures/editor-gutters/source.md'))
  const crlf = Buffer.from(input.toString('utf8').replace(/\n$/, '').replaceAll('\n', '\r\n'))
  const receipt = {
    passed: false, source: process.env.GITHUB_SHA, platform: process.platform, arch: process.arch,
    executableSha256: sha256(await readFile(executable)), fixtureSha256: sha256(input), observations: {},
  }
  const output = join(artifacts, 'editor-line-numbers.json')
  const sourceGutter = `
    const pane = document.querySelector('[data-active=true] .cm-lineNumbers');
    if (!pane?.getBoundingClientRect().width) return null;
    const entries = [...pane.querySelectorAll('.cm-gutterElement')].slice(1).filter(e => e.textContent.trim());
    return { numbers: entries.map(e => e.textContent.trim()),
      align: getComputedStyle(entries[0] ?? pane).textAlign, width: pane.getBoundingClientRect().width };`
  const renderedGutter = `
    const gutters = document.querySelectorAll('[data-active=true] .rendered-line-numbers');
    const gutter = [...gutters].find(candidate => candidate.parentElement.getBoundingClientRect().height > 0);
    if (!gutter) return null;
    return { source: [...gutter.querySelectorAll('.rendered-line-number-source')].map(e => e.textContent),
      snippet: [...gutter.querySelectorAll('.rendered-line-number-snippet')].map(e => e.textContent),
      fallback: [...gutter.querySelectorAll('.rendered-line-number-block')].map(e => e.textContent) };`
  const observe = async (name, verification) => {
    receipt.observations[name] = await wait(verification, name)
    await writeFile(output, JSON.stringify(receipt, null, 2) + '\n')
  }
  const saveScreenshot = async name => {
    await writeFile(join(artifacts, `editor-line-numbers-${name}.png`), Buffer.from(await screenshot(), 'base64'))
  }
  const verifySavedCopy = async (name, expected) => {
    const destination = join(dir, name)
    await saveAs(destination)
    await wait(async () => (await readFile(destination).catch(() => null))?.equals(expected), 'byte-exact Save As ' + name)
    await wait(() => run(`const tab = document.querySelector('[role=tab][aria-selected=true]');
      return tab?.textContent.includes(arguments[0]) && !tab.querySelector('[aria-label=Unsaved]');`, name), 'Save As completed ' + name)
    return sha256(await readFile(destination))
  }
  const showPreview = async () => {
    await menu('View', 'Preview')
    await wait(() => run(`const active = document.querySelector('[data-active=true]');
      const preview = active.querySelector('.standalone-preview .markwriter-preview');
      return preview?.getBoundingClientRect().height > 0 && !preview.querySelector('[contenteditable=true]') &&
        [...active.querySelectorAll('.cm-content, .tiptap')].every(editor => editor.getClientRects().length === 0);`),
    'standalone Preview stays read-only')
  }
  const visibleSplit = () => run(`const active = document.querySelector('[data-active=true]');
    const preview = [...active.querySelectorAll('.markwriter-preview')].find(element => !element.closest('.standalone-preview') && element.getBoundingClientRect().height > 0);
    return Boolean(preview) && active.querySelector('.cm-content')?.getBoundingClientRect().height > 0;`)
  const centerPreview = selector => wait(() => run(`
    const target = document.querySelector('[data-active=true] .standalone-preview ' + arguments[0]);
    if (!target?.getBoundingClientRect().height) return false;
    target.scrollIntoView({block:'center', inline:'nearest'});
    return true;`, selector), 'standalone Preview laid out ' + selector)
  const lfPath = join(dir, 'editor-gutters-lf.md')
  const crlfPath = join(dir, 'editor-gutters-crlf.md')
  await writeFile(lfPath, input, { flag: 'wx' })
  await writeFile(crlfPath, crlf, { flag: 'wx' })
  await writeFile(output, JSON.stringify(receipt, null, 2) + '\n')

  await open(lfPath, 'editor-gutters-lf.md')
  await menu('View', 'Source')
  await observe('sourceStartsOn', async () => {
    const gutter = await run(sourceGutter)
    return gutter?.numbers.slice(0, 5).join(',') === '1,2,3,4,5' && gutter.align === 'right' && gutter
  })
  await observe('wrappingKeepsOneNumber', () => run(`
    const rows = [...document.querySelectorAll('[data-active=true] .cm-content .cm-line')];
    const unit = rows[0]?.getBoundingClientRect().height;
    const wrapped = rows[2]?.getBoundingClientRect().height;
    return unit > 0 && wrapped > unit * 1.5 && { unit, wrapped };`))
  await menu('View', 'Split')
  await observe('splitRawOnly', async () => (await run(sourceGutter)) && await run(`
    const rendered = document.querySelector('[data-active=true] .markwriter-preview');
    return rendered?.getBoundingClientRect().height > 0 && !rendered.querySelector('.cm-gutters,.rendered-line-numbers');`))
  await menu('View', 'Line Numbers')
  await observe('toggleOff', async () => !(await run(sourceGutter)))
  await menu('View', 'WYSIWYG')
  await observe('toggleAcrossModes', () => run(`
    const pane = document.querySelector('[data-active=true] .tiptap');
    return pane?.getBoundingClientRect().height > 0 && !pane.closest('.rendered-gutter-enabled');`))
  await menu('View', 'Line Numbers')
  await menu('View', 'Light')
  await wait(() => run(`
    const code = document.querySelector('[data-active=true] .tiptap pre');
    if (!code?.getBoundingClientRect().height) return false;
    code.scrollIntoView({block:'center', inline:'nearest'});
    return true;`), 'highlighted snippet in WYSIWYG')
  await observe('snippetLocalInLight', async () => {
    const gutter = await run(renderedGutter)
    return gutter?.snippet.join(',') === '1,2' && gutter
  })
  await saveScreenshot('snippet-light')
  await menu('View', 'Dark')
  await run(`document.querySelector('[data-active=true] .tiptap h2').scrollIntoView({block:'center', inline:'nearest'});`)
  await observe('diagramGapInDark', async () => {
    const gutter = await run(renderedGutter)
    return gutter?.source.includes('19') && [14, 15, 16, 17].every(line => !gutter.source.includes(String(line))) && gutter
  })
  await saveScreenshot('diagram-dark')
  await showPreview()
  await centerPreview('pre code')
  await observe('previewSnippet', async () => {
    const gutter = await run(renderedGutter)
    return gutter?.snippet.join(',') === '1,2' && gutter
  })
  await saveScreenshot('preview-snippet')
  await centerPreview('h2')
  await observe('previewResumesAfterDiagram', async () => {
    const ready = await run(`const preview = document.querySelector('[data-active=true] .standalone-preview');
      return Boolean(preview?.querySelector('[data-type=mermaid] svg') && preview.querySelector('[data-type=math] .katex'));`)
    const gutter = await run(renderedGutter)
    return ready && gutter?.source.includes('19') && [14, 15, 16, 17, 21, 22, 23].every(line =>
      !gutter.source.includes(String(line)) && !gutter.fallback.includes(String(line))) && gutter
  })
  await centerPreview('[data-type=mermaid] [data-preview-fence-fallback]')
  await observe('previewReadableFallback', async () => {
    const gutter = await run(renderedGutter)
    if (!gutter?.fallback.includes('30') || !gutter.fallback.includes('31')) return false
    return { ...gutter, rows: await verifyGutterRows(run, 'fallback') }
  })
  await saveScreenshot('preview-fallback')
  await menu('View', 'Line Numbers')
  await observe('previewToggleOff', async () => !(await run(renderedGutter)))
  await menu('View', 'Split')
  await observe('splitRetainsOffWithoutRenderedGutter', async () => await visibleSplit() && !(await run(renderedGutter)) && !(await run(sourceGutter)))
  await menu('View', 'Line Numbers')
  await observe('splitRetainsRawOnly', async () => await visibleSplit() && !(await run(renderedGutter)) && Boolean(await run(sourceGutter)))
  assert.equal(await run('return !!document.querySelector("[role=tab][aria-selected=true] [aria-label=Unsaved]")'), false)
  const lfSavedSha256 = await verifySavedCopy('editor-gutters-lf-saved.md', input)
  await close()

  await open(crlfPath, 'editor-gutters-crlf.md')
  await menu('View', 'Source')
  await observe('crlfWithoutFinalNewline', async () => {
    const gutter = await run(sourceGutter)
    return gutter?.numbers.slice(0, 5).join(',') === '1,2,3,4,5' && gutter
  })
  await showPreview()
  await centerPreview('h2')
  await observe('crlfPreviewWithoutFinalNewline', async () => {
    const gutter = await run(renderedGutter)
    return gutter?.source.includes('19') && gutter
  })
  const crlfSavedSha256 = await verifySavedCopy('editor-gutters-crlf-saved.md', crlf)
  await close()
  await menu('View', 'Auto')
  assert.deepEqual(await readFile(lfPath), input, 'View changes preserve LF bytes')
  assert.deepEqual(await readFile(crlfPath), crlf, 'View changes preserve CRLF bytes without a final newline')
  receipt.observations.unchangedFiles = { lfSha256: sha256(input), crlfSha256: sha256(crlf), lfSavedSha256, crlfSavedSha256 }
  receipt.passed = true
  await writeFile(output, JSON.stringify(receipt, null, 2) + '\n')
  return 'Source and raw Split line numbers, WYSIWYG and standalone Preview snippets and diagram gaps, Preview fallback and toggle, and unchanged LF/CRLF on the ordinary installed package'
}
