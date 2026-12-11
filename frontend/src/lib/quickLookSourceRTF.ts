import { createQuickLookHighlighter } from './codeHighlight'
import tokenCss from './codeHighlight.css?inline'

const sourceByteLimit = 128 * 1024

const escape = (text: string) => text.replace(/[\\{}]|[^\x20-\x7e]/g, character => {
  const unit = character.charCodeAt(0)
  if (unit < 128 && (character === '\\' || character === '{' || character === '}')) return '\\' + character
  return '\\u' + (unit <= 32767 ? unit : unit - 65536) + '?'
})

// The source never enters markup. Only fixed styles from the bundled palette
// are inspected, with one lookup per distinct Lowlight ancestry path.
export function quickLookSourceRTF(source: string, language: string): string | null {
  if (source.length > sourceByteLimit || new TextEncoder().encode(source).length > sourceByteLimit) return null
  const highlight = createQuickLookHighlighter(true, { preserveClassHierarchy: true })(source, language)
  if (highlight.fallback || highlight.language !== language) return null

  const probe = document.createElement('span')
  const container = document.createElement('div')
  container.dataset.theme = 'light'
  container.hidden = true
  container.append(probe)
  const style = document.createElement('style')
  style.textContent = tokenCss
  document.head.append(style)
  document.body.append(container)
  const table = new Map<string, { index: number; legacy: string; srgb: string }>()
  const controls = new Map<string, string>()
  try {
    const syntax = (classPath: readonly string[]) => {
      const key = classPath.join('\0')
      const cached = controls.get(key)
      if (cached !== undefined) return cached
      // Separate elements preserve the child's own color and inherited font
      // traits. On a flat span, a parent class can win by stylesheet order.
      probe.className = classPath[0]
      probe.replaceChildren()
      let leaf = probe
      for (const className of classPath.slice(1)) {
        const child = document.createElement('span')
        child.className = className
        leaf.append(child)
        leaf = child
      }
      const computed = getComputedStyle(leaf)
      const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(computed.color)
      let color = 0
      if (rgb) {
        const colorKey = rgb[0]
        const prior = table.get(colorKey)
        color = prior?.index ?? table.size + 1
        if (!prior) {
          const [red, green, blue] = rgb.slice(1).map(Number)
          const legacy = '\\red' + red + '\\green' + green + '\\blue' + blue + ';'
          const srgb = '\\cssrgb' + [red, green, blue].map(c => '\\c' + Math.round(c * 100000 / 255)).join('') + ';'
          table.set(colorKey, { index: color, legacy, srgb })
        }
      }
      const result = '\\cf' + color + (computed.fontStyle === 'italic' ? '\\i' : '') +
        (Number(computed.fontWeight) >= 600 ? '\\b' : '') + ' '
      controls.set(key, result)
      return result
    }
    const chunks: string[] = []
    let from = 0
    for (const range of highlight.ranges) {
      if (!range.classPath) return null
      chunks.push(escape(source.slice(from, range.from)),
        '{' + syntax(range.classPath) + escape(source.slice(range.from, range.to)) + '}')
      from = range.to
    }
    chunks.push(escape(source.slice(from)))
    const entries = [...table.values()]
    // Cocoa's expanded table carries explicit sRGB. The standard table is
    // also written so readers without that extension retain syntax colors.
    return '{\\rtf1\\ansi\\uc1{\\fonttbl{\\f0\\fmodern Menlo;}}{\\colortbl;' +
      entries.map(entry => entry.legacy).join('') + '}{\\*\\expandedcolortbl;' +
      entries.map(entry => entry.srgb).join('') + '}\\f0\\fs24 ' + chunks.join('') + '}'
  } finally {
    container.remove()
    style.remove()
  }
}
