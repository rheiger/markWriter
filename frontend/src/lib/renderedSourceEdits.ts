import { getHTMLFromFragment } from '@tiptap/core'
import { Fragment, type Node } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { AddMarkStep, ReplaceStep } from '@tiptap/pm/transform'
import { escapeWysiwygText, fromWysiwygHtml, toWysiwygHtml, wysiwygInlinePositions, wysiwygSemanticHtml, wysiwygSourceBlocks } from './markdown'

import { parseInlineCodeDocument } from './inlineCodeParser'

type SourceSplice = { from: number; to: number; text: string }

function applySplices(source: string, splices: SourceSplice[]) {
  let cursor = 0
  const chunks: string[] = []
  for (const { from, to, text } of splices) {
    chunks.push(source.slice(cursor, from), text)
    cursor = to
  }
  chunks.push(source.slice(cursor))
  return chunks.join('')
}

function serialize(nodes: Node[], schema: Node['type']['schema']) {
  return fromWysiwygHtml(getHTMLFromFragment(Fragment.fromArray(nodes), schema))
}

function documentNodes(doc: Node) {
  const nodes: Node[] = []
  doc.forEach(node => nodes.push(node))
  return nodes
}

// Use object identity only for unique immutable ProseMirror nodes. Matching
// identical text would choose the wrong source block when text is repeated.
function unchangedNodes(before: Node[], after: Node[]) {
  const count = new Map<Node, number>()
  const position = new Map<Node, number>()
  for (const node of before) count.set(node, (count.get(node) ?? 0) + 1)
  after.forEach((node, index) => position.set(node, position.has(node) ? -1 : index))
  const anchors: { old: number; next: number }[] = []
  let previous = -1
  before.forEach((node, old) => {
    const next = position.get(node)
    if (count.get(node) !== 1 || next === undefined || next <= previous) return
    anchors.push({ old, next })
    previous = next
  })
  anchors.push({ old: before.length, next: after.length })
  return anchors
}

function sourceEnding(source: string) {
  return /\r\n|[\r\n]/.exec(source)?.[0] ?? '\n'
}

function convertNewlines(text: string, ending: string) {
  return text.replace(/\r\n|[\r\n]/g, ending)
}

