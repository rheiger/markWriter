// Experimental allowlist, not a complete PlantUML parser. Unsupported input
// must remain source in its caller; this function never rewrites Markdown.
export const PLANTUML_LIMITS = { inputBytes: 8192, lines: 200, entities: 40, members: 200, relations: 100, outputBytes: 512 * 1024 } as const
type Member = { visibility: '+' | '-'; name: string; type: string }
type Entity = { name: string; role: 'actor' | 'participant' | 'class' | 'component'; members: Member[] }
type Relation = { from: string; to: string; label: string; operator: '->' | '-->' | '--'; cardinalities: [string | undefined, string | undefined] | [] }
export type PlantUmlInput = { kind: 'sequence' | 'class' | 'component'; source: string; entities: number; relations: number; expectedEntities: Entity[]; expectedRelations: Relation[] }
const ID = '[A-Za-z_][A-Za-z0-9_]{0,31}'
const LABEL = '[A-Za-z0-9][A-Za-z0-9 .,()_-]{0,79}'
const reserved = new Set('actor participant class interface enum abstract object component database note end startuml enduml title skinparam'.split(' '))
const declareSequence = new RegExp(`^(actor|participant)\\s+(${ID})$`)
const directedRelation = new RegExp(`^(${ID})\\s*(->|-->)\\s*(${ID})\\s*:\\s*(${LABEL})$`)
const declareClass = new RegExp(`^class\\s+(${ID})(?:\\s*(\\{))?$`)
const declareComponent = new RegExp(`^component\\s+(${ID})$`)
const member = new RegExp(`^[+-]\\s*(${ID})\\s*:\\s*(${ID})$`)
const relationship = new RegExp(`^(${ID})(?:\\s+"([0-9*]{1,8})")?\\s+--\\s+(?:"([0-9*]{1,8})"\\s+)?(${ID})\\s*:\\s*(${LABEL})$`)
const bytes = (text: string) => new TextEncoder().encode(text).length

export function plantUmlSourceBytes(source: string): number | undefined {
  if (source.length > PLANTUML_LIMITS.inputBytes) return undefined
  const size = bytes(source)
  return size <= PLANTUML_LIMITS.inputBytes ? size : undefined
}

