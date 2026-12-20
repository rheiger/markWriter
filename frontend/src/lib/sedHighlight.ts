import type { CodeRange } from './codeHighlight'

// One complete substitution per line. Read escaped pairs literally, never
// compile the pattern or interpret the replacement. Unsupported lines stay plain.
function closingDelimiter(line: string, start: number, delimiter: string, field: 'pattern' | 'replacement') {
  for (let i = start; i < line.length; i++) {
    if (line[i] === '\\') i++
    // A bracket expression can contain the delimiter. Leave it outside this subset.
    else if (field === 'pattern' && line[i] === '[') return -1
    else if (line[i] === delimiter) return i
  }
  return -1
}

export function sedRanges(code: string, limit: number): CodeRange[] | null {
  const ranges: CodeRange[] = []
  for (const { 0: line, index } of code.matchAll(/[^\r\n]+/g)) {
    const mark = (from: number, to: number, scope: string) => {
      if (from < to) ranges.push({ from: index + from, to: index + to, className: 'hljs-' + scope })
    }
    const start = line.search(/\S/)
    if (start < 0) continue
    if (line[start] === '#') {
      mark(start, line.length, 'comment')
    } else {
      // Optional single address or pair of line numbers, $, or /pattern/.
      const prefix = /^(?:(\d+|\$|\/(?:\\.|[^/\\[])*\/)[ \t]*(?:,[ \t]*(\d+|\$|\/(?:\\.|[^/\\[])*\/)[ \t]*)?)?s/.exec(line.slice(start))
      if (!prefix) continue
      const pos = start + prefix[0].length - 1
      const delimiter = line[pos + 1]
      if (!delimiter || !'/#|:@%'.includes(delimiter)) continue
      const middle = closingDelimiter(line, pos + 2, delimiter, 'pattern')
      if (middle < 0) continue
      const end = closingDelimiter(line, middle + 1, delimiter, 'replacement')
      if (end < 0) continue
      const flags = /^([gpIiMm0-9]*)[ \t]*$/.exec(line.slice(end + 1))
      if (!flags) continue
      if (prefix[1]) mark(start, start + prefix[1].length, 'number')
      if (prefix[2]) {
        const second = line.indexOf(prefix[2], start + prefix[1].length)
        mark(second, second + prefix[2].length, 'number')
      }
      mark(pos, pos + 1, 'keyword')
      mark(pos + 2, middle, 'regexp')
      mark(middle + 1, end, 'symbol')
      mark(end + 1, end + 1 + flags[1].length, 'meta')
    }
    if (ranges.length > limit) return null
  }
  return ranges
}
