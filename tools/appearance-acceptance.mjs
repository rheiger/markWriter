import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const fixture = new URL('./fixtures/source-fidelity/installed.input.md', import.meta.url)
const sampleHash = '20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e'
const paragraph = 'Intro paragraph.'
const fields = {
  theme: 'Theme',
  fontFamily: 'Source font',
  fontSize: 'Source text size',
  renderedFontFamily: 'Rendered font',
  renderedFontSize: 'Rendered text size',
}
const surfaces = {
  Source: { source: '.cm-line' },
  Split: { source: '.cm-line', rendered: '.markwriter-preview p' },
  WYSIWYG: { rendered: '.tiptap p' },
  Preview: { rendered: '.markwriter-preview p' },
}
const appearance = config => Object.fromEntries(Object.keys(fields).map(key => [key, config[key]]))
const settingValues = config => Object.fromEntries(Object.entries(appearance(config)).map(([key, value]) => [key, String(value)]))

// Discover a local font by its glyph widths against two distinct fallbacks.
// document.fonts.check() alone can succeed when a named local font is missing.
const findLocalFonts = `
  const [text, start, candidates] = arguments
  const canvas = document.createElement('canvas').getContext('2d')
  const measure = (family, sample) => {
    canvas.font = '32px ' + family
    return canvas.measureText(sample).width
  }
  const probes = [text, 'WWWW iiiii 12345']
  const chosen = []
  for (const baseline of start) {
    const match = candidates.filter(name => !chosen.some(font => font.name === name)).map(name => {
      const family = '"' + name + '"'
      const probeWidths = probes.map(probe => [family + ', serif', family + ', monospace', 'serif', 'monospace']
        .map(stack => measure(stack, probe)))
      const width = measure(family, text)
      const baselineWidth = measure(baseline, text)
      return { name, width, baselineWidth, probeWidths }
    }).find(font => font.probeWidths.some(([serif, mono, bareSerif, bareMono]) =>
      Math.abs(bareSerif - bareMono) > 3 && Math.abs(serif - mono) < 0.2) &&
      Math.abs(font.width - font.baselineWidth) > 6 &&
      chosen.every(previous => Math.abs(font.width - previous.width) > 6))
    if (!match) return null
    chosen.push(match)
  }
  return chosen
`