export function validatePlantUml(source: string): PlantUmlInput {
  if (plantUmlSourceBytes(source) === undefined) throw new Error('PlantUML input limit exceeded')
  const lines = source.split(/\r?\n/)
  if (lines.length > PLANTUML_LIMITS.lines) throw new Error('PlantUML line limit exceeded')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (lines.shift()?.trim() !== '@startuml' || lines.pop()?.trim() !== '@enduml') throw new Error('PlantUML requires a single @startuml and @enduml')
  const names = new Set<string>(), references: string[] = []
  const expectedEntities: Entity[] = [], expectedRelations: Relation[] = []
  let kind: PlantUmlInput['kind'] | undefined, inClass = false, members = 0, relations = 0
  let hasForwardDependency = false
  const setKind = (next: PlantUmlInput['kind']) => { if (kind && kind !== next) throw new Error('Mixed PlantUML diagrams are unsupported'); kind = next }
  const addName = (name: string, role: Entity['role']) => {
    if (reserved.has(name.toLowerCase()) || names.has(name)) throw new Error('Unsupported or duplicate PlantUML name')
    names.add(name); expectedEntities.push({name, role, members:[]})
    if (names.size > PLANTUML_LIMITS.entities) throw new Error('PlantUML entity limit exceeded')
  }
  const addRelation = (a: string, b: string) => {
    references.push(a, b)
    if (++relations > PLANTUML_LIMITS.relations) throw new Error('PlantUML relationship limit exceeded')
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (inClass) {
      if (line === '}') { inClass = false; continue }
      const field = member.exec(line)
      if (!field || ++members > PLANTUML_LIMITS.members) throw new Error('Unsupported PlantUML class member')
      expectedEntities[expectedEntities.length - 1].members.push({visibility:line[0] as '+' | '-', name:field[1], type:field[2]})
      continue
    }
    let match = declareSequence.exec(line)
    if (match) { setKind('sequence'); addName(match[2], match[1] as 'actor' | 'participant'); continue }
    match = directedRelation.exec(line)
    if (match) {
      hasForwardDependency ||= !names.has(match[1]) || !names.has(match[3])
      addRelation(match[1], match[3])
      expectedRelations.push({from:match[1], to:match[3], label:match[4], operator:match[2] === '-->' ? '-->' : '->', cardinalities:[]})
      continue
    }
    match = declareClass.exec(line)
    if (match) { setKind('class'); addName(match[1], 'class'); inClass = Boolean(match[2]); continue }
    match = declareComponent.exec(line)
    if (match) { setKind('component'); addName(match[1], 'component'); continue }
    match = relationship.exec(line)
    if (match) { setKind('class'); addRelation(match[1], match[4]); expectedRelations.push({from:match[1], to:match[4], label:match[5], operator:'--', cardinalities:[match[2], match[3]]}); continue }
    throw new Error('Unsupported PlantUML syntax')
  }
  if (inClass || !kind || !names.size || kind === 'sequence' && !relations) throw new Error('Incomplete PlantUML diagram')
  if (references.some(name => !names.has(name))) throw new Error('Undeclared PlantUML participant, class or component')
  if (kind === 'class' && expectedRelations.some(relation => relation.operator !== '--')) throw new Error('Mixed PlantUML diagrams are unsupported')
  if (kind === 'component') {
    if (hasForwardDependency) throw new Error('Declare PlantUML components before their dependencies')
    if (expectedRelations.some(relation => relation.operator !== '-->' || relation.from === relation.to)) throw new Error('Unsupported PlantUML component dependency')
  }
  return { kind, source, entities: names.size, relations, expectedEntities, expectedRelations }
}

