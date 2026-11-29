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
