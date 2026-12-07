import { countColumn, Facet, StateEffect, StateField, type EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import type { Editor } from '@tiptap/core'
import { CodeBlock, type CodeBlockOptions } from '@tiptap/extension-code-block'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration as PMDecoration, DecorationSet } from '@tiptap/pm/view'
import { AUTO_LIMIT, codeLanguage, createCodeHighlighter, DOCUMENT_CODE_BLOCK_LIMIT, LONG_CODE_LIMIT, SQL_FALLBACK_NOTICE, TOML_FALLBACK_NOTICE } from './codeHighlight'
import { ordinaryCodeBlocks } from './markdown'

function fallbackAttributes(language: string | null) {
  const notice = language === 'toml' ? TOML_FALLBACK_NOTICE : SQL_FALLBACK_NOTICE
  return { [language === 'toml' ? 'data-toml-fallback' : 'data-sql-fallback']: notice, title: notice, 'aria-description': notice }
}

const refreshSourceToml = StateEffect.define<undefined>()
const SOURCE_TOML_SETTLE_MS = 100
export const detectSourceCodeFences = Facet.define<boolean, boolean>({ combine: values => values[0] ?? true })

type CodeChunk = { from: number; to: number; offset: number }

function columnsAfterQuote(prefix: string) {
  const quote = prefix.lastIndexOf('>')
  if (quote < 0) return countColumn(prefix, 4)
  // An optional space after the quote marker belongs to the container.
  const after = quote + (prefix[quote + 1] === ' ' ? 2 : 1)
  return countColumn(prefix, 4) - countColumn(prefix.slice(0, after), 4)
}

function projectFence(state: EditorState, opener: number, closed: boolean, code: string, chunks: CodeChunk[]) {
  // An opener can remove up to three indentation columns from each code line.
  // Anything larger cannot fit even after removing the maximum indentation.
  if (code.length > AUTO_LIMIT * 4 + 3) return { input: code, chunks }
  const ending = closed ? '\n' : ''
  const openingLine = state.doc.lineAt(opener)
  if (openingLine.from === opener) return { input: code + ending, chunks }
  const firstText = code.search(/\S/)
  if (firstText < 0) return { input: code, chunks }
  const firstChunk = chunks.find(chunk => chunk.offset <= firstText && firstText < chunk.offset + chunk.to - chunk.from)!
  const body = state.doc.lineAt(firstChunk.from + firstText - firstChunk.offset)
  const prefix = state.sliceDoc(openingLine.from, opener)
  const bodyPrefix = state.sliceDoc(body.from, Math.max(body.from, firstChunk.from))
  // Lezer's CodeText starts after any list or quote prefix. The extra
  // indentation of the opener relative to that prefix is fence syntax.
  const indent = Math.max(0, Math.min(3, columnsAfterQuote(prefix) - columnsAfterQuote(bodyPrefix)))
  if (!indent) return { input: code + ending, chunks }

  let input = ''
  const projection: CodeChunk[] = []
  for (const chunk of chunks) {
    for (let from = chunk.from; from < chunk.to;) {
      const line = state.doc.lineAt(from)
      const to = Math.min(chunk.to, line.to + 1)
      let start = from, columns = 0
      while (columns < indent && start < Math.min(line.to, to)) {
        const char = state.sliceDoc(start, start + 1)
        if (char === ' ') columns++
        else if (char === '\t') columns += 4 - countColumn(state.sliceDoc(line.from, start), 4) % 4
        else break
        start++
      }
      // Partial tabs expand to virtual columns and have no source span.
      if (columns > indent) input += ' '.repeat(columns - indent)
      if (start < to) projection.push({ from: start, to, offset: input.length })
      input += state.sliceDoc(start, to)
      from = to
    }
  }
  return { input: input + ending, chunks: projection }
}

