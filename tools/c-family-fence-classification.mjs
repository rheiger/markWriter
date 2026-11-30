import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { classify, codeCases, withHighlighter } from './mixed-fence-classification.mjs'

const fixture = new URL('./fixtures/c-family-fences/', import.meta.url)
const taggedSource = 'ed715305618dea13dea49be5b8ac5c1d89577227'
const digest = input => createHash('sha256').update(input).digest('hex')
const sampleCount = 25

async function readCorpus(name, manifest) {
  const lf = await readFile(new URL(name + '.md', fixture), 'utf8')
  const expectationsFile = await readFile(new URL(name + '.expectations.json', fixture), 'utf8')
  const expectations = JSON.parse(expectationsFile)
  assert.ok(!lf.includes('\r') && !lf.endsWith('\n'), `${name} requires LF and no final newline`)
  assert.ok(lf.includes('café 🧪.  \n') && lf.includes('[Example link](https://example.com/)'),
    `${name} requires Unicode, a hard break and an active link`)
  assert.equal(new Set(expectations.map(({ id }) => id)).size, expectations.length, `${name} case IDs must be unique`)
  const sources = { lf, crlf: lf.replaceAll('\n', '\r\n') }
  const inputs = Object.fromEntries(Object.entries(sources).map(([ending, source]) => {
    const filename = `${name}-${ending}.md`
    const sha256 = digest(source)
    assert.ok(manifest.includes(`${sha256}  ${filename}`), `${filename} differs from the fixture manifest`)
    return [ending, { filename, bytes: Buffer.byteLength(source), sha256 }]
  }))
  return { sources, inputs, expectations, expectationsSha256: digest(expectationsFile) }
}

function disposition({ kind, label, expected, plainAllowed }, { grammar, spans }) {
  if (kind === 'specialized') return 'specialized'
  if (grammar === null && spans === 0) {
    if (expected !== null && !plainAllowed) return 'missed-positive'
    return label ? 'explicit-plain' : 'plain-fallback'
  }
  if (grammar !== expected || spans === 0) return 'wrong'
  return label ? 'explicit-correct' : 'correct'
}

function timingSummary(samples) {
  samples.sort((a, b) => a - b)
  return {
    medianMs: Number(samples[Math.floor(samples.length / 2)].toFixed(3)),
    p95Ms: Number(samples[Math.ceil(samples.length * 0.95) - 1].toFixed(3)),
  }
}

async function measure(target, corpus, benchmark) {
  return withHighlighter(join(target, 'frontend'), (parser, createHighlighter) => {
    const lf = codeCases(parser, corpus.sources.lf, corpus.expectations)
    const crlf = codeCases(parser, corpus.sources.crlf, corpus.expectations)

    const started = performance.now()
    const observed = classify(createHighlighter, lf)
    const firstPassMs = Number((performance.now() - started).toFixed(3))
    let timing
    if (benchmark) {
      const changedIndex = lf.findIndex(({ category }) => category === 'required-positive')
      assert.ok(changedIndex >= 0, 'The changed-input timing requires a positive fence')
      const warmSamples = []
      const changedSamples = []
      for (let index = 0; index < sampleCount; index++) {
        const warmStarted = performance.now()
        classify(createHighlighter, lf)
        warmSamples.push(performance.now() - warmStarted)
      }
      for (let index = 0; index < sampleCount; index++) {
        const input = lf.slice()
        const changed = input[changedIndex]
        input[changedIndex] = { ...changed, code: changed.code + `// Run ${index}\n` }
        const changedStarted = performance.now()
        classify(createHighlighter, input)
        changedSamples.push(performance.now() - changedStarted)
      }
      timing = { firstPassMs, sampleCount, warm: timingSummary(warmSamples), changed: timingSummary(changedSamples) }
    }

    assert.deepEqual(crlf, lf, 'Line endings must yield the same parsed fence bodies')
    assert.deepEqual(classify(createHighlighter, crlf), observed, 'Line endings must preserve classification and spans')
    const disabled = classify(createHighlighter, lf, true, false)
    assert.deepEqual(disabled, observed.map((row, index) => lf[index].label ? row : {
      id: row.id, grammar: null, spans: 0,
    }), 'Detection off must keep explicit results and leave unlabeled fences plain')
    assert.ok(classify(createHighlighter, lf, false).every(row => row.grammar === null && row.spans === 0),
      'The global switch must suppress all syntax spans')
    return {
      inputs: corpus.inputs,
      expectationsSha256: corpus.expectationsSha256,
      cases: corpus.expectations.map((expected, index) => ({
        ...expected,
        ...observed[index],
        disposition: disposition(expected, observed[index]),
      })),
      timing,
    }
  })
}

