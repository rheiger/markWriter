import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { verifyPlantUmlFinder } from './finder-package-evidence.mjs'

const fixture = name => {
  const url = new URL('../native/quicklook/tests/fixtures/components/' + name + '.md', import.meta.url)
  return readFileSync(url, 'utf8').replace(/\r\n/g, '\n')
}
const text = value => ({ AXRole: 'AXStaticText', AXValue: value })
const pre = value => ({ AXRole: 'AXGroup', AXSubrole: 'AXPreformattedStyleGroup', children: [text(value)] })
const window = (name, children) => ({
  AXRole: 'AXWindow',
  children: [{ AXRole: 'AXWebArea', children }, text(name + '.md')],
})

test('identifies a single diagram and corresponding Finder fixture by accessibility', () => {
  const source = fixture('components')
  const image = { AXRole: 'AXImage', AXDescription: 'PlantUML diagram' }
  const hidden = { AXSubrole: 'AXDetails', children: [pre(source)] }
  const tree = window('components', [image, hidden])
  assert.deepEqual(verifyPlantUmlFinder(tree, 'components.md', source, 1, 0).images, ['PlantUML diagram'])
  assert.throws(() => verifyPlantUmlFinder(tree, 'other.md', source, 1, 0), /caption/)
  assert.throws(() => verifyPlantUmlFinder(window('components', [image, image]), 'components.md', source, 1, 0), /images/)
})

test('requires all rejected source bytes from visible preformatted accessibility groups', () => {
  const source = fixture('fallback')
  const first = '@startuml\ncomponent Gateway\nGateway --> Missing: UndeclaredEndpoint\n@enduml\n'
  const second = '@startuml\ncomponent Gateway\n!include https://127.0.0.1:9/offline-sentinel.puml\n@enduml\n'
  const third = '@startuml\ncomponent Gateway\nclass MixedType\nGateway --> MixedType: MixedDiagram\n@enduml\n'
  const verify = groups => verifyPlantUmlFinder(window('fallback', groups), 'fallback.md', source, 0, 3)
  assert.equal(verify([pre(first), pre(second), pre(third)]).visibleFallbackCount, 3)
  assert.throws(() => verify([pre(first.replace('component Gateway\n', '')), pre(second), pre(third)]), /Complete visible/)
  assert.throws(() => verify([pre(first), pre(second), pre(third.trimEnd())]), /Complete visible/)
  assert.throws(() => verify([pre(first), pre(second), text(third)]), /Complete visible/)
  assert.throws(() => verify([pre(first), pre(second), { AXSubrole: 'AXDetails', children: [pre(third)] }]), /Complete visible/)
})

const pdfWindow = (name, pages) => ({
  AXRole: 'AXWindow',
  children: [
    { AXRole: 'AXGroup', AXSubrole: 'AXSharedDocumentContainer',
      children: pages.map(values => ({ AXRole: 'AXPage', children: values.map(text) })) },
    text(name + '.md'),
  ],
})

test('requires diagram labels above the PDF caption and complete selectable source across pages', () => {
  const source = fixture('reverse')
  const pages = [['Reverse dependency', 'PlantUML diagram', 'Diagram source', '1. PlantUML diagram',
    '@startuml', 'component Gateway\ncomponent Service'], ['Service --> Gateway: Returns\n@enduml']]
  const verify = (pages, ocr) => verifyPlantUmlFinder(pdfWindow('reverse', pages), 'reverse.md', source, 1, 0, ocr, pages.flat().join('\n'))
  const screen = 'Reverse dependency\nService\nReturns\nGateway\nPlantUML diagram\nDiagram source'
  assert.equal(verify(pages, screen).pages, 2)
  assert.throws(() => verify(pages, 'PlantUML diagram\ncomponent Gateway\ncomponent Service'), /rendered component/)
  assert.throws(() => verify(pages, 'component Gateway\ncomponent Service\nService --> Gateway: Returns\nPlantUML diagram'), /rendered component/)
  assert.throws(() => verify(pages.slice(0, 1), screen), /Complete selectable/)
})

test('accepts a PDF line wrap inside a fallback URL and rejects changed source characters', () => {
  const source = fixture('fallback')
  const blocks = [...source.matchAll(/^```plantuml\n([\s\S]*?)^```$/gm)].map(match => match[1].trimEnd())
  const axGroups = ['@startuml', 'component Gateway\nGateway -->', '@enduml', 'Missing: UndeclaredEndpoint']
  const verify = values => verifyPlantUmlFinder(pdfWindow('fallback', [axGroups]), 'fallback.md', source, 0, 3, '', values.join('\n'))
  blocks[1] = blocks[1].replace('offline-sentinel', 'offline-\nsentinel')
  assert.equal(verify(['1', '4', 'Unsupported components\nretain source', ...blocks]).visibleFallbackCount, 3)
  assert.throws(() => verify(blocks.map(value => value.replace('offline-', 'off-line-'))), /Complete selectable/)
  assert.throws(() => verify(blocks.map(value => value.replace('component Gateway\nGateway', 'component GatewayGateway'))), /Complete selectable/)
  assert.throws(() => verify([...axGroups, ...blocks.slice(1)]), /Complete selectable/)
  assert.throws(() => verify(blocks.reverse()), /Complete selectable/)
  assert.throws(() => verifyPlantUmlFinder(pdfWindow('fallback', [blocks]), 'fallback.md', source, 0, 3), /selection is required/)
})
