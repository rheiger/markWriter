import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const schemaVersion = 1
const surface = 'hosted-actual-finder'
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function* walk(element, visibleOnly = false) {
  if (visibleOnly && element.AXSubrole === 'AXDetails') return
  yield element
  for (const child of element.children ?? []) yield* walk(child, visibleOnly)
}

function staticText(element) {
  return element.AXValue || element.AXTitle || ''
}

function verifyPdf(pages, source, fences, expectedImageCount, ocr, selectedPDFText) {
  const text = pages.flatMap(page => [...walk(page)]
    .filter(element => element.AXRole === 'AXStaticText').map(staticText))
  const captions = text.filter(value => value.trim() === 'PlantUML diagram')
  assert.equal(captions.length, expectedImageCount, 'Diagram captions in Finder PDF')
  if (expectedImageCount) {
    assert.ok(text.includes('Diagram source'), 'Finder PDF exposes diagram source appendix')
    // The graphic is above the caption. Labels in the source appendix cannot satisfy this check.
    const lines = ocr.split(/\r?\n/)
    const caption = lines.findIndex(line => /^\s*PlantUML diagram\s*$/i.test(line))
    assert.ok(caption >= 0, 'Finder screenshot includes the diagram caption')
    const graphic = lines.slice(0, caption).map(line => line.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ''))
    for (const [, label] of source.matchAll(/^component (\w+)$/gm)) {
      assert.ok(graphic.includes(label), 'Missing rendered component in Finder screenshot: ' + label)
    }
  }
  assert.ok(typeof selectedPDFText === 'string' && selectedPDFText.length, 'Actual Finder PDF selection is required')
  const blocks = [...selectedPDFText.replace(/\r\n?|\f/g, '\n').matchAll(/^@startuml\n[\s\S]*?^@enduml$/gm)].map(match => match[0])
  // PDFKit inserts additional line breaks when a source line wraps, even inside a URL.
  // Reassemble each original line. A missing original line break must still fail.
  assert.equal(blocks.length, fences.length, 'Complete selectable PlantUML fence count')
  const reconstructed = blocks.map((block, index) => {
    const visual = block.split('\n')
    const expected = fences[index].replace(/\n$/, '').split('\n')
    let next = 0
    const lines = expected.map(sourceLine => {
      let line = visual[next++]
      while (line !== sourceLine && sourceLine.startsWith(line) && next < visual.length) line += visual[next++]
      assert.equal(line, sourceLine, 'Complete selectable PlantUML source line in Finder PDF')
      return line
    })
    assert.equal(next, visual.length, 'Complete selectable PlantUML source ends at the fence boundary')
    return lines.join('\n')
  })
  return { format: 'pdf', pages: pages.length, diagramCaptions: captions, visibleFallbackCount: blocks.length - expectedImageCount,
    selectionSHA256: sha256(selectedPDFText), selectableTextSha256: reconstructed.map(sha256) }
}

export function verifyPlantUmlFinder(tree, filename, source, expectedImageCount, expectedFallbackCount, ocr = '', selectedPDFText) {
  assert.equal(tree.AXRole, 'AXWindow', 'Finder Quick Look accessibility window')
  const caption = tree.children?.filter(element => element.AXRole === 'AXStaticText' && staticText(element) === filename)
  assert.equal(caption?.length, 1, 'Finder Quick Look caption identifies the selected fixture')
  const fences = [...source.matchAll(/^```plantuml\n([\s\S]*?)^```$/gm)].map(match => match[1])
  assert.equal(fences.length, expectedFallbackCount + expectedImageCount, 'Fixture fence count')
  const containers = [...walk(tree)].filter(element => element.AXSubrole === 'AXSharedDocumentContainer')
  if (containers.length) {
    assert.equal(containers.length, 1, 'One PDF document in the Finder window')
    const pages = [...walk(containers[0])].filter(element => element.AXRole === 'AXPage')
    assert.ok(pages.length, 'Finder exposes native PDF pages')
    return verifyPdf(pages, source, fences, expectedImageCount, ocr, selectedPDFText)
  }
  const webAreas = [...walk(tree)].filter(element => element.AXRole === 'AXWebArea')
  assert.equal(webAreas.length, 1, 'One Finder Quick Look web preview')
  const visible = [...walk(webAreas[0], true)]
  const images = visible.filter(element => element.AXRole === 'AXImage').map(element => element.AXDescription)
  assert.deepEqual(images, Array(expectedImageCount).fill('PlantUML diagram'), 'PlantUML images in actual Finder')

  const expected = fences.slice(expectedImageCount)
  const fallbacks = visible.filter(element => element.AXSubrole === 'AXPreformattedStyleGroup')
    .map(group => [...walk(group)].filter(element => element.AXRole === 'AXStaticText').map(staticText).join(''))
  assert.deepEqual(fallbacks, expected, 'Complete visible PlantUML fallback matches the fixture bytes')
  return { images, visibleFallbackSha256: fallbacks.map(sha256), visibleFallbackCount: fallbacks.length }
}