// Patch a single unambiguous textual difference before resorting to a block
// rewrite. Context is matched on either side without skipping raw markup.
function patchWithinBlock(raw: string, before: string, after: string): string | undefined {
  let prefix = 0, suffix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++
  while (suffix < before.length - prefix && suffix < after.length - prefix &&
         before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++
  const removed = before.slice(prefix, before.length - suffix)
  const added = after.slice(prefix, after.length - suffix)
  const left = before.slice(Math.max(0, prefix - 16), prefix)
  const right = before.slice(before.length - suffix, before.length - suffix + 16)

  // Try the closest source context first. A soft wrap or a different markup
  // delimiter can shorten it, but a tied match is never resolved by position.
  for (const [leftSize, rightSize] of [
    [left.length, right.length], [left.length, 0], [0, right.length],
    [Math.min(left.length, 6), Math.min(right.length, 6)],
    [Math.min(left.length, 6), 0], [0, Math.min(right.length, 6)],
  ]) {
    const needle = left.slice(left.length - leftSize) + removed + right.slice(0, rightSize)
    if (!needle || (!leftSize && !rightSize)) continue
    const position = raw.indexOf(needle)
    if (position < 0 || raw.indexOf(needle, position + 1) >= 0) continue
    const from = position + leftSize
    return raw.slice(0, from) + added + raw.slice(from + removed.length)
  }
}

// Map the actual transaction offsets, including edits in repeated text whose
// longest common prefix would put the change on the wrong source line.
function patchText(source: string, transaction: Transaction, after: Node, blocks: ReturnType<typeof wysiwygSourceBlocks>, represented: Node[]) {
  const step = transaction.steps[0]
  if (transaction.steps.length !== 1 || transaction.doc !== after ||
      (!(step instanceof ReplaceStep) && !(step instanceof AddMarkStep))) return undefined
  const $from = transaction.before.resolve(step.from), $to = transaction.before.resolve(step.to)
  if (!$from.depth || !$from.sameParent($to) || !$from.parent.isTextblock) return undefined
  const top = $from.node(1)
  const index = represented.indexOf(top)
  const range = blocks[index]
  if (!range || represented.lastIndexOf(top) !== index) return undefined

  const leaves: Node[] = []
  if (top.isTextblock) leaves.push(top)
  else top.descendants(node => { if (node.isTextblock) leaves.push(node) })
  const text = $from.parent.textBetween(0, $from.parent.content.size, '', '\n')
  const projection = wysiwygInlinePositions(source.slice(range.from, range.to), leaves.indexOf($from.parent), leaves.length, text)
  if (!projection) return undefined
  const { positions, collapsedSpaces } = projection
  const left = $from.parentOffset, right = $to.parentOffset
  let inserted = ''
  if (step instanceof ReplaceStep) {
    if (step.slice.openStart || step.slice.openEnd) return undefined
    let onlyText = true
    step.slice.content.forEach(node => {
      onlyText &&= node.isText
      inserted += node.text ?? ''
    })
    if (!onlyText) return undefined

    // Editing a strict subset of identical spaces has a unique byte result
    // even if a rendered boundary in the run cannot be restored precisely.
    if (/^ *$/.test(inserted)) {
      const run = collapsedSpaces.find(run => left >= run.first && right <= run.last &&
        (left > run.first || right < run.last))
      if (run) {
        const from = range.from + run.from + left - run.first
        return { from, to: from + right - left, text: inserted }
      }
    }
  }
  const first = positions[left]?.from, previous = positions[left - 1]?.to
  const rawStart = first !== undefined && first >= 0 ? first : previous
  const rawEnd = left === right ? rawStart : positions[right - 1]?.to
  if (rawStart === undefined || rawEnd === undefined || rawStart < 0 || rawEnd < rawStart) return undefined
  // Source prefixes, markers, escaped entities and hard breaks may contain
  // independent syntax. Only replace contiguous mapped characters here.
  for (let i = left; i < right; i++) {
    if (positions[i].from < 0 || (i > left && positions[i - 1].to !== positions[i].from)) return undefined
  }
  const from = range.from + rawStart, to = range.from + rawEnd
  if (step instanceof AddMarkStep) {
    const schema = after.type.schema
    const markdown = (doc: Node) => fromWysiwygHtml(getHTMLFromFragment(doc.slice(step.from, step.to).content, schema))
    const prior = markdown(transaction.before), next = markdown(after)
    const at = next.indexOf(prior)
    if (!prior || at < 0 || next.indexOf(prior, at + 1) >= 0 || prior === next) return undefined
    return { from, to, text: next.slice(0, at) + source.slice(from, to) + next.slice(at + prior.length) }
  }
  return { from, to, text: inserted, escapedText: escapeWysiwygText(inserted) }
}

// A serializer can normalize unrelated layout, for example a loose list
// that is loose only because of an embedded reference definition. Allow an
// editor-model match as well, allowing differences from source provenance
// and the serializer's closing-fence separator.
function sameEditorModel(candidate: Node, actual: Node): boolean {
  if (candidate === actual || candidate.eq(actual)) return true
  if (candidate.type !== actual.type || candidate.text !== actual.text || candidate.childCount !== actual.childCount) return false
  if (!candidate.sameMarkup(actual)) {
    const provenance = candidate.type.name === 'codeBlock' ? 'indented' : 'sourceFence'
    if (candidate.attrs[provenance] === undefined ||
        !candidate.type.create({ ...candidate.attrs, [provenance]: actual.attrs[provenance] }, candidate.content, candidate.marks).sameMarkup(actual)) {
      return false
    }
  }
  if (candidate.type.name === 'codeBlock') {
    const code = actual.textContent
    // A freshly typed code block can lack the LF that serialization adds
    // before its closing fence. Preserve exact text if it already ends in LF.
    if (code.trim() && !code.endsWith('\n') && candidate.textContent === code + '\n') return true
  }
  for (let i = 0; i < candidate.childCount; i++) {
    if (!sameEditorModel(candidate.child(i), actual.child(i))) return false
  }
  return true
}

function alignSourceBlocks(source: string, count: number, before: Node[], schema: Node['type']['schema']) {
  const canonical = count ? documentNodes(parseInlineCodeDocument(toWysiwygHtml(source), schema)) : []
  if (canonical.length !== count) return undefined
  const omitsSource = (node: Node) => !node.textContent.trim() && !serialize([node], schema)
  const omitted = before.map(omitsSource)
  const canonicalBlank = canonical.map(omitsSource)
  const matchesBlock = (sourceIndex: number, editorIndex: number) => {
    const expected = canonical[sourceIndex], actual = before[editorIndex]
    if (expected.type !== actual.type) return false
    // Live text may retain spacing collapsed when reopening. Only potential
    // omissions need an exact model match to prove they own a source block.
    return (!omitted[editorIndex] && !canonicalBlank[sourceIndex]) || sameEditorModel(expected, actual)
  }

  // Toolbar-created blank blocks can serialize to nothing while identical
  // Markdown-authored headings, list items and fences own source bytes.
  // Keep an alignment only when the first and last possible matches agree.
  const indices: number[] = []
  for (let index = 0; index < before.length; index++) {
    if (indices.length < count && matchesBlock(indices.length, index)) indices.push(index)
    else if (!omitted[index]) return undefined
  }
  if (indices.length !== count) return undefined

  let last = count - 1
  for (let index = before.length - 1; index >= 0 && last >= 0; index--) {
    if (matchesBlock(last, index)) {
      if (indices[last] !== index) return undefined
      last--
    } else if (!omitted[index]) return undefined
  }
  return indices.map(index => before[index])
}

/**
 * Keep source outside the blocks owned by the edit, including Markdown-only
 * gaps such as reference definitions. Try a narrower text splice before
 * reserializing a changed block. Validate against the full rendered result to
 * catch interactions at source boundaries that local syntax cannot predict.
 */
export function preserveRenderedSource(source: string, transaction: Transaction, afterDoc: Node, rendered: string, serializedUnchanged: boolean) {
  const beforeDoc = transaction.before
  const blocks = wysiwygSourceBlocks(source)
  const schema = beforeDoc.type.schema
  const before = documentNodes(beforeDoc)
  const after = documentNodes(afterDoc)
  // Empty paragraphs (including the blank editor's placeholder paragraph) may
  // have no source representation. They do not own a source range.
  let represented = before.filter(node => {
    if (node.type.name === 'paragraph' && node.content.size === 0) return false
    return true
  })
  if (blocks.length !== represented.length) {
    if (serializedUnchanged) return source
    const aligned = alignSourceBlocks(source, blocks.length, represented, schema)
    if (!aligned) return undefined
    represented = aligned
  }

  const direct = patchText(source, transaction, afterDoc, blocks, represented)
  if (!direct && serializedUnchanged) return source
  const expected = wysiwygSemanticHtml(rendered)
  const matches = (candidate: string) => wysiwygSemanticHtml(candidate) === expected ||
    sameEditorModel(parseInlineCodeDocument(toWysiwygHtml(candidate), schema), afterDoc)
  if (direct) {
    const candidate = applySplices(source, [direct])
    if (matches(candidate)) return candidate
    // Only introduce escapes if literal input changes the parsed document.
    if (direct.escapedText !== undefined && direct.escapedText !== direct.text) {
      const escaped = applySplices(source, [{ ...direct, text: direct.escapedText }])
      if (matches(escaped)) return escaped
    }
  }

  // Model-only changes such as adding an empty paragraph need no source edit.
  // An exact direct splice may still have changed bytes before this check.
  if (serializedUnchanged) return source

  const ending = sourceEnding(source)
  const splices: SourceSplice[] = []
  const exact: SourceSplice[] = []
  let old = 0, next = 0
  for (const anchor of unchangedNodes(represented, after)) {
    const removed = represented.slice(old, anchor.old)
    const inserted = after.slice(next, anchor.next)
    const removingEnd = anchor.old === represented.length && anchor.next === after.length &&
      inserted.every(node => node.type.name === 'paragraph' && node.content.size === 0)
    const sourceRange = (index: number) => {
      const range = blocks[index]
      if (!removingEnd) return range
      // The separator before a deleted terminal block no longer separates
      // rendered content. Preserve the original trailing bytes and any source
      // definitions in that gap, dropping only its terminal separator.
      const previousEnd = blocks[index - 1]?.to ?? 0
      let separator = range.from
      for (let offset = range.from - 1; offset >= previousEnd; offset--) {
        const byte = source[offset]
        if (byte === '\n' || byte === '\r') separator = offset
        else if (byte !== ' ' && byte !== '\t') break
      }
      return { ...range, from: separator }
    }
    if (removed.length === inserted.length) {
      for (const [index, node] of removed.entries()) {
        const range = sourceRange(old + index)
        const text = convertNewlines(serialize([inserted[index]], schema), ending)
        const prior = convertNewlines(serialize([node], schema), ending)
        splices.push({ ...range, text })
        exact.push({ ...range, text: patchWithinBlock(source.slice(range.from, range.to), prior, text) ?? text })
      }
    } else {
      const text = convertNewlines(serialize(inserted, schema), ending)
      if (removed.length) {
        // Apply the replacement to the first block and remove the remainder
        // individually to leave any non-rendering source between them alone.
        for (let index = old; index < anchor.old; index++) {
          const splice = { ...sourceRange(index), text: index === old ? text : '' }
          splices.push(splice)
          exact.push(splice)
        }
      } else if (text) {
        const previous = blocks[old - 1]
        const following = blocks[old]
        const at = following?.from ?? previous?.to ?? 0
        // Appending outside an unfinished fence requires its closing delimiter.
        // Preserve the opener and body and validate the new boundary below.
        const closeFence = previous?.unclosedFence && !following ? ending + previous.unclosedFence : ''
        const separator = ending + ending
        const addition = previous && !following ? closeFence + separator + text : source ? text + separator : text
        const splice = { from: at, to: at, text: addition }
        splices.push(splice)
        exact.push(splice)
      }
    }
    old = anchor.old + 1
    next = anchor.next + 1
  }
  const candidate = applySplices(source, exact)
  if (matches(candidate)) return candidate
  const fallback = applySplices(source, splices)
  if (fallback !== candidate && matches(fallback)) return fallback
}