const measureParagraph = `
  const [selector, text] = arguments
  const paragraph = [...document.querySelectorAll('[data-active=true] ' + selector)]
    .find(element => element.textContent === text && element.getBoundingClientRect().height > 0)
  if (!paragraph) return null
  const style = getComputedStyle(paragraph)
  const range = document.createRange()
  range.selectNodeContents(paragraph)
  const bounds = range.getBoundingClientRect()
  if (bounds.width === 0) return null
  const canvas = document.createElement('canvas').getContext('2d')
  canvas.font = style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
  return { family: style.fontFamily, size: style.fontSize, width: bounds.width,
    expectedWidth: canvas.measureText(text).width }
`
const normalizeFamily = family => family.replace(/['"]/g, '').split(',').map(name => name.trim().toLowerCase()).join(',')

export async function verifyAppearanceExercise({ dir, profileDir, run, click, menu, action, snapshot, wait, restartCleanApplication, waitForWorkspace }) {
  // A hosted rehearsal can read the extracted public ZIP member directly.
  // Every edit happens in a separate disposable copy.
  const originalPath = process.env.MARKWRITER_APPEARANCE_SAMPLE ?? fixture
  const original = await readFile(originalPath)
  const digest = createHash('sha256').update(original).digest('hex')
  assert.equal(digest, sampleHash, 'source-fidelity.md from the v2.40.2 samples archive')
  const copy = join(dir, 'appearance-source-fidelity.md')
  await writeFile(copy, original, { flag: 'wx' })
  const baseline = original.toString('utf8')
  const position = baseline.indexOf('Last line.') + 'Last line.'.length
  const edited = baseline.slice(0, position) + 'X' + baseline.slice(position)
  const selection = { anchor: 0, head: 'Intro'.length }
  const startingConfig = (await snapshot()).config
  const start = appearance(startingConfig)
  const evidence = { sampleHash: digest, startingAppearance: start, stages: [] }
  const { id } = (await action('open', copy)).document
  const readSelection = () => run('return window.__MARKWRITER_ACCEPTANCE__.sourceInfo()?.selection')
  const inSource = () => wait(() => run("return !!document.activeElement?.matches('[data-active=true] .cm-content')"),
    'active Source pane focus')
  await menu('View', 'Source')
  await inSource()
  await action('selectSource', position)
  assert.equal(await run("return document.execCommand('insertText', false, 'X')"), true)
  const draft = await wait(async () => {
    const doc = (await snapshot()).document
    return doc?.id === id && doc.content === edited && doc.isDirty && doc
  }, 'fidelity draft with only the final-line edit')
  await action('selectSource', selection.anchor, selection.head)

  const revision = draft.revision
  async function expectDocument(content = edited, selected = false) {
    const doc = (await snapshot()).document
    const dirty = content !== baseline
    assert.deepEqual({ id: doc.id, content: doc.content, saved: doc.savedContent, dirty: doc.isDirty },
      { id, content, saved: baseline, dirty })
    assert.equal(await run(`return !!document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]')`),
      dirty, 'visible Unsaved indicator')
    if (dirty) assert.equal(doc.revision, revision, 'settings and views preserve the dirty revision')
    if (selected) assert.deepEqual(await readSelection(), selection, 'Source selection')
    assert.deepEqual(await readFile(copy), original, 'copy on disk remains byte-identical')
  }

  async function inspect(label, expected, widths, content = edited) {
    const live = await snapshot()
    assert.equal(live.error, null)
    assert.deepEqual(appearance(live.config), expected, label)
    const readings = {}
    for (const [view, panes] of Object.entries(surfaces)) {
      await menu('View', view)
      await wait(() => run(`
        const active = document.querySelector('[data-active=true]')
        const visible = selector => (active?.querySelector(selector)?.getBoundingClientRect().height ?? 0) > 0
        return visible('.cm-content') === arguments[0] && visible('.tiptap') === arguments[1] &&
          visible('.markwriter-preview') === arguments[2]
      `, 'source' in panes, view === 'WYSIWYG', view === 'Split' || view === 'Preview'), `${view} shows the expected panes`)
      readings[view] = {}
      for (const [pane, selector] of Object.entries(panes)) {
        const family = pane === 'source' ? expected.fontFamily : expected.renderedFontFamily
        const size = pane === 'source' ? expected.fontSize : expected.renderedFontSize
        const measured = await wait(async () => {
          const metrics = await run(measureParagraph, selector, paragraph)
          if (metrics && normalizeFamily(metrics.family) === normalizeFamily(family) &&
            metrics.size === size + 'px' && Math.abs(metrics.width - metrics.expectedWidth) < 2) return metrics
          assert.fail(JSON.stringify({ metrics, family, size }))
        }, `${label}: rendered ${paragraph} at ${size}px in ${view} ${pane}`)
        readings[view][pane] = measured
        const previous = widths?.readings[view][pane]
        if (previous) {
          const delta = Math.abs(measured.width - previous.width)
          assert.ok(pane === widths.changed ? delta > 2 : delta < 0.25,
            `${label}: ${view} ${pane} width changed by ${delta}px`)
        }
      }
      await expectDocument(content, 'source' in panes)
    }
    await menu('View', 'Source')
    await inSource()
    await expectDocument(content, true)
    const palette = await run(`
      const app = getComputedStyle(document.querySelector('.app'))
      return { theme: document.documentElement.getAttribute('data-theme'), text: app.color, background: app.backgroundColor }
    `)
    const dark = expected.theme === 'dark' ||
      expected.theme === 'system' && await run("return matchMedia('(prefers-color-scheme: dark)').matches")
    assert.deepEqual(palette, { theme: expected.theme === 'system' ? null : expected.theme,
      text: dark ? 'rgb(255, 255, 255)' : 'rgb(33, 37, 41)',
      background: dark ? 'rgb(26, 26, 26)' : 'rgb(255, 255, 255)' }, label)
    evidence.stages.push({ label, appearance: expected, palette, readings })
    return readings
  }

  async function storedAppearance() {
    const path = join(profileDir, 'preferences.json')
    try {
      const record = JSON.parse(await readFile(path, 'utf8'))
      return appearance(record.config)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  const settings = 'dialog[aria-label="Settings"][open]'
  async function openSettings() {
    await menu('File', 'Settings…')
    await wait(() => run('return !!document.querySelector(arguments[0])', settings), 'Settings dialog opened')
  }
  async function finishSettings(button) {
    await click(`//dialog[@aria-label="Settings"]//button[normalize-space(.)="${button}"]`)
    await wait(() => run('return !document.querySelector(arguments[0])', settings), `Settings ${button}`)
  }
  async function change(values, button = 'Apply') {
    await openSettings()
    for (const [key, value] of Object.entries(values)) {
      const actual = await run(`
        const dialog = document.querySelector(arguments[0])
        const field = [...dialog.querySelectorAll('label')].find(label => label.textContent.startsWith(arguments[1]))
          .querySelector('input, select')
        const prototype = field.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLSelectElement.prototype
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, arguments[2])
        field.dispatchEvent(new Event(field.tagName === 'INPUT' ? 'input' : 'change', { bubbles: true }))
        return field.value
      `, settings, fields[key], String(value))
      assert.equal(actual, String(value))
    }
    await finishSettings(button)
  }

  const startingReadings = await inspect('Starting values', start)
  const candidates = process.platform === 'win32'
    ? ['Georgia', 'Times New Roman', 'Verdana', 'Arial', 'Courier New', 'Trebuchet MS', 'Impact']
    : ['DejaVu Serif', 'Liberation Serif', 'DejaVu Sans Mono', 'Liberation Mono', 'Liberation Sans', 'DejaVu Sans']
  const fonts = await run(findLocalFonts, paragraph, [start.fontFamily, start.renderedFontFamily], candidates)
  assert.ok(fonts, `Need two measurably distinct local fonts from: ${candidates.join(', ')}`)
  evidence.localFonts = fonts
  const sourceFont = fonts[0].name
  const renderedFont = fonts[1].name

  await change({ theme: 'dark', fontFamily: sourceFont, fontSize: 22, renderedFontFamily: renderedFont, renderedFontSize: 24 }, 'Cancel')
  assert.deepEqual((await storedAppearance()) ?? start, start, 'Cancel leaves stored appearance untouched')
  let prior = await inspect('Cancel leaves original values and glyph widths', start, { readings: startingReadings })
  let expected = { ...start }
  for (const [label, values, changed] of [
    ['Light', { theme: 'light' }],
    ['Source family only', { fontFamily: sourceFont }, 'source'],
    ['Source size only', { fontSize: 22 }, 'source'],
    ['Rendered family only', { renderedFontFamily: renderedFont }, 'rendered'],
    ['Rendered size only', { renderedFontSize: 24 }, 'rendered'],
    ['Dark', { theme: 'dark' }],
  ]) {
    await change(values)
    expected = { ...expected, ...values }
    assert.deepEqual(await storedAppearance(), expected, label + ' stored appearance')
    prior = await inspect(label, expected, { readings: prior, changed })
  }

  await menu('Edit', 'Undo')
  await wait(async () => (await snapshot()).document.content === baseline, 'one Undo removes only the deliberate edit')
  await expectDocument(baseline)
  evidence.undoBeforeRestart = true
  await action('selectSource', selection.anchor, selection.head)
  await expectDocument(baseline, true)
  await restartCleanApplication()
  await waitForWorkspace()
  await inspect('Normal restart preserves appearance and the clean copy', expected, { readings: prior }, baseline)

  await openSettings()
  await click('//dialog[@aria-label="Settings"]//button[normalize-space(.)="Reset to Defaults"]')
  const reset = await run(`
    const dialog = document.querySelector(arguments[0])
    return Object.fromEntries(Object.entries(arguments[1]).map(([key, name]) => [key, [...dialog.querySelectorAll('label')]
      .find(label => label.textContent.startsWith(name)).querySelector('input, select').value]))
  `, settings, fields)
  assert.deepEqual(reset, settingValues(start), 'Reset to Defaults restores the fresh profile values')
  await finishSettings('Apply')
  assert.deepEqual(await storedAppearance(), start, 'Reset committed the starting appearance')
  assert.deepEqual((await snapshot()).config, startingConfig, 'Reset restored the isolated profile configuration')
  await inspect('Reset to starting values', start, { readings: startingReadings }, baseline)
  await action('close', id)
  await wait(async () => !(await snapshot()).documents.some(doc => doc.id === id), 'clean appearance fixture closed')
  assert.deepEqual(await readFile(copy), original)
  assert.deepEqual(await readFile(originalPath), original)
  return evidence
}
