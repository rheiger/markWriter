import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { plantUmlSourceBytes } from './plantUmlSafety'

export const PLANTUML_DOCUMENT_LIMITS = { blocks: 4, inputBytes: 16_384 } as const

export class PlantUmlBudget {
  private blocks = 0
  private input = 0

  admit(source: string): string | undefined {
    if (this.blocks >= PLANTUML_DOCUMENT_LIMITS.blocks) return 'PlantUML document budget exceeded'
    const bytes = plantUmlSourceBytes(source)
    if (bytes === undefined) return 'PlantUML input limit exceeded'
    if (this.input + bytes > PLANTUML_DOCUMENT_LIMITS.inputBytes) return 'PlantUML document budget exceeded'
    this.input += bytes
    this.blocks++
  }
}

const cache = new WeakMap<ProseMirrorNode, Map<number, string | undefined>>()
export function plantUmlNodeBudgetError(doc: ProseMirrorNode, position: number | undefined): string | undefined {
  if (position === undefined) return 'PlantUML source position unavailable'
  let errors = cache.get(doc)
  if (!errors) {
    const budget = new PlantUmlBudget()
    const rejections = new Map<number, string | undefined>()
    doc.descendants((node, pos) => {
      if (node.type.name !== 'plantuml') return
      rejections.set(pos, budget.admit(typeof node.attrs.chart === 'string' ? node.attrs.chart : ''))
    })
    cache.set(doc, rejections)
    errors = rejections
  }
  return errors.has(position) ? errors.get(position) : 'PlantUML source position unavailable'
}