type Point = { x: number; y: number }
type Box = { x: number; y: number; width: number; height: number }
const SVG_NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?'
function svgNumber(element: Element, attribute: string): number {
  const value = element.getAttribute(attribute)
  if (value === null || !new RegExp(`^${SVG_NUMBER}$`).test(value)) throw new Error('Invalid PlantUML geometry')
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || Math.abs(parsed) > 100000) throw new Error('Invalid PlantUML geometry')
  return parsed
}
function svgBox(element: Element | null): Box {
  if (!element) throw new Error('PlantUML geometry missing')
  const box = {x:svgNumber(element, 'x'), y:svgNumber(element, 'y'), width:svgNumber(element, 'width'), height:svgNumber(element, 'height')}
  if (box.width <= 0 || box.height <= 0) throw new Error('Invalid PlantUML geometry')
  return box
}
function visibleElement(element: Element): void {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = node.getAttribute('style')
    if (['transform', 'clip-path', 'mask', 'filter', 'display', 'visibility'].some(name => node!.hasAttribute(name)) || style !== null && !(node === element && node.localName === 'text' && style === 'white-space: pre') || ['opacity', 'stroke-opacity', 'fill-opacity'].some(name => node!.hasAttribute(name) && svgNumber(node!, name) !== 1)) throw new Error('Hidden or transformed PlantUML geometry')
  }
}
function visibleText(text: Element, canvas: Box): Point {
  visibleElement(text)
  if (text.localName !== 'text' || Array.from(text.childNodes).some(child => child.nodeType !== 3) || (text.getAttribute('fill') ?? '').toLowerCase() !== '#000000' || (svgNumber(text, 'font-size') < 8 || svgNumber(text, 'font-size') > 32)) throw new Error('Invisible PlantUML text')
  const point = {x:svgNumber(text, 'x'), y:svgNumber(text, 'y')}
  if (!insideCanvas(point, canvas)) throw new Error('Out-of-bounds PlantUML text')
  return point
}
function visibleStroke(element: Element): void {
  // The pinned default style emits explicit opaque RGB strokes. Reject other
  // appearances instead of guessing whether a relationship remains visible.
  visibleElement(element)
  if ((element.getAttribute('stroke') ?? '').toLowerCase() !== '#181818' || svgNumber(element, 'stroke-width') !== 1) throw new Error('Invisible PlantUML relationship geometry')
}
// The narrow actor subset uses PlantUML's four straight body segments.
// Fail closed when a future engine changes those shapes instead of trusting metadata.
function verifyActorBody(path: Element, center: Point, radius: number, canvas: Box): void {
  visibleElement(path)
  if ((path.getAttribute('stroke') ?? '').toLowerCase() !== '#181818' || svgNumber(path, 'stroke-width') < 0.5) throw new Error('Invisible PlantUML actor geometry')
  const d = path.getAttribute('d') ?? '', tokens = d.match(new RegExp(`${SVG_NUMBER}|[A-Za-z]`, 'g')) ?? []
  if (d.replace(new RegExp(`${SVG_NUMBER}|[ML]|[\\s,]`, 'g'), '')) throw new Error('Unsupported PlantUML actor geometry')
  const number = () => { const v=tokens.shift(); if (!v || !new RegExp(`^${SVG_NUMBER}$`).test(v) || !Number.isFinite(Number(v))) throw new Error('Invalid PlantUML actor geometry'); return Number(v) }
  const point = (): Point => { const result={x:number(),y:number()}; if (!insideCanvas(result, canvas)) throw new Error('Out-of-bounds PlantUML actor geometry'); return result }
  const segments: [Point,Point][] = []
  while (tokens.length) {
    if (tokens.shift() !== 'M') throw new Error('Unsupported PlantUML actor geometry')
    const start = point()
    if (tokens.shift() !== 'L') throw new Error('Unsupported PlantUML actor geometry')
    segments.push([start,point()])
  }
  if (segments.length !== 4) throw new Error('Incomplete PlantUML actor geometry')
  const [[head,waist],[armLeft,armRight],[leftStart,leftEnd],[rightStart,rightEnd]] = segments
  const near = (a: number,b: number) => Math.abs(a-b) <= 1.5
  if (!near(head.x,center.x) || !near(head.y,center.y+radius) || !near(waist.x,center.x) || waist.y-head.y < 8 || armLeft.x >= center.x-4 || armRight.x <= center.x+4 || !near(armLeft.y,armRight.y) || armLeft.y < head.y || armLeft.y > waist.y || !near(leftStart.x,waist.x) || !near(rightStart.x,waist.x) || !near(leftStart.y,waist.y) || !near(rightStart.y,waist.y) || leftEnd.x >= center.x-4 || rightEnd.x <= center.x+4 || leftEnd.y <= waist.y+4 || rightEnd.y <= waist.y+4) throw new Error('Disconnected PlantUML actor geometry')
}

function connectorEndpoints(path: Element, canvas: Box): [Point, Point] {
  visibleStroke(path)
  if (path.hasAttribute('stroke-dasharray')) throw new Error('Unsupported PlantUML association geometry')
  const d = path.getAttribute('d') ?? '', tokens = d.match(new RegExp(`${SVG_NUMBER}|[A-Za-z]`, 'g')) ?? []
  if (d.replace(new RegExp(`${SVG_NUMBER}|[MLC]|[\\s,]`, 'g'), '') || tokens.shift() !== 'M') throw new Error('Unsupported PlantUML association geometry')
  const number = () => { const value = tokens.shift(); if (!value || !new RegExp(`^${SVG_NUMBER}$`).test(value) || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 100000) throw new Error('Invalid PlantUML association geometry'); return Number(value) }
  const point = () => {
    const result = {x:number(), y:number()}
    if (!insideCanvas(result, canvas)) throw new Error('Out-of-bounds PlantUML association geometry')
    return result
  }
  const start = point(); let end = start, segments = 0
  while (tokens.length) {
    const command = tokens.shift()
    if (command === 'L') end = point()
    else if (command === 'C') { point(); point(); end = point() }
    else throw new Error('Unsupported PlantUML association geometry')
    segments++
  }
  if (!segments) throw new Error('Missing PlantUML association geometry')
  return [start, end]
}
function insideCanvas(point: Point, box: Box): boolean {
  return point.x >= box.x - 1 && point.x <= box.x + box.width + 1 && point.y >= box.y - 1 && point.y <= box.y + box.height + 1
}
function nearBoxBoundary(point: Point, box: Box, tolerance = 12): boolean {
  const dx = Math.max(box.x - point.x, 0, point.x - box.x - box.width)
  const dy = Math.max(box.y - point.y, 0, point.y - box.y - box.height)
  if (dx || dy) return Math.hypot(dx, dy) <= tolerance
  return Math.min(point.x - box.x, box.x + box.width - point.x, point.y - box.y, box.y + box.height - point.y) <= tolerance
}