function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}

function hashes(results) {
  const path = join(results, 'package-hashes.txt')
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').map(line => /^([0-9a-f]{64})  /.exec(line)?.[1]).filter(Boolean)
}

function writeCase(results, suite, name, fixture, executable, failureReason = '') {
  const [packageSha256, executableSha256, rendererSha256] = hashes(results)
  const artifacts = readdirSync(results).filter(file => file.startsWith(name + '-') || file === name + '.png' || file === name + '.md').sort()
  const receipt = {
    schemaVersion, surface, suite, name, packageSha256, passed: false, artifacts,
    provider: { bundleIdentifier: 'com.markwriter.app.quicklook', executable, executableSha256, rendererSha256 },
    assertions: [],
  }
  const artifact = suffix => join(results, name + suffix)
  const stamp = suffix => Date.parse(readFileSync(artifact(suffix), 'utf8').trim())
  try {
    if (failureReason) throw new Error(failureReason)
    assert.ok(packageSha256 && executableSha256 && rendererSha256, 'Missing sealed package provenance')
    const signature = readFileSync(join(results, 'provider-identity.txt'), 'utf8')
    const cdHash = /^CDHash=([0-9a-f]+)$/m.exec(signature)?.[1]
    assert.ok(cdHash, 'Missing packaged provider code directory hash')
    receipt.provider.cdHash = cdHash
    const source = readFileSync(artifact('.md'))
    assert.ok(source.equals(readFileSync(fixture)), 'Finder did not alter the exact fixture bytes')
    receipt.fixtureSha256 = sha256(source)
    receipt.assertions.push('Exact fixture bytes preserved')
    const request = JSON.parse(readFileSync(artifact('-renderer-summary.json'), 'utf8'))
    receipt.provider.request = request
    const start = stamp('-start.txt')
    const end = stamp('-end.txt')
    assert.ok(start <= Date.parse(request.started) && Date.parse(request.ended) <= end, 'Renderer request falls inside this Finder selection interval')
    assert.equal(request.executable, executable, 'Renderer executable is the verified packaged provider')
    assert.equal(request.outcome, 'completed', 'The packaged provider completed enrichment')
    assert.equal(request.timeout, undefined, 'No renderer timeout')
    receipt.assertions.push('Exactly one completed request from the packaged provider in the selection interval')
    const capture = readFileSync(artifact('.png'))
    assert.ok(capture.subarray(0, 8).equals(pngSignature), 'Finder window screenshot retained')
    receipt.assertions.push('Captured the selected Finder Quick Look window')
    receipt.observation = {
      selectionStartedAt: new Date(start).toISOString(),
      capturedAt: new Date(stamp('-capture.txt')).toISOString(),
      scope: 'Scheduled desktop observation after the renderer deadline',
    }
    if (suite === 'plantuml') {
      const { tree, selectedPDFText, pdfSelectionError } = JSON.parse(readFileSync(artifact('-accessibility.json'), 'utf8'))
      assert.ok(!pdfSelectionError, 'Finder PDF copy failed: ' + pdfSelectionError)
      const rejected = name === 'fallback'
      receipt.accessibility = verifyPlantUmlFinder(tree, name + '.md', source.toString('utf8'), rejected ? 0 : 1, rejected ? 3 : 0, readFileSync(artifact('-ocr.txt'), 'utf8'), selectedPDFText)
      receipt.assertions.push('Verified the selected Finder fixture and the expected rendered diagram count')
      if (rejected) receipt.assertions.push('The selected Finder document exposes the complete source of all three rejected fences')
    } else {
      receipt.assertions.push('DBML Finder title and applicable fallback OCR assertions passed')
    }
    receipt.passed = true
  } catch (error) {
    receipt.failureReason = error.message
  }
  writeJson(artifact('.json'), receipt)
  if (!receipt.passed) {
    console.error(`${suite}/${name}: ${receipt.failureReason}`)
    process.exitCode = 1
  }
}

function writeResult(results, suite, status, phase, names) {
  const [packageSha256] = hashes(results)
  const cases = names.map(name => {
    const path = join(results, name + '.json')
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'))
    return { name, passed: false, assertions: [], failureReason: 'Case did not run', artifacts: [] }
  })
  const passed = status === '0' && cases.every(testCase => testCase.passed)
  const result = { schemaVersion, surface, suite, packageSha256, passed, cases }
  if (!passed) result.failureReason = `Finder suite failed during ${phase}`
  writeJson(join(results, 'result.json'), result)
  if (!passed) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , operation, ...args] = process.argv
  if (operation === 'case') writeCase(...args)
  else if (operation === 'result') {
    const [results, suite, status, phase, ...names] = args
    writeResult(results, suite, status, phase, names)
  } else throw new Error('Expected Finder case or suite receipt operation')
}
