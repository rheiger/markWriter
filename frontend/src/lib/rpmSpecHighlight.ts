import type { CodeRange } from './codeHighlight'

// Only examine the preamble and description. Never delegate script bodies to
// another grammar or attempt to evaluate macros, including nested expressions.
export function rpmSpecRanges(code: string, limit: number): CodeRange[] | null {
  const ranges: CodeRange[] = []
  let section: 'preamble' | 'description' | 'other' = 'preamble'
  for (const { 0: line, index } of code.matchAll(/[^\r\n]+/g)) {
    const mark = (start: number, token: string, scope: string) => {
      const from = index + start
      ranges.push({ from, to: from + token.length, className: 'hljs-' + scope })
    }
    if (/^%(?:global|define)\b/.test(line)) continue
    const heading = /^(%description|%build)[ \t]*$/.exec(line)
    if (heading) {
      section = heading[1] === '%description' ? 'description' : 'other'
      mark(0, heading[1], 'keyword')
    } else if (/^%[a-zA-Z]/.test(line)) {
      section = 'other'
    } else if (section !== 'other') {
      const start = line.search(/\S/)
      if (line[start] === '#') {
        mark(start, line.slice(start), 'comment')
      } else {
        const field = section === 'preamble' && /^(Name|Version|Release):/i.exec(line)
        if (field) mark(0, field[1], 'attr')
        // Avoid URL fragments and shell expressions. Stop at the first
        // unsupported opener so a nested reference cannot gain false color.
        if (!/:\/\/|[$`]|%\(|^\s*(?:(?:echo|printf)\b|URL:)/i.test(line)) {
          for (const match of line.matchAll(/%%|%\{[A-Za-z_]\w*\}|%\{/g)) {
            if (match[0] === '%{') break
            if (match[0] !== '%%' && line[match.index - 1] !== '\\') mark(match.index, match[0], 'variable')
          }
        }
      }
    }
    if (ranges.length > limit) return null
  }
  return ranges
}