// Keep synchronous decorations for other languages and small TOML fences.
// Once a large TOML fence is deferred, later TOML fences must wait for the
// same pass so they are admitted against the real document budget.
function sourceDecorations(state: EditorState, deferLargeToml: boolean) {
  const highlight = createCodeHighlighter(true, 'editor', state.facet(detectSourceCodeFences))
  const decorations: ReturnType<Decoration['range']>[] = []
  let pendingToml = false
  syntaxTree(state).iterate({ enter({ node }) {
    if (node.name !== 'FencedCode' && node.name !== 'CodeBlock') return
    const label = node.getChild('CodeInfo')
    const info = label ? state.sliceDoc(label.from, label.to) : ''
    if (deferLargeToml && (pendingToml || node.to - node.from > LONG_CODE_LIMIT) && codeLanguage(info) === 'toml') {
      pendingToml = true
      highlight('', info) // Count the skipped fence in the common block budget.
      return false
    }
    let code = ''
    const chunks: CodeChunk[] = []
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === 'CodeText') {
        chunks.push({ from: child.from, to: child.to, offset: code.length })
        code += state.sliceDoc(child.from, child.to)
      }
    }
    const indented = node.name === 'CodeBlock'
    // The normalized detector input excludes opener indentation and includes
    // the newline before a closing marker, which Lezer leaves outside CodeText.
    let projectedChunks = chunks
    const result = highlight(code, info, indented ? 'indented' : 'fence', () => {
      const projected = projectFence(state, node.from, node.lastChild?.name === 'CodeMark', code, chunks)
      projectedChunks = projected.chunks
      return projected.input
    })
    if (result.fallback) decorations.push(Decoration.line({ attributes: fallbackAttributes(result.language) }).range(state.doc.lineAt(node.from).from))
    let chunkIndex = 0
    for (const token of result.ranges) {
      while (chunkIndex < projectedChunks.length && projectedChunks[chunkIndex].offset + projectedChunks[chunkIndex].to - projectedChunks[chunkIndex].from <= token.from) chunkIndex++
      for (let i = chunkIndex; i < projectedChunks.length && projectedChunks[i].offset < token.to; i++) {
        const chunk = projectedChunks[i]
        const from = Math.max(token.from, chunk.offset), to = Math.min(token.to, chunk.offset + chunk.to - chunk.from)
        if (to > from) decorations.push(Decoration.mark({ class: token.className }).range(chunk.from + from - chunk.offset, chunk.from + to - chunk.offset))
      }
    }
    return false
  } })
  return { decorations: Decoration.set(decorations, true), pendingToml }
}

class SourceTomlRefresh {
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(view: EditorView) { this.schedule(view) }

  update({ view, startState, state }: ViewUpdate) {
    if (startState.field(sourceCodeHighlighting, false) !== state.field(sourceCodeHighlighting, false)) this.schedule(view)
  }

  destroy() { clearTimeout(this.timer) }

  private schedule(view: EditorView) {
    clearTimeout(this.timer)
    const pending = view.state.field(sourceCodeHighlighting, false)
    if (!pending?.pendingToml) return
    this.timer = setTimeout(() => {
      if (view.state.field(sourceCodeHighlighting, false) !== pending) return
      if (view.composing) this.schedule(view)
      else view.dispatch({ effects: refreshSourceToml.of(undefined) })
    }, SOURCE_TOML_SETTLE_MS)
  }
}

const sourceTomlRefresh = ViewPlugin.fromClass(SourceTomlRefresh)

export const sourceCodeHighlighting = StateField.define({
  create: state => sourceDecorations(state, true),
  update(value, tr) {
    if (tr.effects.some(effect => effect.is(refreshSourceToml))) return sourceDecorations(tr.state, false)
    if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ||
        tr.startState.facet(detectSourceCodeFences) !== tr.state.facet(detectSourceCodeFences)) return sourceDecorations(tr.state, true)
    return value
  },
  provide: field => [EditorView.decorations.from(field, value => value.decorations), sourceTomlRefresh],
})

type CodeHighlightSettings = { enabled: boolean; detectUnlabeledCodeFences: boolean }
type CodeHighlightRequest = { settings?: CodeHighlightSettings; fencedOrigins?: ReadonlySet<PMNode> }
type CodeHighlightState = CodeHighlightSettings & {
  decorations: DecorationSet
  codeNodes: PMNode[]
  fencedOrigins: ReadonlySet<PMNode>
  highlightedNodes: ReadonlySet<PMNode>
}
export const codeHighlightKey = new PluginKey<CodeHighlightState>('markwriter-code-highlighting')

