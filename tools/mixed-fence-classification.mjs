import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { arch, cpus, platform, release } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const fixture = new URL('./fixtures/mixed-fences/', import.meta.url)
const baselineCommit = 'd7e9ba56d9c688a71306e4e282e20e9779439756'
const baselineMiss = 'late-dockerfile'
const warmRuns = 25
const digest = source => createHash('sha256').update(source).digest('hex')

export function codeCases(parser, source, expectations) {
  const cases = []
  const tokens = parser.parse(source, {})
  const containers = []
  let id
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'heading_open' && token.tag === 'h2') id = tokens[index + 1].content
    if (token.type === 'list_item_open') containers.push('list')
    if (token.type === 'blockquote_open') containers.push('quote')
    if (token.type === 'list_item_close' || token.type === 'blockquote_close') containers.pop()
    if (token.type !== 'fence' && token.type !== 'code_block') continue
    const expected = expectations[cases.length]
    assert.equal(id, expected?.id, 'Each case needs its own heading and ordered expectation')
    const label = token.info.trim().split(/\s/, 1)[0] || null
    const kind = token.type === 'code_block' ? 'indented' : token.info.trim() === 'mermaid' ? 'specialized' : 'fence'
    assert.equal(label, expected.label, id)
    assert.equal(kind, expected.kind, id)
    if (expected.container) assert.equal(containers.at(-1) ?? 'root', expected.container, id)
    cases.push({ ...expected, code: token.content, info: token.info })
    id = undefined
  }
  assert.equal(cases.length, expectations.length, 'The fixture must exercise every expectation')
  return cases
}

export function classify(createCodeHighlighter, cases, enabled = true, detect = true) {
  const highlight = createCodeHighlighter(enabled, 'rendered', detect)
  return cases.map(({ id, kind, code, info }) => {
    if (kind === 'specialized') return { id, grammar: null, spans: 0, excludedLabel: info }
    const result = highlight(code, info, kind === 'indented' ? 'indented' : undefined)
    return { id, grammar: result.language, spans: result.ranges.length }
  })
}

function verify(cases, observations, baseline = false) {
  return cases.map(({ id, kind, label, expected, plainAllowed }, index) => {
    const actual = observations[index]
    const isPlain = actual.grammar === null && actual.spans === 0
    let outcome
    if (kind === 'specialized') outcome = 'specialized'
    else if (baseline && id === baselineMiss) {
      assert.ok(isPlain, 'v2.28.3 consumes its four automatic attempts before the late fence')
      outcome = 'baseline-miss'
    } else if (isPlain && plainAllowed) outcome = 'acceptable-fallback'
    else {
      assert.equal(actual.grammar, expected, `${id}: wrong grammar or required classification is missing`)
      assert.equal(actual.spans > 0, expected !== null, `${id}: unexpected plain or highlighted text`)
      outcome = isPlain ? 'plain' : 'correct'
    }
    return { ...actual, label, expected, outcome }
  })
}

function benchmarkInputs(fixtureSource, expectations) {
  const makeDocument = cases => ({
    source: cases.map(({ id, code }) => `## ${id}\n\n\`\`\`\n${code}\n\`\`\``).join('\n\n'),
    expectations: cases.map(({ id, expected = null }) => ({ id, kind: 'fence', label: null, expected, plainAllowed: expected !== null })),
  })
  return {
    mixed: { source: fixtureSource, expectations },
    mostlyAmbiguous: makeDocument(Array.from({ length: 48 }, (_, index) => ({
      id: `ambiguous-${index}`, code: `value_${index} = ${index}`,
    }))),
    overBudget: makeDocument(Array.from({ length: 80 }, (_, index) => ({
      id: `budget-${index}`, expected: index > 0 && index < 13 ? 'python' : null,
      code: index < 13
        ? `def greet_${index}(name):\n    print("hello", name)\n    return None\n# ${'a'.repeat(1120)}${index === 0 ? `\n# ${'b'.repeat(1120)}` : ''}`
        : `value_${index} = ${index}`,
    }))),
  }
}

export async function withHighlighter(frontend, use) {
  const require = createRequire(join(frontend, 'package.json'))
  const MarkdownIt = require('markdown-it')
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
  const server = await createServer({ root: frontend, configFile: false, server: { middlewareMode: true, ws: false, watch: null } })
  try {
    const { createCodeHighlighter } = await server.ssrLoadModule('/src/lib/codeHighlight.ts')
    return await use(new MarkdownIt({ html: false, linkify: true }), createCodeHighlighter)
  } finally {
    await server.close()
  }
}

