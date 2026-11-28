// Shared Windows/Linux real-WebView journey. The installed harness uses the
// ordinary app and OS dialogs; the native harness uses its test-only I/O adapter.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'

const nodes = ['Client', 'Gateway', 'Store']
const forward = [['Client', 'Gateway', 'Calls'], ['Gateway', 'Store', 'Writes']]
const reverse = [['Gateway', 'Client', 'Replies'], ['Store', 'Gateway', 'Reports']]
const other = [['Producer', 'Consumer', 'Publishes']]
const links = edges => edges.map(([from, to, label]) => `${from} --> ${to}: ${label}`).join('\n')
const fence = source => '```plantuml\n' + source + '\n```'
const diagram = (names, edges) => ['@startuml', ...names.map(name => 'component ' + name), links(edges), '@enduml'].join('\n')
const bad = '@startuml\ncomponent Client\nClient --> Missing: Unresolved\n@enduml'
const link = 'https://example.invalid/ordinary'

function inspectSvg(svg) {
  if (!svg) return null
  const labels = [...svg.querySelectorAll('text')].map(text => {
    const siblings = [...text.parentElement.children]
    const box = siblings.find(node => node.localName === 'rect')
    const arrow = siblings.find(node => node.localName === 'polygon')
    return {
      text: text.textContent,
      box: box ? ['x', 'y', 'width', 'height'].map(name => Number(box.getAttribute(name))) : null,
      glyph: siblings.filter(node => node.localName === 'rect').length === 4,
      arrow: arrow?.getAttribute('points') ?? null,
      connector: siblings.some(node => node.localName === 'path'),
    }
  })
  return { labels, viewBox: svg.getAttribute('viewBox') }
}

function assertDiagram(result, names, edges) {
  assert.ok(result?.viewBox, 'The diagram has a bounded viewport')
  assert.deepEqual(result.labels.map(label => label.text).sort(), [...names, ...edges.map(edge => edge[2])].sort())
  for (const name of names) assert.equal(result.labels.find(label => label.text === name).glyph, true)
  const distanceToBox = ([x, y], [left, top, width, height]) => Math.hypot(
    Math.max(left - x, 0, x - left - width),
    Math.max(top - y, 0, y - top - height),
  )
  for (const [from, to, name] of edges) {
    const edge = result.labels.find(label => label.text === name)
    assert.ok(edge?.arrow && edge.connector, `Dependency ${name} has a path and an arrowhead`)
    const tip = edge.arrow.trim().split(/[,\s]+/).slice(0, 2).map(Number)
    const origin = result.labels.find(label => label.text === from).box
    const target = result.labels.find(label => label.text === to).box
    assert.ok(distanceToBox(tip, target) <= 2 && distanceToBox(tip, origin) > 2, `Dependency ${name} points to ${to}`)
  }
}

