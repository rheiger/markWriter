import type { CodeRange } from './codeHighlight'

// Only examine the preamble and description. Never delegate script bodies to
// another grammar or attempt to evaluate macros, including nested expressions.
export function rpmSpecRanges(code: string, limit: number): CodeRange[] | null {
  const ranges: CodeRange[] = []
  let section: 'preamble' | 'description' | 'other' = 'preamble'
  const closers: string[] = []
  for (const { 0: raw, index } of code.matchAll(/[^\r\n]+/g)) {
    const line = raw.trimStart()
    const offset = index + raw.length - line.length
    const mark = (start: number, token: string, scope: string) => {
      const from = offset + start
      ranges.push({ from, to: from + token.length, className: 'hljs-' + scope })
    }
    let references = false
    if (!closers.length && line.startsWith('#')) {
      if (section !== 'other') mark(0, line, 'comment')
      if (ranges.length > limit) return null
      continue
    }
    if (!closers.length && !/^%(?:global|define)\b/.test(line)) {
      const heading = /^(%description|%build)[ \t]*$/.exec(line)
      if (heading) {
        section = heading[1] === '%description' ? 'description' : 'other'
        mark(0, heading[1], 'keyword')
      } else if (/^%[a-zA-Z]/.test(line)) {
        section = 'other'
      } else if (section !== 'other') {
        const field = section === 'preamble' && /^(Name|Version|Release):/i.exec(line)
        if (field) mark(0, field[1], 'attr')
        references = !/:\/\/|[$`]|%\(|^(?:(?:echo|printf)\b|URL:)/i.test(line)
      }
    }

    // Balance unsupported expressions across lines, even in skipped directives.
    // A single pass over the bounded fence avoids rescanning nested openers.
    for (const match of line.matchAll(/%%|%\{[A-Za-z_]\w*\}|%?[{[(]|[}\])]|\\./g)) {
      const token = match[0]
      if (token === '%%' || token.startsWith('\\')) continue
      if (token.startsWith('%{') && token.endsWith('}')) {
        if (references && !closers.length) mark(match.index, token, 'variable')
      } else if (closers.length || token.startsWith('%')) {
        const bracket = token[token.length - 1]
        const open = '{[('.indexOf(bracket)
        if (open >= 0) closers.push('}])'[open])
        else if (bracket === closers[closers.length - 1]) closers.pop()
      }
    }
    if (ranges.length > limit) return null
  }
  return ranges
}