function benchmark(createCodeHighlighter, cases, timedRuns) {
  const start = performance.now()
  const observations = classify(createCodeHighlighter, cases)
  const coldMs = performance.now() - start
  const samples = []
  for (let index = 0; index < timedRuns; index++) {
    const warmStart = performance.now()
    classify(createCodeHighlighter, cases)
    samples.push(performance.now() - warmStart)
  }
  samples.sort((a, b) => a - b)
  const round = ms => Number(ms.toFixed(3))
  return {
    observations,
    timing: samples.length ? {
      coldMs: round(coldMs), warmRuns: samples.length,
      warmMedianMs: round(samples[Math.floor(samples.length / 2)]),
      warmP95Ms: round(samples[Math.ceil(samples.length * 0.95) - 1]),
    } : undefined,
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    target: { type: 'string', default: fileURLToPath(new URL('..', import.meta.url)) },
    expect: { type: 'string', default: 'candidate' },
    bench: { type: 'boolean' },
    'write-copies': { type: 'string' },
  } })
  assert.ok(['candidate', 'baseline'].includes(values.expect), 'Use --expect candidate or --expect baseline')
  const lf = await readFile(new URL('mixed.md', fixture), 'utf8')
  assert.ok(!lf.includes('\r') && !lf.endsWith('\n') && lf.includes('spaces.  \n') && lf.includes('Δοκιμή 🧪'))
  const crlf = lf.replaceAll('\n', '\r\n')
  const inputs = Object.fromEntries([['lf', lf], ['crlf', crlf]].map(([name, source]) => [name, {
    bytes: Buffer.byteLength(source), sha256: digest(source),
  }]))
  const digests = await readFile(new URL('SHA256SUMS', fixture), 'utf8')
  assert.deepEqual(digests.trim().split(/\r?\n/), Object.entries(inputs).map(([name, input]) => `${input.sha256}  mixed-${name}.md`))
  if (values['write-copies']) {
    for (const [name, source] of [['lf', lf], ['crlf', crlf]]) {
      await writeFile(join(values['write-copies'], `mixed-${name}.md`), source, { flag: 'wx' })
    }
    console.log(JSON.stringify(inputs, null, 2))
    return
  }

  const target = resolve(values.target)
  const git = (...args) => execFileSync('git', ['-C', target, ...args], { encoding: 'utf8' }).trim()
  const sourceCommit = git('rev-parse', 'HEAD')
  const frontendDirty = Boolean(git('status', '--porcelain', '--', 'frontend'))
  const baseline = values.expect === 'baseline'
  if (baseline) {
    assert.equal(sourceCommit, baselineCommit, 'Baseline mode requires the exact v2.28.3 source checkout')
    assert.ok(!frontendDirty, 'Baseline frontend must match the tagged checkout')
  }
  const expectations = JSON.parse(await readFile(new URL('expectations.json', fixture), 'utf8'))
  const scenarios = benchmarkInputs(lf, expectations)
  const results = {}
  for (const [name, scenario] of Object.entries(scenarios)) {
    results[name] = await withHighlighter(join(target, 'frontend'), (parser, createCodeHighlighter) => {
      const cases = codeCases(parser, scenario.source, scenario.expectations)
      const { observations, timing } = benchmark(createCodeHighlighter, cases, values.bench ? warmRuns : 0)
      const verified = verify(cases, observations, baseline && name === 'mixed')
      if (name !== 'mixed') {
        const highlighted = verified.filter(row => row.spans > 0).map(row => row.id)
        if (name === 'overBudget') {
          if (baseline) assert.deepEqual(highlighted, ['budget-1', 'budget-2', 'budget-3', 'budget-4'])
          else assert.ok(highlighted.length > 0 && highlighted.length <= 8, 'Over-budget input must exercise bounded detection and fallback')
        }
        return { cases: cases.length, bytes: Buffer.byteLength(scenario.source), highlighted, timing }
      }

      const crlfCases = codeCases(parser, crlf, expectations)
      assert.deepEqual(classify(createCodeHighlighter, crlfCases), observations, 'Line endings must not change classification')
      assert.ok(classify(createCodeHighlighter, cases, false).every(row => row.spans === 0 && row.grammar === null), 'Global highlighting off must suppress all syntax spans')
      const late = cases.filter(row => row.id === baselineMiss)
      const isolatedLate = verify(late, classify(createCodeHighlighter, late))
      const indentedCase = cases.find(row => row.kind === 'indented')
      const indented = Array.from({ length: 5 }, (_, index) => ({
        ...indentedCase, id: `indented-${index}`, code: indentedCase.code.replace('indent_example', `indent_example_${index}`),
        expected: index < 4 ? 'python' : null,
      }))
      verify(indented, classify(createCodeHighlighter, indented))
      if (!baseline) {
        const disabled = cases.map(row => row.kind === 'fence' && !row.label ? { ...row, expected: null } : row)
        verify(disabled, classify(createCodeHighlighter, cases, true, false))
        verify(indented, classify(createCodeHighlighter, indented, true, false))
      }
      return { cases: verified, isolatedLate, isolatedIndented: classify(createCodeHighlighter, indented), timing }
    })
  }
  const host = values.bench ? { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, node: process.version } : undefined
  console.log(JSON.stringify({ sourceCommit, frontendDirty, expectation: values.expect, inputs, host, ...results }, null, 2))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) await main()