export async function verifyPlantUmlComponent({dir, artifacts, run, click, menu, open, close, saveAs, save, exportHtml, wait}) {
  const original = join(dir, 'plantuml-component.md')
  const saved = join(dir, 'plantuml-component-saved.md')
  const otherFile = join(dir, 'plantuml-other-tab.md')
  const exported = join(dir, 'plantuml-component.html')
  const source = (await readFile(new URL('./fixtures/plantuml-component.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
  const changed = source.replace(links(forward), links(reverse))
  await writeFile(original, source)
  await writeFile(otherFile, fence(diagram(['Producer', 'Consumer'], other)) + '\n')

  const selectTab = async path => {
    await click(`//button[@role="tab" and contains(., "${basename(path)}")]`)
    await wait(() => run('return document.querySelector("[role=tab][aria-selected=true]")?.textContent.includes(arguments[0])', basename(path)), 'Select ' + basename(path))
  }
  const inspectPanel = (panel, marker, fallback = null) => wait(() => run(`
    const panel = document.querySelector('[data-active=true] ' + arguments[0]);
    if (!panel || !panel.getBoundingClientRect().height) return null;
    const blocks = [...panel.querySelectorAll('[data-type=plantuml]')];
    const svg = blocks[0]?.querySelector('svg');
    if (!svg?.textContent.includes(arguments[1])) return null;
    if (arguments[2]) {
      const failed = blocks[1];
      if (blocks.length !== 2 || failed.querySelector('svg') ||
        failed.querySelector('pre')?.textContent.trim() !== arguments[2]) return null;
      const status = failed.matches('[role=status]') ? failed : failed.querySelector('[role=status]');
      const errorPrefix = arguments[0] === '.tiptap' ? 'PlantUML unavailable:' : 'PlantUML error:';
      if (!status?.textContent.startsWith(errorPrefix)) return null;
    }
    return (${inspectSvg.toString()})(svg);
  `, panel, marker, fallback), panel + ' renders ' + marker)

  await open(original, basename(original))
  await menu('View', 'WYSIWYG')
  const wysiwyg = await inspectPanel('.tiptap', 'Calls', bad)
  assertDiagram(wysiwyg, nodes, forward)
  await menu('View', 'Preview')
  const preview = await inspectPanel('.markwriter-preview', 'Calls', bad)
  assert.deepEqual(preview, wysiwyg, 'WYSIWYG and Preview render the same component geometry')
  assert.equal(await run(`
    const active = document.querySelector('[data-active=true]');
    const preview = active?.querySelector('.markwriter-preview');
    const visibleEditors = [...active?.querySelectorAll('.cm-content, .tiptap') ?? []]
      .some(editor => editor.getBoundingClientRect().height > 0);
    return !!preview && !preview.isContentEditable && !visibleEditors;
  `), true, 'Preview is read-only')
  await saveAs(saved)
  await wait(async () => (await readFile(saved, 'utf8').catch(() => null)) === source, 'view-only modes preserve exact native Save As')

  await open(otherFile, basename(otherFile))
  await menu('View', 'Split')
  assertDiagram(await inspectPanel('.markwriter-preview', 'Publishes'), ['Producer', 'Consumer'], other)
  await selectTab(saved)
  await menu('View', 'Split')
  await menu('Edit', 'Replace...')
  await wait(() => run('return document.querySelectorAll("[role=search] textarea").length === 2'), 'source Replace controls')
  const regexEnabled = await run(`return [...document.querySelectorAll('[role=search] label')].find(label => label.textContent === 'Regex')?.querySelector('input')?.checked`)
  if (regexEnabled) await click('//label[normalize-space(.)="Regex"]/input')
  await run(`
    const inputs = document.querySelectorAll('[role=search] textarea');
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    for (let i = 0; i < inputs.length; i++) {
      setValue.call(inputs[i], arguments[i]);
      inputs[i].dispatchEvent(new Event('input', {bubbles:true}));
    }
  `, links(forward), links(reverse))
  await wait(() => run('return document.querySelector("[role=search] output")?.textContent.includes("1 match")'), 'one exact component dependency replacement')
  await click('//button[normalize-space(.)="Replace All"]')
  await click('//button[normalize-space(.)="Close Find"]')
  await selectTab(otherFile)
  assertDiagram(await inspectPanel('.markwriter-preview', 'Publishes'), ['Producer', 'Consumer'], other)
  await selectTab(saved)
  const edited = await inspectPanel('.markwriter-preview', 'Replies', bad)
  assertDiagram(edited, nodes, reverse)
  await save()
  await wait(async () => (await readFile(saved, 'utf8')) === changed, 'edited component links save to the owning tab')
  await menu('Edit', 'Undo')
  assertDiagram(await inspectPanel('.markwriter-preview', 'Calls', bad), nodes, forward)
  await save()
  await wait(async () => (await readFile(saved, 'utf8')) === source, 'one Undo restores exact bytes')
  await menu('Edit', 'Redo')
  assertDiagram(await inspectPanel('.markwriter-preview', 'Replies', bad), nodes, reverse)
  await save()
  await wait(async () => (await readFile(saved, 'utf8')) === changed, 'Redo restores edited component source')
  await close()
  await open(saved, basename(saved))
  await menu('View', 'WYSIWYG')
  assert.deepEqual(await inspectPanel('.tiptap', 'Replies', bad), edited, 'reopen retains component geometry from the saved revision')

  await exportHtml(exported)
  const html = await wait(() => readFile(exported, 'utf8').catch(() => null), 'native static HTML file')
  // DOMParser creates an inert document. The exported SVG and fallback must
  // already exist there, without executing an app or export script.
  const output = await run(`
    const doc = new DOMParser().parseFromString(arguments[0], 'text/html');
    const blocks = [...doc.querySelectorAll('[data-type=plantuml]')];
    return {
      count: blocks.length,
      diagram: (${inspectSvg.toString()})(blocks[0]?.querySelector('svg')),
      fallback: blocks[1]?.querySelector('pre')?.textContent.trim(),
      href: [...doc.links].find(anchor => anchor.textContent === 'Ordinary link')?.href,
      externalResources: doc.querySelectorAll('script,link[rel=stylesheet],img,iframe,object,embed,svg [href]').length,
    };
  `, html)
  assert.deepEqual(output, {count: 2, diagram: edited, fallback: bad, href: link, externalResources: 0})
  assert.equal(await readFile(original, 'utf8'), source, 'Save As and export leave the original byte-identical')
  assert.equal(await readFile(otherFile, 'utf8'), fence(diagram(['Producer', 'Consumer'], other)) + '\n')
  await writeFile(join(artifacts, 'plantuml-component-export.html'), html)
  await writeFile(join(artifacts, 'plantuml-component-evidence.json'), JSON.stringify({wysiwyg, preview, edited, output}, null, 2))
  await close()
  await selectTab(otherFile)
  await close()
  return [
    'offline PlantUML component nodes, direction and source fallback in WYSIWYG and read-only Preview',
    'PlantUML revision and tab isolation, native Save As, exact Undo/Redo and reopen',
    'native PlantUML HTML export with matching static geometry, readable source and ordinary hyperlink',
  ]
}
