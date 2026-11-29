import { baseline, type Document } from '../store/useAppStore'

export function captureComparison(doc: Document) {
  return {
    id: doc.id, title: doc.title, revision: doc.revision ?? 0, current: doc.content,
    original: doc.unknownSavedBaseline ? undefined : baseline(doc), diskIssue: doc.diskIssue, recoveryConflict: !!doc.conflictPath,
  }
}
export type ComparisonSnapshot = ReturnType<typeof captureComparison>

export interface SourceLine { number: number, text: string, ending: 'LF' | 'CRLF' | 'CR' | 'No newline' }
export interface ComparisonRow { saved?: SourceLine, current?: SourceLine, changed: boolean }
export type ComparisonResult = { rows: ComparisonRow[], changed: boolean } | { message: string }

const maxUnits = 256 * 1024
const maxLines = 1200

function lines(source: string): SourceLine[] {
  const result: SourceLine[] = []
  let start = 0
  for (const match of source.matchAll(/\r\n|\r|\n/g)) {
    const end = match.index
    result.push({ number: result.length + 1, text: source.slice(start, end),
      ending: match[0] === '\r\n' ? 'CRLF' : match[0] === '\r' ? 'CR' : 'LF' })
    if (result.length > maxLines) return result
    start = end + match[0].length
  }
  if (start < source.length) result.push({ number: result.length + 1, text: source.slice(start), ending: 'No newline' })
  return result
}

// Intern exact lines before the bounded LCS so repeated long strings are compared only once per line.
function identifiers(source: SourceLine[], ids: Map<string, number>) {
  return source.map(line => {
    const key = line.ending + ':' + line.text
    let id = ids.get(key)
    if (id === undefined) { id = ids.size; ids.set(key, id) }
    return id
  })
}

export function compareMarkdown(original: string | undefined, current: string): ComparisonResult {
  if (original === undefined) return { message: 'The saved Markdown is unavailable for this draft.' }
  if (Math.max(original.length, current.length) > maxUnits) return { message: 'Comparison is limited to 262,144 UTF-16 code units per version.' }
  const saved = lines(original), edited = lines(current)
  if (Math.max(saved.length, edited.length) > maxLines) return { message: 'Comparison is limited to 1,200 lines per version.' }

  const ids = new Map<string, number>()
  const left = identifiers(saved, ids), right = identifiers(edited, ids)
  const columns = right.length + 1
  const common = new Uint16Array((left.length + 1) * columns)
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      const at = i * columns + j
      common[at] = left[i] === right[j] ? common[at + columns + 1] + 1 : Math.max(common[at + columns], common[at + 1])
    }
  }
  const rows: ComparisonRow[] = []
  let i = 0, j = 0
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      rows.push({ saved: saved[i++], current: edited[j++], changed: false })
      continue
    }
    const savedStart = i, editedStart = j
    while ((i < left.length || j < right.length) && (i >= left.length || j >= right.length || left[i] !== right[j])) {
      const at = i * columns + j
      if (i < left.length && (j === right.length || common[at + columns] >= common[at + 1])) i++
      else j++
    }
    for (let n = 0; n < Math.max(i - savedStart, j - editedStart); n++) {
      rows.push({ saved: savedStart + n < i ? saved[savedStart + n] : undefined,
        current: editedStart + n < j ? edited[editedStart + n] : undefined, changed: true })
    }
  }
  return { rows, changed: rows.some(row => row.changed) }
}

export function comparisonContext(rows: ComparisonRow[]): (ComparisonRow | number)[] {
  const result: (ComparisonRow | number)[] = []
  let skipped = 0
  for (let i = 0; i < rows.length; i++) {
    if (rows.slice(Math.max(0, i - 2), i + 3).some(row => row.changed)) {
      if (skipped) result.push(skipped)
      result.push(rows[i])
      skipped = 0
    } else skipped++
  }
  if (skipped) result.push(skipped)
  return result
}
