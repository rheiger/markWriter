import { installedFenceFixture } from './explicit-fence-acceptance.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const preference = 'detectUnlabeledCodeFences'
const controlName = 'Detect language in unlabeled code fences'
const control = `//dialog//label[normalize-space(.)="${controlName}"]/input`
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export async function verifyInstalledMixedFences({ root, dir, artifacts, profile, binary, open, close, mode, menu, click,
  run, wait, saveAs, exportHtml, syntaxHighlighting, restart, type }) {
  const corpus = join(root, 'tools/fixtures/mixed-fences')
  const fixture = await installedFenceFixture()
  const expectations = JSON.parse(await readFile(join(corpus, 'expectations.json'), 'utf8'))
  const ordered = Array.isArray(expectations) ? expectations : expectations.cases
  const late = ordered.findIndex(entry => entry.expected === 'dockerfile' && !entry.label && !entry.plainAllowed)
  const explicit = ordered.findIndex(entry => entry.label && entry.expected === 'python')
  assert.ok(late >= 4 && explicit >= 0, 'Mixed acceptance requires the late Dockerfile and an explicit Python control')
  const ids = [ordered[late].id, ordered[explicit].id, 'explicit-sed', 'explicit-rpm', 'unrelated-spec']
  const expectedText = ids.map(id => {
    const section = fixture.split(`\n## ${id}\n`)[1]
    const block = section?.match(/^\n```[^\n]*\n([\s\S]*?)\n```(?:\n|$)/)
    assert.ok(block, `Missing fixture code for ${id}`)
    return block[1]
  })
  const input = fixture.replaceAll('\n', '\r\n')
  const file = join(dir, 'mixed-fences-crlf.md')
  await writeFile(file, input)
  const preferences = async () => JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).config
  const checked = () => run(`const label = [...document.querySelectorAll('dialog[open] label')]
    .find(label => label.textContent.trim() === arguments[0]); return label?.querySelector('input').checked ?? null`, controlName)
  const openSettings = async expected => {
    await menu('File', 'Settings…')
    await wait(async () => await checked() === expected, `installed unlabeled-fence preference is ${expected}`)
  }
  const finishSettings = async action => {
    await click(`//dialog//button[normalize-space(.)="${action}"]`)
    await wait(() => run('return !document.querySelector("dialog[open]")'), `Settings ${action} completed`)
  }
  const colors = (automatic, explicit) => [automatic, explicit, explicit, explicit, false]
  const verifyMode = async (markdown, expected) => {
    await mode(markdown)
    const selector = markdown ? '.markwriter-preview' : '.tiptap'
    const observed = await wait(async () => {
      const result = await run(`const root = document.querySelector('[data-active=true] ' + arguments[0]);
        return arguments[1].map(id => {
          const heading = [...(root?.querySelectorAll('h2') ?? [])].find(heading => heading.textContent === id);
          const node = heading?.nextElementSibling?.querySelector('code');
          return node ? { text: node.textContent.replace(/\\n$/, ''), colored: !!node.querySelector('[class*=hljs-]') } : null;
        });`, selector, ids)
      return result.every((entry, index) => entry?.colored === expected[index]) && result
    }, `${selector} late automatic and explicit highlighting: ${expected.join(', ')}`)
    assert.deepEqual(observed.map(({ text }) => text), expectedText, `${selector} preserves fixture code`)
  }
  const verifySource = async (code, expected) => {
    const line = code.split('\n').find(text => text.trim())
    assert.ok(line, 'Late source line must be nonempty')
    await mode(true)
    await run('document.querySelector("[data-active=true] .cm-scroller").scrollTop = 0')
    await wait(() => run(`const scroller = document.querySelector('[data-active=true] .cm-scroller');
      const line = [...scroller.querySelectorAll('.cm-line')].find(line => line.textContent.trim() === arguments[0]);
      if (line) return !!line.querySelector('[class*=hljs-]') === arguments[1];
      const max = scroller.scrollHeight - scroller.clientHeight;
      const next = scroller.scrollTop >= max - 1 ? 0 : scroller.scrollTop + scroller.clientHeight * 0.7;
      scroller.scrollTop = next;
      return false;`, line.trim(), expected), `CodeMirror late fence highlighting is ${expected}`)
  }
  const verifyExport = async (phase, expected) => {
    const destination = join(dir, `mixed-fences-${phase}.html`)
    await exportHtml(destination)
    const html = await wait(() => readFile(destination, 'utf8').catch(() => null), `offline HTML export (${phase})`)
    const rendered = await run(`const parsed = new DOMParser().parseFromString(arguments[0], 'text/html');
      return { scripts: parsed.scripts.length, links: [...parsed.querySelectorAll('a[href]')].map(a => a.getAttribute('href')),
        blocks: arguments[1].map(id => {
          const heading = [...parsed.querySelectorAll('h2')].find(heading => heading.textContent === id);
          const node = heading?.nextElementSibling?.querySelector('code');
          return node ? { text: node.textContent.replace(/\\n$/, ''), colored: !!node.querySelector('[class*=hljs-]') } : null;
        }) };`, html, ids)
    assert.deepEqual(rendered.blocks, expectedText.map((text, index) => ({ text, colored: expected[index] })))
    assert.equal(rendered.scripts, 0)
    assert.ok(rendered.links.includes('https://example.com/'), 'Exported Markdown hyperlink retains its destination')
    await writeFile(join(artifacts, `mixed-fence-${phase}.html`), html)
    return hash(html)
  }

  await open(file, 'mixed-fences-crlf.md')
  await syntaxHighlighting(true, 'toolbar')
  await openSettings(true)
  await click(control)
  await finishSettings('Cancel')
  await verifyMode(true, colors(true, true))
  await verifySource(expectedText[0], true)
  await verifySource(expectedText[2], true)
  await verifySource(expectedText[3], true)
  await verifySource(expectedText[4], false)
  await verifyMode(false, colors(true, true))
  const enabledExport = await verifyExport('enabled', colors(true, true))

  await openSettings(true)
  await click(control)
  await finishSettings('Apply')
  await wait(async () => (await preferences())[preference] === false, 'detection disabled in the native profile')
  await verifyMode(true, colors(false, true))
  await verifySource(expectedText[0], false)
  await verifyMode(false, colors(false, true))
  const disabledExport = await verifyExport('disabled', colors(false, true))
  await syntaxHighlighting(false, 'toolbar')
  await verifyMode(true, colors(false, false))
  await verifyMode(false, colors(false, false))
  await syntaxHighlighting(true, 'toolbar')

  await restart()
  await openSettings(false)
  await click('//dialog//button[normalize-space(.)="Reset to Defaults"]')
  await wait(checked, 'Reset restores detection in the Settings draft')
  await finishSettings('Apply')
  await wait(async () => (await preferences())[preference] === true, 'Reset is persisted after Apply')
  await verifyMode(true, colors(true, true))
  const saved = join(dir, 'mixed-fences-saved.md')
  await saveAs(saved)
  await wait(async () => (await readFile(saved, 'utf8').catch(() => null)) === input, 'exact CRLF bytes after mixed-fence mode and preference changes')
  await wait(() => run(`return document.querySelector('[role=tab][aria-selected=true]')?.textContent.includes('mixed-fences-saved.md') &&
    !document.querySelector('.status-item.loading')`), 'mixed fence Save As completed for the expected tab')

  await run('document.querySelector("[data-active=true] .cm-scroller").scrollTop = 0')
  await wait(() => run(`const editor = document.querySelector('[data-active=true] .cm-content');
    const first = editor.querySelector('.cm-line');
    if (first?.textContent !== arguments[0]) return false;
    editor.focus(); getSelection().collapse(first.firstChild, 0); return true;`, fixture.split('\n', 1)[0]),
  'first source line is visible and focused')
  const start = performance.now()
  await type('Z')
  await wait(() => run(`return document.querySelector('[data-active=true] .cm-content .cm-line')?.textContent.startsWith('Z') &&
    !!document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]')`), 'typed native WebView key appears in the dirty mixed document')
  const typingMs = Math.round(performance.now() - start)
  await menu('Edit', 'Undo')
  await wait(() => run('return !document.querySelector("[role=tab][aria-selected=true] [aria-label=Unsaved]")'), 'single Undo restores clean mixed document')
  assert.equal(await readFile(file, 'utf8'), input)
  assert.equal(await readFile(saved, 'utf8'), input)
  await close()

  const receipt = { passed: true, source: process.env.GITHUB_SHA, arch: process.arch, platform: process.platform,
    executableSha256: hash(await readFile(binary)), ids, fixtureSha256: hash(input),
    savedSha256: hash(await readFile(saved)), enabledExport, disabledExport, typingMs }
  await writeFile(join(artifacts, 'mixed-fence-evidence.json'), JSON.stringify(receipt, null, 2) + '\n')
  return 'installed mixed-fence Source, WYSIWYG, Preview and offline HTML, Settings Cancel/Apply/Reset, restart, native typing/Undo and exact CRLF Save As'
}