// The pinned default UML2 glyph is a 15×10 rectangle with two tabs
// near the top right of the component's main rectangle.
function checkComponentGlyph(node: Element, box: Box): void {
  const children = Array.from(node.children)
  if (children.map(child => child.localName).join(' ') !== 'rect rect rect rect text' || children.some(child => child.children.length) || box.width < 23 || box.height < 16) throw new Error('Missing PlantUML component glyph')
  const glyph = [
    {x:box.x + box.width - 20, y:box.y + 5, width:15, height:10},
    {x:box.x + box.width - 22, y:box.y + 7, width:4, height:2},
    {x:box.x + box.width - 22, y:box.y + 11, width:4, height:2},
  ]
  for (const [index, rect] of children.slice(0, 4).entries()) {
    visibleElement(rect)
    if ((rect.getAttribute('fill') ?? '').toLowerCase() !== '#f1f1f1' || (rect.getAttribute('stroke') ?? '').toLowerCase() !== '#181818' || svgNumber(rect, 'stroke-width') !== 0.5 || rect.hasAttribute('stroke-dasharray')) throw new Error('Invisible PlantUML component glyph')
    if (index === 0) {
      if (svgNumber(rect, 'rx') !== 2.5 || svgNumber(rect, 'ry') !== 2.5) throw new Error('Invalid PlantUML component outline')
      continue
    }
    const expected = glyph[index - 1]
    const actual = svgBox(rect)
    if (Math.abs(actual.x - expected.x) > 0.1 || Math.abs(actual.y - expected.y) > 0.1 || actual.width !== expected.width || actual.height !== expected.height) throw new Error('Disconnected PlantUML component glyph')
  }
}

function checkComponentDependency(edge: Element, canvas: Box, from: Box, to: Box, label: Point): void {
  const children = Array.from(edge.children)
  if (edge.getAttribute('data-link-type') !== 'dependency' || children.map(child => child.localName).join(' ') !== 'polygon path text' || children.some(child => child.children.length)) throw new Error('Missing PlantUML component dependency geometry')
  const [arrow, path] = children
  visibleStroke(arrow)
  if (path.getAttribute('fill') !== 'none' || (arrow.getAttribute('fill') ?? '').toLowerCase() !== '#181818' || arrow.hasAttribute('stroke-dasharray')) throw new Error('Invalid PlantUML component dependency style')
  const [start, end] = connectorEndpoints(path, canvas)

  const coordinates = (arrow.getAttribute('points') ?? '').trim().split(/[\s,]+/)
  const number = new RegExp(`^${SVG_NUMBER}$`)
  if (coordinates.length !== 10 || coordinates.some(value => !number.test(value))) throw new Error('Invalid PlantUML component arrowhead geometry')
  const points = []
  for (let index = 0; index < coordinates.length; index += 2) {
    const point = {x:Number(coordinates[index]), y:Number(coordinates[index + 1])}
    if (!insideCanvas(point, canvas)) throw new Error('Out-of-bounds PlantUML component arrowhead geometry')
    points.push(point)
  }
  const [tip, firstWing, notch, secondWing, close] = points
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  if (distance(tip, close) > 0.1 || Math.abs(distance(tip, notch) - 5) > 0.1) throw new Error('Degenerate PlantUML component arrowhead geometry')
  // Check both wings against the pinned arrow shape in its own coordinate
  // system. The path joins the notch and the tip must point into the target.
  const direction = {x:(tip.x - notch.x) / 5, y:(tip.y - notch.y) / 5}
  const pointAlongArrow = (ahead: number, across: number): Point => ({
    x:tip.x + ahead * direction.x - across * direction.y,
    y:tip.y + ahead * direction.y + across * direction.x,
  })
  if (Math.min(
    Math.max(distance(firstWing, pointAlongArrow(-9, 4)), distance(secondWing, pointAlongArrow(-9, -4))),
    Math.max(distance(firstWing, pointAlongArrow(-9, -4)), distance(secondWing, pointAlongArrow(-9, 4))),
  ) > 0.15) throw new Error('Degenerate PlantUML component arrowhead geometry')
  if (!nearBoxBoundary(start, from, 2) || !nearBoxBoundary(tip, to, 2) || distance(end, notch) > 0.15 || insideCanvas(notch, to) || !insideCanvas(pointAlongArrow(3, 0), to)) throw new Error('Disconnected or reversed PlantUML component dependency geometry')
  if (label.x < Math.min(start.x, tip.x) - 50 || label.x > Math.max(start.x, tip.x) + 50 || label.y < Math.min(start.y, tip.y) - 30 || label.y > Math.max(start.y, tip.y) + 30) throw new Error('Misplaced PlantUML component dependency text')
}