function qualify(expect, results, baseline) {
  const failures = []
  const improvements = []
  for (const [name, result] of Object.entries(results)) {
    const previous = baseline?.corpora[name]
    if (previous) {
      assert.deepEqual(result.inputs, previous.inputs, `${name} input bytes differ from the baseline receipt`)
      assert.equal(result.expectationsSha256, previous.expectationsSha256, `${name} expectations differ from the baseline receipt`)
    }
    for (const [index, row] of result.cases.entries()) {
      const prior = previous?.cases[index]
      if (prior) assert.equal(row.id, prior.id, `${name} case order differs from the baseline receipt`)
      if (expect === 'shipped') {
        if (row.grammar !== prior?.grammar || row.spans !== prior?.spans) {
          failures.push(`${row.id}: observed result differs from v2.29.3`)
        }
        continue
      }
      if (row.disposition === 'wrong' && (expect === 'candidate' || row.label || row.category === 'existing-positive')) {
        failures.push(`${row.id}: unexpected grammar or spans`)
      }
      if (row.expected !== null && row.spans === 0 &&
          (row.label || row.category === 'existing-positive' || prior?.grammar === row.expected)) {
        failures.push(`${row.id}: explicit or previously correct result stayed plain`)
      }
      if (row.label && prior && (row.grammar !== prior.grammar || row.spans !== prior.spans)) {
        failures.push(`${row.id}: explicit control changed since the baseline`)
      }
      if (prior?.disposition === 'missed-positive' && row.disposition === 'correct') improvements.push(row.id)
    }
  }
  if (expect === 'candidate' && improvements.length === 0) failures.push('The candidate needs at least one newly correct positive')
  return { passed: failures.length === 0, improvements, failures }
}

async function main() {
  const { values } = parseArgs({ options: {
    target: { type: 'string', default: fileURLToPath(new URL('..', import.meta.url)) },
    expect: { type: 'string', default: 'candidate' },
    corpus: { type: 'string', default: 'all' },
    'baseline-receipt': { type: 'string' },
    'write-copies': { type: 'string' },
    bench: { type: 'boolean' },
  } })
  assert.ok(['baseline', 'candidate', 'shipped'].includes(values.expect), 'Use --expect baseline, candidate or shipped')
  assert.ok(['tuning', 'evaluation', 'all'].includes(values.corpus), 'Use --corpus tuning, evaluation or all')
  const names = values.corpus === 'all' ? ['tuning', 'evaluation'] : [values.corpus]
  const manifest = (await readFile(new URL('SHA256SUMS', fixture), 'utf8')).trim().split('\n')
  const corpora = await Promise.all(names.map(name => readCorpus(name, manifest)))
  if (values['write-copies']) {
    for (const corpus of corpora) {
      for (const [ending, source] of Object.entries(corpus.sources)) {
        await writeFile(join(values['write-copies'], corpus.inputs[ending].filename), source, { flag: 'wx' })
      }
    }
    console.log(JSON.stringify(corpora.map(({ inputs }) => inputs), null, 2))
    return
  }
  const target = resolve(values.target)
  const git = (...args) => execFileSync('git', ['-C', target, ...args], { encoding: 'utf8' }).trim()
  const sourceCommit = git('rev-parse', 'HEAD')
  const frontendDirty = Boolean(git('status', '--porcelain', '--', 'frontend'))
  assert.ok(!frontendDirty, 'The measured frontend must match its reported source commit')
  let baseline
  if (values.expect === 'baseline') {
    assert.equal(sourceCommit, taggedSource, 'Baseline requires the exact v2.29.3 checkout')
  } else {
    assert.ok(values['baseline-receipt'], 'Comparison requires a matching --baseline-receipt')
    baseline = JSON.parse(await readFile(values['baseline-receipt'], 'utf8'))
    assert.equal(baseline.sourceCommit, taggedSource, 'Comparison requires an exact v2.29.3 receipt')
    assert.ok(baseline.expectation === 'baseline' && !baseline.frontendDirty && baseline.qualification.passed,
      'Comparison requires a valid baseline receipt')
    for (const name of names) assert.ok(baseline.corpora[name], `The baseline receipt must cover ${name}`)
  }
  const lock = JSON.parse(await readFile(join(target, 'frontend/package-lock.json'), 'utf8'))
  const host = {
    platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, node: process.version,
    npm: execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(),
    packages: Object.fromEntries(['markdown-it', 'vite', 'lowlight', 'highlight.js'].map(pkg => [
      pkg, lock.packages['node_modules/' + pkg].version,
    ])),
  }
  const results = {}
  for (const [index, name] of names.entries()) results[name] = await measure(target, corpora[index], values.bench)
  const qualification = qualify(values.expect, results, baseline)
  console.log(JSON.stringify({ sourceCommit, frontendDirty, expectation: values.expect, host, corpora: results, qualification }, null, 2))
  if (!qualification.passed) process.exitCode = 1
}

await main()
