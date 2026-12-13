import assert from 'node:assert/strict'

const probes = {
  fallback: {
    selector: '.standalone-preview [data-type=mermaid] [data-preview-fence-fallback]',
    kind: 'block', rows: [['30', 'flowchart LR'], ['31', 'Draft --> [']],
  },
  python: {
    selector: '.tiptap pre>code', kind: 'snippet',
    rows: [['1', 'def long_python_probe():'], ['2', 'score = 0.0']],
  },
}

// Runs inside the installed webview. Measure a letter inside each word,
// independently of the editor's choice of a range at the start of the line.
function measureRows({ selector, kind, rows }) {
  const code = document.querySelector('[data-active=true] ' + selector)
  const pane = code?.closest('.rendered-gutter-enabled')
  if (!pane || !code.getBoundingClientRect().height) return null
  const clip = pane.getBoundingClientRect()
  const markers = [...pane.querySelectorAll('.rendered-line-numbers > .rendered-line-number-' + kind)]
  function bounds(rect) {
    if (!rect || rect.width <= 0 || rect.height <= 0 ||
        rect.top < Math.max(0, clip.top) || rect.bottom > Math.min(innerHeight, clip.bottom) ||
        rect.left < Math.max(0, clip.left) || rect.right > Math.min(innerWidth, clip.right)) return null
    return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
  }
  function letter(word) {
    let offset = code.textContent.indexOf(word)
    if (offset < 0) return null
    offset++
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (offset < node.length) {
        const range = document.createRange()
        range.setStart(node, offset)
        range.setEnd(node, offset + 1)
        return bounds(range.getBoundingClientRect())
      }
      offset -= node.length
    }
    return null
  }
  return rows.map(([number, word]) => {
    const matching = markers.filter(marker => marker.textContent === number)
    const marker = matching.length === 1 ? matching[0] : null
    const label = marker && getComputedStyle(marker).visibility === 'visible'
      ? bounds(marker.getBoundingClientRect()) : null
    return { number, word, label, glyph: letter(word) }
  })
}

export function assertGutterRows(name, measurements) {
  const expected = probes[name].rows
  assert.ok(Array.isArray(measurements) && measurements.length === expected.length, name + ' rows')
  for (const [index, [number, word]] of expected.entries()) {
    const { label, glyph, ...actual } = measurements[index]
    assert.deepEqual(actual, { number, word })
    for (const box of [label, glyph]) {
      assert.ok(box && [box.top, box.bottom, box.left, box.right].every(Number.isFinite) &&
        box.top >= 0 && box.left >= 0 && box.top < box.bottom && box.left < box.right,
      name + ' visible bounds at ' + number)
    }
    const center = box => (box.top + box.bottom) / 2
    assert.ok(label.right <= glyph.left && Math.abs(center(label) - center(glyph)) <= (glyph.bottom - glyph.top) / 3,
      name + ' alignment at ' + number)
    if (index) {
      const previous = measurements[index - 1]
      assert.ok(previous.label.bottom <= label.top && center(previous.glyph) < center(glyph),
        name + ' distinct rows at ' + number)
    }
  }
}

export async function verifyGutterRows(run, name) {
  const measurements = await run('return (' + measureRows.toString() + ')(arguments[0])', probes[name])
  assertGutterRows(name, measurements)
  return measurements
}
