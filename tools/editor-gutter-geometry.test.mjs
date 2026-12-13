import assert from 'node:assert/strict'
import test from 'node:test'
import { assertGutterRows } from './editor-gutter-geometry.mjs'

function row(number, word, y) {
  return { number, word,
    label: { top: y - 7, bottom: y + 8, left: 4, right: 23 },
    glyph: { top: y - 9, bottom: y + 9, left: 86, right: 95 } }
}

for (const [name, first, second] of [
  ['fallback', ['30', 'flowchart LR'], ['31', 'Draft --> [']],
  ['python', ['1', 'def long_python_probe():'], ['2', 'score = 0.0']],
]) {
  test(name + ' requires separate numbers aligned to the two visible text rows', () => {
    const a = row(...first, 102.25), b = row(...second, 128.5)
    assertGutterRows(name, [a, b])
    for (const invalid of [
      undefined, [a], [a, a, b], [a, a], [b, a], [a, { ...b, label: a.label }],
      [a, { ...b, label: null }], [a, { ...b, glyph: null }],
      [a, { ...b, glyph: { ...b.glyph, right: b.glyph.left } }],
      [a, { ...b, label: { ...b.label, bottom: Infinity } }],
      [a, { ...b, label: { ...b.label, left: 87, right: 96 } }],
      [a, { ...b, label: row(...second, 137).label }],
      [a, row(...second, 116)], [a, { ...b, number: '3' }],
    ]) assert.throws(() => assertGutterRows(name, invalid), assert.AssertionError)
  })
}