// A successful engine callback may contain its syntax-error diagram. Verify
// expected entity identities, endpoints, fields and labels before sanitization.
// This is a semantic check, not an SVG security sanitizer; callers must apply a
// separate non-lossy SVG allowlist before displaying or exporting the result.
export function checkPlantUmlSvg(svg: string, input: PlantUmlInput): void {
  if (svg.length > PLANTUML_LIMITS.outputBytes || bytes(svg) > PLANTUML_LIMITS.outputBytes || /<!DOCTYPE|<!ENTITY/i.test(svg)) throw new Error('PlantUML SVG limit or declaration rejected')
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml'), root = doc.documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || doc.querySelector('parsererror') || doc.querySelectorAll('*').length > 50000) throw new Error('Invalid PlantUML SVG')
  if (input.kind === 'component') {
    const [defs, drawing] = Array.from(root.children)
    if (root.children.length !== 2 || defs.localName !== 'defs' || defs.childNodes.length || drawing.localName !== 'g' || Array.from(drawing.children).some(child => child.localName !== 'g' || !['entity', 'link'].includes(child.getAttribute('class') ?? ''))) throw new Error('Unexpected PlantUML component drawing contents')
  }
  const viewBox = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/)
  if (viewBox.length !== 4 || viewBox.some(value => !new RegExp(`^${SVG_NUMBER}$`).test(value) || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > 100000) || Number(viewBox[2]) <= 0 || Number(viewBox[3]) <= 0) throw new Error('Invalid PlantUML viewBox geometry')
  const canvas = {x:Number(viewBox[0]), y:Number(viewBox[1]), width:Number(viewBox[2]), height:Number(viewBox[3])}
  const nodes = Array.from(doc.querySelectorAll('g')).filter(g => input.kind === 'sequence' ? g.getAttribute('class') === 'participant participant-head' : g.getAttribute('class') === 'entity')
  if (nodes.length !== input.expectedEntities.length) throw new Error('PlantUML entity output mismatch')
  const ids = new Map<string, string>(), nodeByName = new Map<string, Element>()
  for (const expected of input.expectedEntities) {
    const node = nodes.find(n => n.getAttribute('data-qualified-name') === expected.name)
    if (!node) throw new Error('PlantUML entity output mismatch')
    visibleElement(node)
    const nameText = Array.from(node.querySelectorAll('text')).find(t => t.textContent === expected.name)
    if (!nameText) throw new Error('PlantUML entity output mismatch')
    const namePoint = visibleText(nameText, canvas)
    if (input.kind === 'sequence' && (expected.role === 'actor' ? !node.querySelector('circle') || !node.querySelector('path') : !node.querySelector('rect') || !!node.querySelector('circle'))) throw new Error('PlantUML participant role mismatch')
    const shape = node.querySelector(expected.role === 'actor' ? 'circle' : 'rect')
    if (!shape) throw new Error('PlantUML entity geometry missing')
    visibleElement(shape)
    if ((shape.getAttribute('stroke') ?? '').toLowerCase() !== '#181818' || svgNumber(shape, 'stroke-width') < 0.5) throw new Error('Invisible PlantUML entity geometry')
    if (expected.role === 'actor') {
      const center = {x:svgNumber(shape, 'cx'), y:svgNumber(shape, 'cy')}, radius = svgNumber(shape, 'r')
      if (!insideCanvas(center, canvas) || radius < 2) throw new Error('Invalid PlantUML actor geometry')
      verifyActorBody(node.querySelector('path')!, center, radius, canvas)
    } else {
      const box = svgBox(shape)
      if (!insideCanvas({x:box.x,y:box.y}, canvas) || !insideCanvas({x:box.x+box.width,y:box.y+box.height}, canvas) || !insideCanvas(namePoint, box)) throw new Error('Invalid PlantUML entity geometry')
      if (expected.role === 'component') checkComponentGlyph(node, box)
    }
    const uid = node.getAttribute(input.kind === 'sequence' ? 'data-entity-uid' : 'id')
    if (!uid || [...ids.values()].includes(uid)) throw new Error('PlantUML entity identity mismatch')
    ids.set(expected.name, uid); nodeByName.set(expected.name, node)
    const fields = Array.from(node.querySelectorAll('[data-visibility-modifier]'))
    if (fields.length !== expected.members.length) throw new Error('PlantUML member output mismatch')
    for (let fieldIndex = 0; fieldIndex < expected.members.length; fieldIndex++) {
      const field = expected.members[fieldIndex], glyph = fields[fieldIndex]
      const visibility = field.visibility === '+' ? 'PUBLIC_FIELD' : 'PRIVATE_FIELD'
      const label = glyph.nextElementSibling
      if (glyph.getAttribute('data-visibility-modifier') !== visibility || label?.localName !== 'text' || label.textContent !== `${field.name}: ${field.type}`) throw new Error('PlantUML member output mismatch')
      visibleElement(glyph)
      const fieldPoint = visibleText(label, canvas)
      const box = svgBox(shape)
      if (!insideCanvas(fieldPoint, box)) throw new Error('PlantUML member geometry mismatch')
      const mark = glyph.querySelector(field.visibility === '+' ? 'circle' : 'rect')
      if (!mark || glyph.children.length !== 1) throw new Error('PlantUML member geometry mismatch')
      visibleElement(mark)
      const color = field.visibility === '+' ? '#038048' : '#c82930'
      if ((mark.getAttribute('stroke') ?? '').toLowerCase() !== color || svgNumber(mark, 'stroke-width') < 0.5) throw new Error('Invisible PlantUML member geometry')
      if (field.visibility === '+') {
        const radius = svgNumber(mark, 'r'), x = svgNumber(mark,'cx'), y = svgNumber(mark,'cy')
        if (radius < 1.5 || !insideCanvas({x:x-radius,y:y-radius}, box) || !insideCanvas({x:x+radius,y:y+radius}, box)) throw new Error('PlantUML member geometry mismatch')
      } else {
        const markBox = svgBox(mark)
        if (markBox.width < 3 || markBox.height < 3 || !insideCanvas({x:markBox.x,y:markBox.y},box) || !insideCanvas({x:markBox.x+markBox.width,y:markBox.y+markBox.height},box)) throw new Error('PlantUML member geometry mismatch')
      }
    }
  }
  const edges = Array.from(doc.querySelectorAll('g')).filter(g => g.getAttribute('class') === (input.kind === 'sequence' ? 'message' : 'link') && (input.kind !== 'sequence' || g.querySelector('text')))
  if (edges.length !== input.expectedRelations.length) throw new Error('PlantUML relationship output mismatch')
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i], expected = input.expectedRelations[i]
    if (edge.getAttribute('data-entity-1') !== ids.get(expected.from) || edge.getAttribute('data-entity-2') !== ids.get(expected.to)) throw new Error('PlantUML relationship endpoints mismatch')
    const texts = Array.from(edge.querySelectorAll('text'))
    const label = texts[0]
    if (!label || label.textContent !== expected.label || texts.length !== 1 + expected.cardinalities.filter(Boolean).length) throw new Error('PlantUML relationship label mismatch')
    const labelPoint = visibleText(label, canvas)
    if (input.kind === 'class') {
      const paths = edge.querySelectorAll('path')
      if (paths.length !== 1 || expected.from === expected.to) throw new Error('Missing or unsupported PlantUML association geometry')
      const [start, end] = connectorEndpoints(paths[0], canvas)
      const fromBox = svgBox(nodeByName.get(expected.from)?.querySelector('rect') ?? null)
      const toBox = svgBox(nodeByName.get(expected.to)?.querySelector('rect') ?? null)
      if (!nearBoxBoundary(start, fromBox) || !nearBoxBoundary(end, toBox)) throw new Error('Disconnected PlantUML association geometry')
      if (labelPoint.x < Math.min(start.x, end.x) - 50 || labelPoint.x > Math.max(start.x, end.x) + 50 || labelPoint.y < Math.min(start.y, end.y) - 30 || labelPoint.y > Math.max(start.y, end.y) + 30) throw new Error('Misplaced PlantUML association text')
    }
    if (input.kind === 'component') {
      const fromBox = svgBox(nodeByName.get(expected.from)?.querySelector('rect') ?? null)
      const toBox = svgBox(nodeByName.get(expected.to)?.querySelector('rect') ?? null)
      checkComponentDependency(edge, canvas, fromBox, toBox, labelPoint)
    }
    if (input.kind === 'class' && expected.cardinalities.some(Boolean)) {
      if (expected.from === expected.to) throw new Error('PlantUML self-association multiplicity is unsupported')
      const center = (name: string) => {
        const rect = nodeByName.get(name)?.querySelector('rect')
        if (!rect) throw new Error('PlantUML class geometry missing')
        const {x, y, width, height} = svgBox(rect)
        return {x:x + width / 2, y:y + height / 2}
      }
      const ends = [center(expected.from), center(expected.to)]
      const cardinalities = texts.slice(1)
      if (cardinalities.length !== expected.cardinalities.filter(Boolean).length) throw new Error('PlantUML multiplicity mismatch')
      for (let side = 0; side < 2; side++) {
        const value = expected.cardinalities[side]
        if (!value) continue
        const at = cardinalities.findIndex(t => {
          if (t.textContent !== value) return false
          const {x,y} = visibleText(t, canvas)
          const distance = (i: number) => (x - ends[i].x) ** 2 + (y - ends[i].y) ** 2
          return distance(side) < distance(1 - side)
        })
        if (at < 0) throw new Error('PlantUML multiplicity endpoint mismatch')
        cardinalities.splice(at, 1)
      }
    }
    if (input.kind === 'sequence') {
      const line = edge.querySelector('line'), arrow = edge.querySelector('polygon')
      if (!line || !arrow || (line.getAttribute('stroke-dasharray') ?? '') !== (expected.operator === '-->' ? '2,2' : '')) throw new Error('PlantUML arrow style mismatch')
      visibleStroke(line); visibleStroke(arrow)
      if ((arrow.getAttribute('fill') ?? '').toLowerCase() !== '#181818' || arrow.hasAttribute('fill-opacity') && svgNumber(arrow, 'fill-opacity') !== 1) throw new Error('Invisible PlantUML arrow geometry')
      const lifelineBox = (name: string) => {
        const uid = ids.get(name)
        const lifeline = Array.from(doc.querySelectorAll('g')).find(g => g.getAttribute('class') === 'participant-lifeline' && g.getAttribute('data-entity-uid') === uid)
        if (!lifeline) throw new Error('PlantUML lifeline missing')
        visibleElement(lifeline)
        const box = svgBox(lifeline.querySelector('rect')), stroke = lifeline.querySelector('line')
        if (!stroke) throw new Error('PlantUML lifeline geometry missing')
        visibleElement(stroke)
        const x = box.x + box.width / 2
        if ((stroke.getAttribute('stroke') ?? '').toLowerCase() !== '#181818' || svgNumber(stroke, 'stroke-width') < 0.5 || stroke.getAttribute('stroke-dasharray') !== '5,5' || Math.abs(svgNumber(stroke,'x1')-x) > 1 || Math.abs(svgNumber(stroke,'x2')-x) > 1 || Math.abs(svgNumber(stroke,'y1')-box.y) > 1 || Math.abs(svgNumber(stroke,'y2')-box.y-box.height) > 1) throw new Error('Invalid PlantUML lifeline geometry')
        return box
      }
      const from = lifelineBox(expected.from), to = lifelineBox(expected.to)
      const fromX = from.x + from.width / 2, toX = to.x + to.width / 2
      const x1 = svgNumber(line, 'x1'), x2 = svgNumber(line, 'x2'), y1 = svgNumber(line, 'y1'), y2 = svgNumber(line, 'y2')
      const lineEnds = [x1, x2].sort((a,b) => a-b), lifelines = [fromX, toX].sort((a,b) => a-b)
      if (!insideCanvas({x:x1,y:y1}, canvas) || !insideCanvas({x:x2,y:y2}, canvas) || expected.from === expected.to || Math.abs(y1-y2) > 1 || Math.abs(lineEnds[0]-lifelines[0]) > 12 || Math.abs(lineEnds[1]-lifelines[1]) > 12 || [from,to].some(box => y1 < box.y - 1 || y1 > box.y + box.height + 1)) throw new Error('Disconnected PlantUML message geometry')
      if (labelPoint.x < lifelines[0] - 12 || labelPoint.x > lifelines[1] + 12 || labelPoint.y < y1 - 30 || labelPoint.y > y1 + 5) throw new Error('Misplaced PlantUML message text')
      const coordinates = (arrow.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number)
      if (coordinates.length < 6 || coordinates.length % 2 || coordinates.some(n => !Number.isFinite(n) || Math.abs(n) > 100000) || coordinates.some((n, i) => i % 2 === 0 && !insideCanvas({x:n, y:coordinates[i+1]}, canvas)) || Math.abs(coordinates[2] - toX) > 12 || Math.abs(coordinates[3] - y1) > 1 || Math.abs(coordinates[2] - toX) >= Math.abs(coordinates[2] - fromX)) throw new Error('PlantUML arrow geometry direction mismatch')
      let twiceArea = 0
      for (let j = 0; j < coordinates.length; j += 2) {
        const next = (j + 2) % coordinates.length
        twiceArea += coordinates[j] * coordinates[next + 1] - coordinates[next] * coordinates[j + 1]
      }
      const xs = coordinates.filter((_,i) => i % 2 === 0), ys = coordinates.filter((_,i) => i % 2 === 1)
      if (Math.abs(twiceArea) < 8 || Math.max(...xs) - Math.min(...xs) < 4 || Math.max(...ys) - Math.min(...ys) < 4) throw new Error('Degenerate PlantUML arrow geometry')
      const direction = Math.sign(toX-fromX), tipX = coordinates[2]
      if (coordinates.length !== 8 || [coordinates[0],coordinates[4],coordinates[6]].some(x => direction*(tipX-x) < 1 || direction*(tipX-x) > 20) || coordinates[1] >= y1-1 || coordinates[5] <= y1+1 || Math.abs(coordinates[7]-y1) > 1) throw new Error('Reversed PlantUML arrow geometry')
    }
  }
}