function renderedDecorations(doc: PMNode, settings: CodeHighlightSettings, previousFences: ReadonlySet<PMNode> = new Set()) {
  const { enabled, detectUnlabeledCodeFences } = settings
  const highlight = createCodeHighlighter(enabled, 'editor', detectUnlabeledCodeFences), decorations: PMDecoration[] = []
  const codeNodes: PMNode[] = []
  const fencedOrigins = new Set<PMNode>()
  const highlightedNodes = new Set<PMNode>()
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return true
    if (codeNodes.length < DOCUMENT_CODE_BLOCK_LIMIT) codeNodes.push(node)
    const markedAsFence = previousFences.has(node)
    if (markedAsFence) fencedOrigins.add(node)
    const result = highlight(node.textContent, node.attrs.language ?? '', node.attrs.indented && !markedAsFence ? 'indented' : 'fence')
    if (result.fallback) decorations.push(PMDecoration.node(pos, pos + node.nodeSize, fallbackAttributes(result.language)))
    if (result.ranges.length) highlightedNodes.add(node)
    for (const token of result.ranges) {
      decorations.push(PMDecoration.inline(pos + 1 + token.from, pos + 1 + token.to, { class: token.className }))
    }
    return false
  })
  return { ...settings, decorations: DecorationSet.create(doc, decorations), codeNodes, fencedOrigins, highlightedNodes }
}

export function updateRenderedHighlightSettings(editor: Editor, settings: CodeHighlightSettings) {
  editor.view.dispatch(editor.state.tr.setMeta(codeHighlightKey, { settings } satisfies CodeHighlightRequest).setMeta('addToHistory', false))
}

// A rendered edit can reserialize indented code as a fence. Use the committed
// Markdown's origin for that block without rewriting the ProseMirror document.
export function updateRenderedCodeOrigins(editor: Editor, source: string) {
  const state = codeHighlightKey.getState(editor.state)
  if (!state || !state.codeNodes.some(node => node.attrs.indented)) return
  const blocks = ordinaryCodeBlocks(source, state.codeNodes.length)
  if (blocks.length !== state.codeNodes.length) return
  const fencedOrigins = new Set<PMNode>()
  for (const [index, node] of state.codeNodes.entries()) {
    const block = blocks[index]
    if (!node.attrs.indented || block.indented) continue
    const text = node.textContent
    if (block.text === text || block.text === text + '\n' || block.text + '\n' === text) fencedOrigins.add(node)
  }
  if (state.fencedOrigins.size === fencedOrigins.size && [...fencedOrigins].every(node => state.fencedOrigins.has(node))) return
  editor.view.dispatch(editor.state.tr.setMeta(codeHighlightKey, { fencedOrigins } satisfies CodeHighlightRequest).setMeta('addToHistory', false))
}
// Retain codeBlock schema, commands and keyboard behavior; replace only its presentation plugin.
// Source: installed @tiptap/extension-code-block/src/code-block.ts.
export const HighlightedCodeBlock = CodeBlock.extend<CodeBlockOptions & { highlighting: boolean; detectUnlabeledCodeFences: boolean }>({
  addOptions() { return { ...this.parent!(), highlighting: true, detectUnlabeledCodeFences: true } },
  addAttributes() {
    return {
      ...this.parent?.(),
      // Markdown indents and fences both parse as codeBlock. Retain only their
      // origin for highlighting, without serializing it into edited content.
      indented: { default: false, parseHTML: element => element.getAttribute('data-mw-indented-code') === 'true', rendered: false },
    }
  },
  addProseMirrorPlugins() {
    const settings: CodeHighlightSettings = { enabled: this.options.highlighting, detectUnlabeledCodeFences: this.options.detectUnlabeledCodeFences }
    return [...(this.parent?.() ?? []), new Plugin({
      key: codeHighlightKey,
      state: {
        init: (_, state) => renderedDecorations(state.doc, settings),
        apply(tr, previous) {
          const requested = tr.getMeta(codeHighlightKey) as CodeHighlightRequest | undefined
          const settings = requested?.settings
          if (!tr.docChanged && !requested?.fencedOrigins && (!settings || settings.enabled === previous.enabled &&
            settings.detectUnlabeledCodeFences === previous.detectUnlabeledCodeFences)) return previous
          return renderedDecorations(tr.doc, settings ?? {
            enabled: previous.enabled, detectUnlabeledCodeFences: previous.detectUnlabeledCodeFences,
          }, requested?.fencedOrigins ?? previous.fencedOrigins)
        },
      },
      props: { decorations: state => codeHighlightKey.getState(state)?.decorations },
    })]
  },
})
