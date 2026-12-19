import React, { useEffect, useLayoutEffect, useMemo, useRef, forwardRef, useState, useCallback } from 'react'
import { EditorView as CodeMirrorView, keymap, drawSelection, lineNumbers as sourceLineNumbers } from '@codemirror/view'
import { Compartment, EditorState, type EditorStateConfig } from '@codemirror/state'
import { foldEffect, unfoldAll } from '@codemirror/language'
import { embeddedSourceFolds, findEmbeddedSource, synchronizeSource } from '../lib/sourceFolds'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { oneDark } from '@codemirror/theme-one-dark'
import { defaultKeymap, history, historyKeymap, isolateHistory, undo, redo } from '@codemirror/commands'
import { searchKeymap } from '@codemirror/search'
import { registerActiveViewCapture, useAppStore } from '../store/useAppStore'
import { renderedEditorExtensions } from '../lib/renderedEditorExtensions'
import {
  captureRenderedJournal, captureSourceEngine,
  restoreRenderedJournal, restoreSourceEngine, stagedEditorTransfer,
  type EditorTransfer, type RenderedJournal,
} from '../lib/editorTransfer'
import { captureRenderedEngine, restoreRenderedEngine } from '../lib/renderedHistoryTransfer'
import { registerEditorTransfer } from '../lib/editorComposition'
import './EditorView.css'
import { useEditor, EditorContent } from '@tiptap/react'
import { Extension, type Editor, type JSONContent } from '@tiptap/core'
import { Plugin, type EditorState as RenderedState, type Transaction } from '@tiptap/pm/state'
import { closeHistory, isHistoryTransaction, undoDepth } from '@tiptap/pm/history'
import mermaid from 'mermaid'
import { detectSourceCodeFences, sourceCodeHighlighting, updateRenderedCodeOrigins, updateRenderedHighlightSettings } from '../lib/editorCodeHighlight'
import { useResolvedDark } from '../lib/theme'
import { cancelAutomaticReplacement } from '../lib/technicalInput'
import '../lib/codeHighlight.css'
import { appendDbmlFence, toWysiwygHtml, fromWysiwygHtml, renderMappedMarkdown } from '../lib/markdown'
import { preserveRenderedSource } from '../lib/renderedSourceEdits'
import { parseInlineCodeDocument, createInlineCodeClipboardParser } from '../lib/inlineCodeParser'
import { TableTools } from './TableTools'
import { dbmlRenderer } from '../lib/dbmlRenderer'
import { plantumlRenderer } from '../lib/plantumlRenderer'
import { PlantUmlBudget } from '../lib/plantumlBudget'
import { dotRenderer } from '../lib/dotRenderer'
import { mathRenderer, createMathBudget } from '../lib/mathRenderer'
import { showFenceSourceFallback } from '../lib/fenceFallback'
import { MERMAID_INPUT_LIMIT, validateMermaidInput } from '../lib/mermaidInput'
import { FindReplace } from './FindReplace'
import { sourceSearchDecorations } from '../lib/editorSearch'
import { synchronizePreview } from '../lib/previewSync'
import type { PreviewMap } from '../lib/sourceMap'
import { sourceCoordinates, applyEditorChanges, editorText } from '../lib/sourceCoordinates'
import { wrapContinuation } from '../lib/wrapContinuation'
import { observeRenderedLineNumbers } from '../lib/renderedLineNumbers'
import { observePreviewLineNumbers } from '../lib/previewLineNumbers'
import { toggleSourceCode, toggleSourceList, clearSourceCode, toggleSourceMark, toggleRenderedCode, finishRenderedFormat, sourceFormatting } from '../lib/editingCommands'

type SourcePatch = { semantic: string; prefix: number; suffix: number; original: string }
export function restoreSourcePatch(patch: SourcePatch | undefined, semantic: string) {
  if (!patch || semantic !== patch.semantic) return semantic
  return semantic.slice(0, patch.prefix) + patch.original + semantic.slice(semantic.length - patch.suffix)
}

// Source synchronization is a view update, never a rendered Undo event. Close
// the prior group as well, so the next real rendered edit starts its own event.
function synchronizeRendered(editor: Editor, source: string) {
  editor.chain()
    .command(({ tr }) => { closeHistory(tr); tr.setMeta('addToHistory', false); return true })
    .setContent(parseInlineCodeDocument(toWysiwygHtml(source), editor.schema).toJSON(), { emitUpdate: false })
    .run()
}

type RenderedBaseline = { editorState: RenderedState; journal: RenderedJournal }
type PendingSourceEdit = { markdown: string; baseline: RenderedBaseline }

type EditingMode = 'markdown' | 'wysiwyg'
export type EditorMode = EditingMode | 'source' | 'preview'
interface EditorViewProps { onModeChange?: (mode: EditorMode) => void; lineNumbers?: boolean }
interface DocumentEditorProps extends EditorViewProps { documentId?: string, active: boolean, reloadCount?: number }

export interface EditorViewRef {
  setMode: (mode: EditorMode) => void
  openFind: (replace?: boolean) => void
  getMarkdown: () => string
  setMarkdown: (content: string) => void
  // CodeMirror 6 specific methods for menu integration
  undo: () => void
  redo: () => void
  focus: () => void
  getSelection: () => string
  getSelectionIdentity: () => { editor: object; selection: string } | null
  insertText: (text: string) => void
  insertMarkdown: (text: string) => void
  appendDbml: (dbml: string) => void
  selectAll: () => void
  // Editor instance access for advanced operations
  getEditorView: () => CodeMirrorView | null
  // WYSIWYG formatting controls
  toggleBold: () => void
  toggleItalic: () => void
  setHeadingLevel: (level: number) => void // 0 -> paragraph
  toggleBulletList: () => void
  toggleOrderedList: () => void
  insertHorizontalRule: () => void
  toggleBlockquote: () => void
  toggleCodeBlock: () => void
  setLink: (url?: string) => void
  // Additional actions for toolbar
  toggleStrike?: () => void
  toggleTask?: () => void
  insertTable?: (rows: number, cols: number) => void
  toggleUnderline?: () => void
  // Formatting state for toolbar
  getFormattingState?: () => {
    blockLabel: string
    bold: boolean
    italic: boolean
    strike: boolean
    underline: boolean
    code: boolean
    link: boolean
  }
  onFormattingChange?: (listener: (state: {
    blockLabel: string
    bold: boolean
    italic: boolean
    strike: boolean
    underline: boolean
    code: boolean
    link: boolean
  }) => void) => void
}


// Diagrams and images can enlarge the scrollable document after its first
// paint. Give an initially unreachable saved offset a short chance to fit.
function restoreScroll(scroller: HTMLElement, content: HTMLElement, top: number): () => void {
  const interaction = ['pointerdown', 'wheel', 'keydown', 'touchstart']
  let frame = 0, stableFrames = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    observer?.disconnect()
    for (const event of interaction) scroller.removeEventListener(event, stop)
  }
  const apply = () => {
    cancelAnimationFrame(frame)
    if (!scroller.isConnected) { stop(); return }
    if (Math.abs(scroller.scrollTop - top) <= 1) {
      // WebKit can move the viewport once more after mounting the selection.
      if (++stableFrames === 2) { stop(); return }
    } else {
      stableFrames = 0
      scroller.scrollTop = top
      if (top > scroller.scrollHeight - scroller.clientHeight + 1) return
    }
    frame = requestAnimationFrame(apply)
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
  const timer = setTimeout(stop, 3000)
  for (const event of interaction) scroller.addEventListener(event, stop)
  observer?.observe(content)
  observer?.observe(scroller)
  apply()
  return stop
}

function showPreviewFenceFallback(element: HTMLElement, message: string, chart: string) {
  showFenceSourceFallback(element, message, chart).setAttribute('data-preview-fence-fallback', '')
}

const DocumentEditor = forwardRef<EditorViewRef, DocumentEditorProps>(({ onModeChange, documentId, active, reloadCount = 0, lineNumbers = true }, ref) => {
  const preferences = useRef(new Compartment())
  const highlighting = useRef(new Compartment())
  const sourceGutter = useRef(new Compartment())
  const sourceSelectionDrawing = useRef(new Compartment())
  const editorRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const previewScrollRef = useRef<HTMLDivElement>(null)
  const editorViewRef = useRef<CodeMirrorView | null>(null)
  const [sourceView, setSourceView] = useState<CodeMirrorView | null>(null)
  const [find, setFind] = useState({ open: false, replace: false, request: 0 })
  const [diagramCount, setDiagramCount] = useState(0)
  const [renderedReady, setRenderedReady] = useState(false)
  const [editorMode, setEditorMode] = useState<EditingMode>(useAppStore.getState().documents.find(doc => doc.id === documentId)?.mode ?? 'wysiwyg')
  const [presentation, setPresentation] = useState<'source' | 'preview' | null>(null)
  const viewMode = presentation ?? editorMode
  const liveViewMode = useRef(viewMode)
  liveViewMode.current = viewMode
  const beforeRendered = useRef(new WeakMap<Transaction, RenderedBaseline>())
  const pendingSourceEdit = useRef<PendingSourceEdit>()
  const [reviewSourceEdit, setReviewSourceEdit] = useState(false)
  const canEdit = () => !pendingSourceEdit.current && liveViewMode.current !== 'preview' &&
    useAppStore.getState().currentDocument?.id === documentId
  const showSource = viewMode === 'source' || viewMode === 'markdown'
  const showPreview = viewMode === 'preview' || viewMode === 'markdown'
  const [focusRequest, setFocusRequest] = useState(0)
  const fulfilledFocus = useRef(0)
  const [transfer, setTransfer] = useState(() => stagedEditorTransfer(documentId))
  const [receivedSource] = useState(() => !!transfer?.data.source)
  const [splitPos, setSplitPos] = useState(transfer?.data.split ?? 50)
  const isDraggingSplit = useRef(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const syncRef = useRef<ReturnType<typeof synchronizePreview> | null>(null)
  const previewMap = useRef<PreviewMap | null>(null)
  const previewGutterRef = useRef<HTMLDivElement>(null)
  const previewGutter = useRef<ReturnType<typeof observePreviewLineNumbers>>()
  const wysiwygContainerRef = useRef<HTMLDivElement>(null)
  const renderedGutterRef = useRef<HTMLDivElement>(null)
  const renderedGutter = useRef<ReturnType<typeof observeRenderedLineNumbers>>()
  const isUpdatingFromMarkdown = useRef(false)
  const isSwitchingModeRef = useRef(false)
  const initialDocument = useAppStore.getState().documents.find(doc => doc.id === documentId)
  const initialViewState = useRef(transfer?.data.view ?? initialDocument?.viewState)
  const initialSourceViewport = useRef(transfer?.data.sourceViewportAnchor ?? initialDocument?.sourceViewportAnchor)
  const initialSourceScrollHandled = useRef(false)
  const lastMarkdownAnchorRef = useRef(initialViewState.current?.sourceAnchor ?? 0)
  const initialRenderedScrollHandled = useRef(false)
  const respectRenderedInput = () => { initialRenderedScrollHandled.current = true }
  const restoredPreviewScroll = useRef(false)
  const stopPreviewRestore = useRef<() => void>(() => {})
  const sourceNewline = useRef(transfer?.data.sourceNewline ?? (initialDocument?.content.includes('\r\n') ? '\r\n' : '\n'))
  const captureView = useRef<() => void>(() => {})
  const formattingListenerRef = useRef<null | ((state: any) => void)>(null)

  const currentDocument = useAppStore(state => state.documents.find(doc => doc.id === documentId) ?? null)
  const standalonePreview = viewMode === 'preview'
  const previewLineNumbers = active && standalonePreview && lineNumbers
  const renderedGutterDigits = useMemo(() => {
    if (!lineNumbers || !active || (viewMode !== 'wysiwyg' && viewMode !== 'preview')) return 1
    return String(editorText(currentDocument?.content ?? '').split('\n').length).length
  }, [active, viewMode, lineNumbers, currentDocument?.content])
  const config = useAppStore(state => state.config)
  const isDark = useResolvedDark(config.theme)
  const updateDocumentContent = useCallback((content: string) => useAppStore.getState().updateDocumentContent(content, documentId, reloadCount), [documentId, reloadCount])
  const source = useCallback(() => useAppStore.getState().documents.find(doc => doc.id === documentId)?.content ?? '', [documentId])

  const [initialHtml] = useState(() => transfer ? '' : toWysiwygHtml(currentDocument?.content ?? ''))
  const lastTiptapSource = useRef(currentDocument?.content ?? '')
  const lastTiptapSemantic = useRef<string | null>(null)
  // Checkpoints belong to history positions, not semantic text: the same
  // rendered model can represent different canonical bytes at two positions.
  // Store the serialized Markdown for exact validation plus its source delta.
  // Older checkpoints are limited to 128 entries and 2,000,000 UTF-16 units; a single current
  // external baseline remains pinned. Evicted/oversized older patches fall
  // back to a transaction-owned source splice rather than using another depth.
  const renderedHistory = useRef<RenderedJournal>({ depth: 0, previous: 0, patches: new Map(), anchor: null })
  function trimCheckpoints() {
    const journal = renderedHistory.current, patches = journal.patches
    const retainedSize = () => Array.from(new Set(patches.values())).reduce((sum, item) => sum + (item === journal.anchor?.patch ? 0 : item.semantic.length + item.original.length), 0)
    while (patches.size > 128 || retainedSize() > 2_000_000) patches.delete(patches.keys().next().value!)
  }
  function copyCheckpoint(from: number, to: number) {
    const journal = renderedHistory.current
    const patch = journal.patches.get(from) ?? (journal.anchor?.depth === from ? journal.anchor.patch : undefined)
    journal.patches.delete(to)
    if (patch) journal.patches.set(to, patch)
    trimCheckpoints()
  }
  function rememberCheckpoint(depth: number, semantic: string, canonical: string, pin = false) {
    const journal = renderedHistory.current, patches = journal.patches
    patches.delete(depth)
    if (journal.anchor?.depth === depth) { journal.anchor = null; trimCheckpoints() }
    let prefix = 0, suffix = 0
    while (prefix < semantic.length && prefix < canonical.length && semantic[prefix] === canonical[prefix]) prefix++
    while (suffix < semantic.length - prefix && suffix < canonical.length - prefix && semantic[semantic.length - 1 - suffix] === canonical[canonical.length - 1 - suffix]) suffix++
    const patch = { semantic, prefix, suffix, original: canonical.slice(prefix, canonical.length - suffix) }
    // Preserve the current externally supplied baseline even when it alone
    // exceeds the budget for older checkpoints, as before this journal.
    if (pin) { journal.anchor = { depth, patch }; return }
    if (patch.semantic.length + patch.original.length > 2_000_000) return
    patches.set(depth, patch)
    trimCheckpoints()
  }
  function restoreCheckpoint(depth: number, semantic: string) {
    const journal = renderedHistory.current
    const patch = journal.patches.get(depth) ?? (journal.anchor?.depth === depth ? journal.anchor.patch : undefined)
    return patch?.semantic === semantic ? restoreSourcePatch(patch, semantic) : undefined
  }
  function rememberRenderedSource(html: string, canonical: string, depth = 0) {
    const semantic = fromWysiwygHtml(html)
    lastTiptapSemantic.current = semantic
    renderedHistory.current = { depth, previous: depth, patches: new Map(), anchor: null }
    rememberCheckpoint(depth, semantic, canonical, true)
  }
  if (!transfer && lastTiptapSemantic.current === null) rememberRenderedSource(initialHtml, lastTiptapSource.current)
  // Tiptap editor instance (WYSIWYG)
  const tiptap = useEditor({
    extensions: [...renderedEditorExtensions(documentId, config.syntaxHighlighting, config.detectUnlabeledCodeFences),
      Extension.create({
        name: 'pendingSourceEdit',
        addProseMirrorPlugins() {
          return [new Plugin({
            filterTransaction: transaction => !pendingSourceEdit.current || !transaction.docChanged || this.editor.view.composing,
          })]
        },
      }),
    ],
    content: initialHtml,
    onBeforeCreate: ({ editor }) => {
      editor.on('beforeTransaction', ({ transaction, nextState }) => {
        if (!editor.isInitialized || isUpdatingFromMarkdown.current || pendingSourceEdit.current ||
            transaction.getMeta('preventUpdate') || nextState.doc.eq(editor.state.doc) ||
            lastTiptapSource.current === lastTiptapSemantic.current) return
        const journal = renderedHistory.current
        beforeRendered.current.set(transaction, {
          editorState: editor.state,
          journal: { ...journal, patches: new Map(journal.patches), anchor: journal.anchor && { ...journal.anchor } },
        })
      })
      // Schema exists before Tiptap parses initial content. Preserve inline code
      // through a scoped parser; keep live DOM/IME parsing on the default path.
      editor.setOptions({ content: transfer?.data.rendered.editor.doc ?? parseInlineCodeDocument(initialHtml, editor.schema).toJSON(),
        editorProps: { ...editor.options.editorProps, clipboardParser: createInlineCodeClipboardParser(editor.schema) } })
    },
    onCreate: ({ editor }) => {
      if (transfer) {
        try {
          const state = restoreRenderedEngine(editor.schema, transfer.data.rendered, editor.state.plugins)
          const journal = restoreRenderedJournal(transfer.data.journal)
          editor.view.updateState(state)
          lastTiptapSource.current = transfer.data.renderedSource
          lastTiptapSemantic.current = transfer.data.renderedSemantic
          renderedHistory.current = journal
          updateRenderedCodeOrigins(editor, lastTiptapSource.current)
        } catch (error) {
          transfer.failed(error)
          return
        }
      } else {
        rememberRenderedSource(editor.getHTML(), lastTiptapSource.current, undoDepth(editor.state))
        const remembered = initialViewState.current
        if (remembered?.renderedAnchor !== undefined) editor.commands.setTextSelection({ from: Math.min(editor.state.doc.content.size, remembered.renderedAnchor), to: Math.min(editor.state.doc.content.size, remembered.renderedHead ?? remembered.renderedAnchor) })
      }
      setRenderedReady(true)
    },
    onTransaction: ({ editor, transaction, appendedTransactions }) => {
      if (pendingSourceEdit.current) return
      const journal = renderedHistory.current, previous = journal.depth, next = undoDepth(editor.state)
      journal.previous = previous
      const changed = transaction.docChanged || appendedTransactions.some(tr => tr.docChanged)
      if (changed && lastTiptapSemantic.current !== null) {
        if (!isHistoryTransaction(transaction) && transaction.getMeta('addToHistory') !== false) {
          // ProseMirror occasionally prunes the oldest events in a batch.
          const shift = next < previous ? previous + 1 - next : 0
          let removedAnchor = false
          if (shift) {
            journal.previous -= shift
            journal.patches = new Map(Array.from(journal.patches, ([depth, patch]) => [depth - shift, patch] as const).filter(([depth]) => depth >= 0))
            if (journal.anchor) { journal.anchor.depth -= shift; if (journal.anchor.depth < 0) { journal.anchor = null; removedAnchor = true } }
          }
          const branchPoint = previous - shift
          for (const depth of journal.patches.keys()) if (depth > branchPoint) journal.patches.delete(depth)
          if (journal.anchor && journal.anchor.depth > branchPoint) { journal.anchor = null; removedAnchor = true }
          if (removedAnchor) trimCheckpoints()
        } else if (!isHistoryTransaction(transaction)) {
          // A non-history document rewrite can remap every old history event.
          // Never apply checkpoints captured against the previous document.
          journal.patches.clear()
          journal.anchor = null
        }
      }
      journal.depth = next
      // Tiptap does not emit onUpdate when a transaction's final document is
      // structurally equal to its starting document, even if it advanced or
      // moved history. Keep the canonical position in step with that event.
      if (changed && editor.isInitialized && !isUpdatingFromMarkdown.current && lastTiptapSemantic.current !== null &&
          transaction.before.content.size === editor.state.doc.content.size && transaction.before.eq(editor.state.doc)) {
        if (isHistoryTransaction(transaction)) {
          const canonical = restoreCheckpoint(next, lastTiptapSemantic.current) ?? lastTiptapSource.current
          if (canonical !== lastTiptapSource.current) {
            lastTiptapSource.current = canonical
            updateRenderedCodeOrigins(editor, canonical)
            updateDocumentContent(canonical)
          }
        } else if (transaction.getMeta('addToHistory') === false) {
          rememberCheckpoint(next, lastTiptapSemantic.current, lastTiptapSource.current, true)
        } else if (next !== journal.previous) copyCheckpoint(journal.previous, next)
      }
    },
    onUpdate: ({ editor, transaction }) => {
      if (!editor.isInitialized || isUpdatingFromMarkdown.current) return
      const html = editor.getHTML()
      const markdownFromHtml = fromWysiwygHtml(html)
      if (pendingSourceEdit.current) {
        // ProseMirror may finish a native composition after staging its first
        // update. Retain the complete composition in the proposal.
        pendingSourceEdit.current.markdown = markdownFromHtml
        return
      }
      const history = isHistoryTransaction(transaction)
      const journal = renderedHistory.current
      const unchanged = markdownFromHtml === lastTiptapSemantic.current
      const previousSource = lastTiptapSource.current
      const restored = history ? restoreCheckpoint(journal.depth, markdownFromHtml) : undefined
      const preserved = restored ??
        preserveRenderedSource(previousSource, transaction, editor.state.doc, markdownFromHtml, unchanged)
      const baseline = beforeRendered.current.get(transaction)
      beforeRendered.current.delete(transaction)
      if (preserved === undefined && baseline) {
        pendingSourceEdit.current = { markdown: markdownFromHtml, baseline }
        if (!editor.view.composing) editor.setEditable(false, false)
        setReviewSourceEdit(true)
        return
      }
      const canonical = preserved ?? markdownFromHtml
      if (!history && (!unchanged || canonical !== previousSource)) {
        rememberCheckpoint(journal.depth, markdownFromHtml, canonical)
      } else if (!history && journal.depth !== journal.previous) {
        copyCheckpoint(journal.previous, journal.depth)
      }
      if (!history && unchanged && !journal.anchor && !journal.patches.size) rememberCheckpoint(journal.depth, markdownFromHtml, canonical, true)
      if (markdownFromHtml === lastTiptapSemantic.current && canonical === lastTiptapSource.current) return
      lastTiptapSemantic.current = markdownFromHtml
      lastTiptapSource.current = canonical
      updateRenderedCodeOrigins(editor, canonical)
      updateDocumentContent(canonical)
    },
    editable: true,
    autofocus: false,
    enableInputRules: false,
    enablePasteRules: false,
  })

  function resolveSourceEdit(apply: boolean) {
    const pending = pendingSourceEdit.current
    const workspace = useAppStore.getState()
    const owner = workspace.currentDocument
    if (!pending || !tiptap || tiptap.isDestroyed || tiptap.view.composing || workspace.windowBusy ||
        owner?.id !== documentId || (owner?.reloadCount ?? 0) !== reloadCount ||
        owner?.content !== lastTiptapSource.current) return
    pendingSourceEdit.current = undefined
    if (apply) {
      const canonical = pending.markdown
      lastTiptapSemantic.current = canonical
      lastTiptapSource.current = canonical
      const depth = undoDepth(tiptap.state)
      renderedHistory.current.depth = depth
      rememberCheckpoint(depth, canonical, canonical)
      updateRenderedCodeOrigins(tiptap, canonical)
      updateDocumentContent(canonical)
    } else {
      renderedHistory.current = pending.baseline.journal
      tiptap.view.updateState(pending.baseline.editorState)
    }
    tiptap.setEditable(true, false)
    setReviewSourceEdit(false)
    tiptap.view.focus()
  }

  useEffect(() => {
    if (transfer && renderedReady && (!transfer.data.source || sourceView)) {
      transfer.hydrated()
      setTransfer(undefined)
    }
  }, [renderedReady, sourceView, transfer])

  const captureForTransfer = useRef<(document: import('../store/useAppStore').Document) => EditorTransfer>(() => {
    throw new Error('Wait for this tab’s editor to finish loading, then try moving it again.')
  })
  const isComposing = useRef<() => boolean>(() => false)
  isComposing.current = () => Boolean(editorViewRef.current?.compositionStarted ||
    (tiptap && !tiptap.isDestroyed && tiptap.view.composing))
  captureForTransfer.current = requested => {
    const sourceEditor = editorViewRef.current
    const current = useAppStore.getState().documents.find(doc => doc.id === documentId)
    if (!current || current.content !== requested.content || current.revision !== requested.revision ||
        current.reloadCount !== requested.reloadCount || current.mode !== editorMode) {
      throw new Error('The tab changed while preparing to move it. Try again.')
    }
    if (!tiptap || tiptap.isDestroyed || !tiptap.isInitialized || !renderedReady ||
        (editorMode === 'markdown' && !sourceEditor) || isUpdatingFromMarkdown.current || isSwitchingModeRef.current) {
      throw new Error('Wait for this tab’s editor to finish loading, then try moving it again.')
    }
    if (isComposing.current()) {
      throw new Error('Finish entering the current text, then try moving this tab again.')
    }
    const view = { ...current.viewState }
    let sourceViewportAnchor = current.sourceViewportAnchor
    if (sourceEditor) {
      view.sourceAnchor = sourceEditor.state.selection.main.anchor
      view.sourceHead = sourceEditor.state.selection.main.head
      if (active && showSource) {
        const box = sourceEditor.scrollDOM.getBoundingClientRect()
        const y = box.top + 16
        const row = box.height > 0 && typeof sourceEditor.root.elementFromPoint === 'function' ?
          sourceEditor.posAtCoords({ x: Math.max(box.left, sourceEditor.contentDOM.getBoundingClientRect().left) + 20, y }) : null
        sourceViewportAnchor = row ?? sourceEditor.lineBlockAtHeight(Math.max(0, y - sourceEditor.documentTop)).from
        view.sourceScroll = sourceEditor.scrollDOM.scrollTop
        if (showPreview) view.previewScroll = previewScrollRef.current?.scrollTop ?? 0
      }
    }
    view.renderedAnchor = tiptap.state.selection.anchor
    view.renderedHead = tiptap.state.selection.head
    if (active && viewMode === 'wysiwyg') view.renderedScroll = wysiwygContainerRef.current?.scrollTop ?? 0
    return {
      version: 1, id: requested.id, revision: requested.revision ?? 0, mode: editorMode,
      source: sourceEditor ? captureSourceEngine(sourceEditor.state) : null,
      sourceNewline: sourceNewline.current, rendered: captureRenderedEngine(tiptap.state),
      renderedSource: lastTiptapSource.current, renderedSemantic: lastTiptapSemantic.current ?? '',
      journal: captureRenderedJournal(renderedHistory.current), view, sourceViewportAnchor, split: splitPos,
    }
  }
  useEffect(() => {
    if (documentId) return registerEditorTransfer(documentId, {
      capture: doc => captureForTransfer.current(doc),
      isComposing: () => isComposing.current(),
      hasPendingSourceEdit: () => Boolean(pendingSourceEdit.current),
    })
  }, [documentId])

  // Compute formatting state for WYSIWYG toolbar label
  const computeFormattingState = useCallback(() => {
    if (editorMode === 'markdown' && editorViewRef.current) return sourceFormatting(editorViewRef.current)
    if (!tiptap) {
      return {
        blockLabel: 'Body', bold: false, italic: false, strike: false, underline: false, code: false, link: false,
      }
    }
    let blockLabel = 'Body'
    for (let lvl = 1 as 1|2|3|4|5|6; lvl <= 6; lvl = (lvl + 1) as 1|2|3|4|5|6) {
      if (tiptap.isActive('heading', { level: lvl })) { blockLabel = `H${lvl}`; break }
    }
    if (tiptap.isActive('blockquote')) blockLabel = 'Quote'
    if (tiptap.isActive('codeBlock')) blockLabel = 'Code'
    if (tiptap.isActive('table')) blockLabel = 'Table'
    if (tiptap.isActive('taskItem') || tiptap.isActive('taskList')) blockLabel = 'Task'
    if (tiptap.isActive('mermaid') || tiptap.isActive('dot') || tiptap.isActive('dbml') || tiptap.isActive('math') || tiptap.isActive('plantuml')) blockLabel = 'Body'

    return {
      blockLabel,
      bold: tiptap.isActive('bold'),
      italic: tiptap.isActive('italic'),
      strike: tiptap.isActive('strike'),
      underline: tiptap.isActive('underline'),
      code: tiptap.isActive('code'),
      link: tiptap.isActive('link'),
    }
  }, [tiptap, editorMode])
  useEffect(() => {
    if (!active || viewMode !== 'wysiwyg' || !tiptap || !renderedReady || initialRenderedScrollHandled.current) return
    // Wait for the rendered editor to attach and become measurable. A hidden
    // tab's scroll box would clamp a saved position to zero.
    let stop = () => {}
    const frame = requestAnimationFrame(() => {
      const scroller = wysiwygContainerRef.current
      if (initialRenderedScrollHandled.current || !scroller || useAppStore.getState().currentDocument?.id !== documentId) return
      stop = restoreScroll(scroller, tiptap.view.dom, initialViewState.current?.renderedScroll ?? 0)
      initialRenderedScrollHandled.current = true
    })
    return () => { cancelAnimationFrame(frame); stop() }
  }, [active, documentId, viewMode, tiptap, renderedReady])

  useLayoutEffect(() => {
    const scroller = wysiwygContainerRef.current
    const overlay = renderedGutterRef.current
    if (!scroller || !overlay || !lineNumbers || !active || viewMode !== 'wysiwyg' || reviewSourceEdit ||
        !tiptap || !renderedReady || !documentId) return
    const gutter = observeRenderedLineNumbers(tiptap, scroller, overlay, () => {
      const current = useAppStore.getState().currentDocument
      if (current?.id !== documentId || (current.reloadCount ?? 0) !== reloadCount ||
          current.content !== lastTiptapSource.current || pendingSourceEdit.current) return
      return { documentId, revision: current.revision ?? 0, source: current.content }
    })
    renderedGutter.current = gutter
    return () => {
      gutter.dispose()
      renderedGutter.current = undefined
    }
  }, [active, documentId, lineNumbers, reloadCount, renderedReady, reviewSourceEdit, tiptap, viewMode])

  useLayoutEffect(() => { renderedGutter.current?.schedule() }, [
    currentDocument?.revision, config.renderedFontSize, config.renderedFontFamily, config.renderedLineHeight,
  ])

  const latestFormatting = useRef(computeFormattingState)
  latestFormatting.current = computeFormattingState

  useEffect(() => {
    if (!tiptap) return
    const fire = () => {
      if (useAppStore.getState().currentDocument?.id !== documentId) return
      const state = computeFormattingState()
      if (formattingListenerRef.current) formattingListenerRef.current(state)
    }
    fire()
    tiptap.on('selectionUpdate', fire)
    tiptap.on('transaction', fire)
    return () => {
      tiptap.off('selectionUpdate', fire)
      tiptap.off('transaction', fire)
    }
  }, [tiptap, computeFormattingState, documentId])

  // All mode controls share the same fidelity-preserving transition.
  const modeRequest = useRef(0)
  useEffect(() => () => { modeRequest.current++ }, [])
  useEffect(() => {
    if (documentId) {
      const state = useAppStore.getState()
      const documents = state.documents.map(doc => doc.id === documentId && doc.mode !== editorMode ? { ...doc, mode: editorMode } : doc)
      if (documents.some((doc, i) => doc !== state.documents[i])) useAppStore.setState({ documents, currentDocument: documents.find(doc => doc.id === state.currentDocument?.id) ?? null })
    }
  }, [documentId, editorMode])
  useLayoutEffect(() => { if (active) onModeChange?.(viewMode) }, [active, onModeChange, viewMode])
  const retainedScroll = useRef<Partial<Record<'rendered' | 'preview', number>>>({})
  const retainedSourceScroll = useRef<{
    doc: EditorState['doc']
    effect: ReturnType<CodeMirrorView['scrollSnapshot']>
  }>()
  const focusVisibleView = useCallback(() => {
    if (viewMode === 'preview') previewRef.current?.focus({ preventScroll: true })
    else if (viewMode === 'wysiwyg') tiptap?.view.dom.focus({ preventScroll: true })
    else editorViewRef.current?.focus()
  }, [viewMode, tiptap])
  useLayoutEffect(() => {
    if (!active || !focusRequest || focusRequest === fulfilledFocus.current) return
    if ((showSource && !sourceView) || (viewMode === 'wysiwyg' && !renderedReady)) return
    fulfilledFocus.current = focusRequest
    focusVisibleView()
    if (showSource && sourceView && retainedSourceScroll.current) {
      const { doc, effect } = retainedSourceScroll.current
      retainedSourceScroll.current = undefined
      if (sourceView.state.doc === doc) sourceView.dispatch({ effects: effect })
    }
    if (viewMode === 'wysiwyg' && tiptap && wysiwygContainerRef.current && retainedScroll.current.rendered !== undefined) {
      const top = retainedScroll.current.rendered
      delete retainedScroll.current.rendered
      return restoreScroll(wysiwygContainerRef.current, tiptap.view.dom, top)
    }
  }, [active, focusRequest, focusVisibleView, renderedReady, showSource, sourceView, tiptap, viewMode])
  useEffect(() => {
    if (!active) {
      modeRequest.current++
      isUpdatingFromMarkdown.current = false
      previewGeneration.current++
      fulfilledFocus.current = focusRequest
    }
  }, [active, focusRequest])
  const changeMode = (mode: EditorMode) => {
    if (!active || isComposing.current() || pendingSourceEdit.current) return
    const request = ++modeRequest.current
    const apply = () => {
      // Keep the same visual line even when the source pane's width changes.
      const view = editorViewRef.current
      if (showSource && view && mode !== viewMode) {
        retainedSourceScroll.current = { doc: view.state.doc, effect: view.scrollSnapshot() }
      }
      if (viewMode === 'wysiwyg' && mode !== 'wysiwyg') retainedScroll.current.rendered = wysiwygContainerRef.current?.scrollTop
      if (showPreview && mode !== 'markdown' && mode !== 'preview') retainedScroll.current.preview = previewScrollRef.current?.scrollTop
      if (mode === 'preview') setFind(current => ({ ...current, open: false }))
      liveViewMode.current = mode
      setPresentation(mode === 'source' || mode === 'preview' ? mode : null)
      setFocusRequest(request)
    }
    isUpdatingFromMarkdown.current = false
    if (mode === 'preview' || mode === viewMode) { apply(); return }
    const editingMode = mode === 'wysiwyg' ? 'wysiwyg' : 'markdown'
    if (editingMode === editorMode) { apply(); return }
    if (editingMode === 'wysiwyg' && tiptap && currentDocument) {
      isUpdatingFromMarkdown.current = true
      requestAnimationFrame(() => {
        if (request !== modeRequest.current || tiptap.isDestroyed) return
        isUpdatingFromMarkdown.current = false
        if (useAppStore.getState().currentDocument?.id !== documentId || isComposing.current()) return
        const text = source()
        if (lastTiptapSource.current !== text) {
          isUpdatingFromMarkdown.current = true
          try {
            synchronizeRendered(tiptap, text)
            rememberRenderedSource(tiptap.getHTML(), text, undoDepth(tiptap.state))
          } finally { isUpdatingFromMarkdown.current = false }
        }
        lastTiptapSource.current = text
        setEditorMode('wysiwyg')
        apply()
      })
      return
    }
    const view = editorViewRef.current
    if (view && editingMode === 'markdown') {
      isSwitchingModeRef.current = true
      const text = source()
      const anchor = Math.min(lastMarkdownAnchorRef.current, text.length)
      synchronizeSource(view, text, anchor, config.collapseSource)
      lastMarkdownAnchorRef.current = anchor
      queueMicrotask(() => { isSwitchingModeRef.current = false })
    }
    setEditorMode(editingMode)
    apply()
  }

  // Expose editor methods to parent components (MenuBar integration)
  React.useImperativeHandle(ref, () => ({
    setMode: changeMode,
    openFind: (replace = false) => { if (canEdit()) setFind(current => ({ open: true, replace, request: current.request + 1 })) },
    getMarkdown: () => source(),
    setMarkdown: (content: string) => {
      if (!canEdit()) return
      updateDocumentContent(content)
      if (tiptap) synchronizeRendered(tiptap, content)
      if (tiptap) rememberRenderedSource(tiptap.getHTML(), content, undoDepth(tiptap.state))
      lastTiptapSource.current = content
      if (editorViewRef.current) {
        isSwitchingModeRef.current = true
        editorViewRef.current.dispatch({
          changes: {
            from: 0,
            to: editorViewRef.current.state.doc.length,
            insert: content
          }
        })
        isSwitchingModeRef.current = false
        latestPreview.current(content)
      }
    },
    undo: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) { tiptap.commands.undo(); return }
      if (editorViewRef.current) {
        undo(editorViewRef.current)
      }
    },
    redo: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) { tiptap.commands.redo(); return }
      if (editorViewRef.current) {
        redo(editorViewRef.current)
      }
    },
    focus: () => {
      const view = showSource ? editorViewRef.current : null
      const restoring = view && view.contentDOM.ownerDocument.activeElement !== view.contentDOM
      focusVisibleView()
      if (!restoring || view.contentDOM.ownerDocument.activeElement !== view.contentDOM || view.composing) return
      // Chromium can reset the native caret to zero on dialog dismissal while
      // CodeMirror still caches and draws the old range. The next key would
      // import that zero into the editor. Reconcile only the focused view.
      const selection = view.contentDOM.ownerDocument.getSelection()
      const { anchor, head } = view.state.selection.main
      if (!selection?.isCollapsed || (anchor === 0 && head === 0)) return
      if (selection.focusNode && (!view.contentDOM.contains(selection.focusNode) ||
        view.posAtDOM(selection.focusNode, selection.focusOffset) !== 0)) return
      const start = view.domAtPos(anchor), end = view.domAtPos(head)
      if (view.posAtDOM(start.node, start.offset) !== anchor || view.posAtDOM(end.node, end.offset) !== head) return
      selection.setBaseAndExtent(start.node, start.offset, end.node, end.offset)
    },
    getSelectionIdentity: () => {
      if (!canEdit()) return null
      if (editorMode === 'wysiwyg') return tiptap && !tiptap.isDestroyed
        ? { editor: tiptap, selection: JSON.stringify({ mode: viewMode, selection: tiptap.state.selection.toJSON() }) } : null
      return editorViewRef.current
        ? { editor: editorViewRef.current, selection: JSON.stringify({ mode: viewMode, selection: editorViewRef.current.state.selection.toJSON() }) } : null
    },
    getSelection: () => {
      if (viewMode === 'preview') {
        const selection = previewRef.current?.ownerDocument.getSelection()
        return selection && previewRef.current?.contains(selection.anchorNode) &&
          previewRef.current.contains(selection.focusNode) ? selection.toString() : ''
      }
      if (editorMode === 'wysiwyg' && tiptap) {
        const { from, to } = tiptap.state.selection
        return tiptap.state.doc.textBetween(from, to, '\n')
      }
      if (editorViewRef.current) {
        const selection = editorViewRef.current.state.selection.main
        const text = source(), coordinates = sourceCoordinates(text)
        return text.slice(coordinates.toSource(selection.from), coordinates.toSource(selection.to))
      }
      return ''
    },
    insertMarkdown: (text: string) => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        const { $from } = tiptap.state.selection
        const position = $from.depth ? $from.after(1) : tiptap.state.doc.content.size
        tiptap.chain().focus().insertContentAt(position, toWysiwygHtml(text)).run(); return
      }
      const view = editorViewRef.current
      if (view) view.dispatch(view.state.replaceSelection(text))
    },
    appendDbml: (dbml: string) => {
      if (!canEdit()) return
      const before = source()
      const { addition, raw, chart } = appendDbmlFence(before, dbml)
      if (editorMode === 'markdown') {
        if (before.endsWith('\r') && sourceNewline.current === '\n') {
          throw new Error('The document ends in a bare carriage return. Import into a new document or replace that character first.')
        }
        const view = editorViewRef.current
        if (!view || view.state.doc.toString() !== editorText(before)) throw new Error('The editor changed. Open SQL import again.')
        view.dispatch({
          changes: { from: view.state.doc.length, insert: editorText(addition) },
          annotations: isolateHistory.of('full'),
        })
        return
      }
      if (!tiptap || tiptap.isDestroyed || lastTiptapSource.current !== before) {
        throw new Error('The editor changed. Open SQL import again.')
      }
      const node = tiptap.schema.nodes.dbml.create({ chart, notation: 'dbml', sourceFence: JSON.stringify(raw) })
      isUpdatingFromMarkdown.current = true
      try {
        const transaction = closeHistory(tiptap.state.tr.insert(tiptap.state.doc.content.size, node))
        tiptap.view.dispatch(transaction)
        tiptap.view.dispatch(closeHistory(tiptap.state.tr).setMeta('addToHistory', false))
      } finally {
        isUpdatingFromMarkdown.current = false
      }
      const after = before + addition
      const afterSemantic = fromWysiwygHtml(tiptap.getHTML())
      rememberCheckpoint(undoDepth(tiptap.state), afterSemantic, after)
      lastTiptapSemantic.current = afterSemantic
      lastTiptapSource.current = after
      updateDocumentContent(after)
    },
    insertText: (text: string) => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        if (!text) { tiptap.commands.deleteSelection(); return }
        const content: JSONContent[] = []
        text.split(/\r\n?|\n/).forEach((line, index) => {
          if (index) content.push({ type: 'hardBreak' })
          if (line) content.push({ type: 'text', text: line })
        })
        tiptap.commands.insertContent(content)
        return
      }
      if (editorViewRef.current) {
        const selection = editorViewRef.current.state.selection.main
        editorViewRef.current.dispatch({
          changes: {
            from: selection.from,
            to: selection.to,
            insert: text
          },
          selection: { anchor: selection.from + text.length }
        })
      }
    },
    selectAll: () => {
      if (viewMode === 'preview') {
        const preview = previewRef.current
        preview?.focus({ preventScroll: true })
        if (preview) preview.ownerDocument.getSelection()?.selectAllChildren(preview)
        return
      }
      if (editorMode === 'wysiwyg' && tiptap) { tiptap.commands.selectAll(); return }
      if (editorViewRef.current) {
        editorViewRef.current.dispatch({
          selection: { anchor: 0, head: editorViewRef.current.state.doc.length }
        })
      }
    },
    getEditorView: () => editorViewRef.current,
    toggleBold: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleBold().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        toggleSourceMark(editorViewRef.current, '**', 'bold text')
      }
    },
    toggleItalic: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleItalic().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        toggleSourceMark(editorViewRef.current, '*', 'italic text')
      }
    },
    setHeadingLevel: (level: number) => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        const chain = tiptap.chain().focus()
        if (level === 0) {
          if (tiptap.isActive('codeBlock')) chain.toggleCodeBlock()
          if (tiptap.isActive('blockquote')) chain.toggleBlockquote()
          chain.setParagraph().run(); finishRenderedFormat(tiptap)
        } else {
          chain.setHeading({ level: Math.min(Math.max(level,1),6) as 1|2|3|4|5|6 }).run(); finishRenderedFormat(tiptap)
        }
      } else if (editorViewRef.current) {
        const hash = level > 0 ? '#'.repeat(level) + ' ' : ''
        const view = editorViewRef.current
        const sel = view.state.selection.main
        const doc = view.state.doc
        const fromLine = doc.lineAt(sel.from)
        const toLine = doc.lineAt(sel.to)
        if (level === 0 && clearSourceCode(view)) return
        let changes: { from: number, to: number, insert: string }[] = []
        for (let n = fromLine.number; n <= toLine.number; n++) {
          const line = doc.line(n)
          const text = line.text
          const newText = level === 0
            ? text.replace(/^\s{0,3}(>\s?)?#{1,6}\s?/, '').replace(/^\s{0,3}>\s?/, '')
            : text.replace(/^(\s{0,3}(?:>\s?)?)(?:#{1,6}\s*)?/, `$1${hash}`)
          if (newText !== text) changes.push({ from: line.from, to: line.to, insert: newText })
        }
        if (changes.length) {
          const transaction = view.state.update({ changes })
          view.dispatch({ changes, selection: { anchor: transaction.changes.mapPos(sel.to, 1) } })
        }
      }
    },
    toggleBulletList: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleBulletList().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        toggleSourceList(editorViewRef.current, 'bullet')
      }
    },
    toggleOrderedList: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleOrderedList().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        toggleSourceList(editorViewRef.current, 'ordered')
      }
    },
    insertHorizontalRule: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().setHorizontalRule().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        const selection = editorViewRef.current.state.selection.main
        editorViewRef.current.dispatch({
          changes: { from: selection.from, to: selection.to, insert: '\n---\n' },
          selection: { anchor: selection.from + 5 }
        })
      }
    },
    toggleBlockquote: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleBlockquote().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        const view = editorViewRef.current
        const sel = view.state.selection.main
        const doc = view.state.doc
        const fromLine = doc.lineAt(sel.from)
        const toLine = doc.lineAt(sel.to)
        let allQuoted = true
        for (let n = fromLine.number; n <= toLine.number; n++) {
          if (!/^\s{0,3}>\s?/.test(doc.line(n).text)) { allQuoted = false; break }
        }
        let changes: { from: number, to: number, insert: string }[] = []
        for (let n = fromLine.number; n <= toLine.number; n++) {
          const line = doc.line(n)
          const text = line.text
          const newText = allQuoted ? text.replace(/^\s{0,3}>\s?/, '') : `> ${text}`
          if (newText !== text) changes.push({ from: line.from, to: line.to, insert: newText })
        }
        if (changes.length) {
          const transaction = view.state.update({ changes })
          view.dispatch({ changes, selection: { anchor: transaction.changes.mapPos(sel.to, 1) } })
        }
      }
    },
    toggleCodeBlock: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) toggleRenderedCode(tiptap)
      else if (editorViewRef.current) toggleSourceCode(editorViewRef.current)
    },
    setLink: (url?: string) => {
      if (!canEdit()) return
      const href = url ?? (typeof window !== 'undefined' ? window.prompt('Enter URL', 'https://') || '' : '')
      if (editorMode === 'wysiwyg' && tiptap) {
        if (href) tiptap.chain().focus().setLink({ href }).run()
        else tiptap.chain().focus().unsetLink().run()
        finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        const selection = editorViewRef.current.state.selection.main
        const selected = editorViewRef.current.state.doc.sliceString(selection.from, selection.to) || 'link text'
        const insert = href ? `[${selected}](${href})` : selected
        editorViewRef.current.dispatch({
          changes: { from: selection.from, to: selection.to, insert },
          selection: { anchor: selection.from + insert.length }
        })
      }
    },
    toggleStrike: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleStrike().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        toggleSourceMark(editorViewRef.current, '~~', 'strikethrough text')
      }
    },
    toggleTask: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleTaskList().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        const view = editorViewRef.current
        const { from, to } = view.state.selection.main
        const start = view.state.doc.lineAt(from)
        const end = view.state.doc.lineAt(to > from && view.state.doc.lineAt(to).from === to ? to - 1 : to)
        const lines = Array.from({ length: end.number - start.number + 1 }, (_, index) => view.state.doc.line(start.number + index))
        const task = /^(\s*)[-*+]\s+\[[ xX]\]\s?/
        const remove = lines.every(line => task.test(line.text))
        const changes = lines.map(line => ({
          from: line.from, to: line.to,
          insert: remove ? line.text.replace(task, '$1') : task.test(line.text) ? line.text
            : line.text.replace(/^(\s*)(?:[-*+]\s+)?(.*)$/, '$1- [ ] $2'),
        }))
        const transaction = view.state.update({ changes })
        view.dispatch({ changes, selection: { anchor: transaction.changes.mapPos(to, 1) } })
        view.focus()
      }
    },
    insertTable: (rows: number, cols: number) => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run()
      } else if (editorViewRef.current) {
        const row = '| ' + Array(cols).fill('').join(' | ') + ' |'
        const separator = '| ' + Array(cols).fill('---').join(' | ') + ' |'
        const table = '\n\n' + [row, separator, ...Array(Math.max(0, rows - 1)).fill(row)].join('\n') + '\n\n'
        const view = editorViewRef.current
        const { from, to } = view.state.selection.main
        view.dispatch({ changes: { from, to, insert: table }, selection: { anchor: from + table.length } })
        view.focus()
      }
    },
    toggleUnderline: () => {
      if (!canEdit()) return
      if (editorMode === 'wysiwyg' && tiptap) {
        tiptap.chain().focus().toggleUnderline().run(); finishRenderedFormat(tiptap)
      } else if (editorViewRef.current) {
        toggleSourceMark(editorViewRef.current, '++', 'underlined')
      }
    },
    getFormattingState: () => computeFormattingState(),
    onFormattingChange: (listener) => { formattingListenerRef.current = listener }
  }))


  // Parse fenced blocks through the Markdown parser, then render only this preview generation.
  const previewGeneration = useRef(0)
  const previewAbort = useRef<AbortController | null>(null)
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const invalidatePreview = useCallback(() => {
    previewGeneration.current++
    previewAbort.current?.abort()
  }, [])
  useEffect(() => { if (!active || !showPreview) previewAbort.current?.abort(); return () => {
    invalidatePreview()
    stopPreviewRestore.current()
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewTimer.current = null
  } }, [active, showPreview, invalidatePreview])
  const updatePreview = useCallback((content: string) => {
    const container = previewRef.current
    const doc = useAppStore.getState().currentDocument
    if (!container || !active || !showPreview || liveViewMode.current !== viewMode ||
        !doc || doc.id !== documentId || doc.content !== content || (doc.reloadCount ?? 0) !== reloadCount) return
    if (previewTimer.current) clearTimeout(previewTimer.current)
    previewTimer.current = null
    previewAbort.current?.abort()
    const abort = previewAbort.current = new AbortController()
    const generation = ++previewGeneration.current
    const map = renderMappedMarkdown(content, { documentId, revision: doc.revision ?? 0, generation },
      config.syntaxHighlighting, config.detectUnlabeledCodeFences)
    const ownsPreview = (element: HTMLElement) => {
      const current = useAppStore.getState().currentDocument
      return !abort.signal.aborted && generation === previewGeneration.current &&
        liveViewMode.current === viewMode && element.isConnected && current?.id === documentId &&
        (current.revision ?? 0) === map.owner.revision && (current.reloadCount ?? 0) === reloadCount
    }
    previewMap.current = map
    container.innerHTML = map.html
    previewGutter.current?.schedule()
    if (previewScrollRef.current && (!restoredPreviewScroll.current || retainedScroll.current.preview !== undefined)) {
      // A linked split follows source scrolling. An independent Preview
      // restores its own scroll position when opened again.
      const top = retainedScroll.current.preview ?? initialViewState.current?.previewScroll ?? 0
      delete retainedScroll.current.preview
      if (viewMode === 'preview' || !config.syncPreview) stopPreviewRestore.current = restoreScroll(previewScrollRef.current, container, top)
      restoredPreviewScroll.current = true
    }
    syncRef.current?.invalidate()
    const elements = Array.from(container.querySelectorAll<HTMLElement>('[data-type="mermaid"]'))
    const diagrams = Array.from(container.querySelectorAll<HTMLElement>('[data-type="dot"], [data-type="dbml"], [data-type="plantuml"]'))
    setDiagramCount(elements.length + diagrams.length)
    const plantUmlBudget = new PlantUmlBudget()
    for (const element of diagrams) {
      const chart = element.getAttribute('data-chart') ?? ''
      const isDbml = element.dataset.type === 'dbml'
      const isPlantUml = element.dataset.type === 'plantuml'
      const label = isPlantUml ? 'PlantUML' : isDbml ? 'DBML' : 'DOT'
      const renderer = isPlantUml ? plantumlRenderer : isDbml ? dbmlRenderer : dotRenderer
      const budgetError = isPlantUml ? plantUmlBudget.admit(chart) : undefined
      element.textContent = `Rendering ${label}…`
      if (isPlantUml) { const source = document.createElement('pre'); source.textContent = chart; element.append(source) }
      const owner = `${documentId}:${map.owner.revision}:${generation}`
      const rendered = budgetError
        ? Promise.reject(new Error(budgetError))
        : renderer.render(chart, owner, abort.signal)
      rendered.then(svg => {
        if (!ownsPreview(element)) return
        element.innerHTML = svg
        syncRef.current?.invalidate()
      }).catch(error => {
        if (!ownsPreview(element)) return
        const message = `${label} error: ${error instanceof Error ? error.message : String(error)}`
        showPreviewFenceFallback(element, message, chart)
        syncRef.current?.invalidate()
      })
    }
    const mathBudget = createMathBudget()
    for (const element of Array.from(container.querySelectorAll<HTMLElement>('[data-type="math"]'))) {
      const chart = element.getAttribute('data-chart') ?? ''
      element.classList.add('math-block')
      element.textContent = 'Rendering math…'
      const owner = `${documentId}:${map.owner.revision}:${generation}`
      mathRenderer.render(chart, owner, mathBudget, abort.signal).then(result => {
        if (ownsPreview(element)) {
          element.innerHTML = result.html
          abort.signal.addEventListener('abort', result.release, { once: true })
          syncRef.current?.invalidate()
        } else result.release()
      }).catch(error => {
        if (!ownsPreview(element)) return
        const message = `Math error: ${error.message}`
        showPreviewFenceFallback(element, message, chart)
        syncRef.current?.invalidate()
      })
    }
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      maxTextSize: MERMAID_INPUT_LIMIT, theme: isDark ? 'dark' : 'default' })
    requestAnimationFrame(async () => {
      for (const [index, element] of elements.entries()) {
        if (!ownsPreview(element)) return
        const chart = element.getAttribute('data-chart') ?? ''
        try {
          validateMermaidInput(chart)
          const { svg } = await mermaid.render(`preview-${generation}-${index}-${Date.now()}`, chart)
          if (!ownsPreview(element)) return
          element.innerHTML = svg
        } catch (error) {
          if (!ownsPreview(element)) return
          const message = `Mermaid error: ${String(error)}`
          showPreviewFenceFallback(element, message, chart)
        }
        syncRef.current?.invalidate()
      }
    })
  }, [isDark, config.syntaxHighlighting, config.detectUnlabeledCodeFences, config.syncPreview, active, documentId, reloadCount, showPreview, viewMode])

  useLayoutEffect(() => {
    const root = previewRef.current
    if (!active || !standalonePreview || !root) return
    const owner = root.ownerDocument
    const ownsSelection = () => {
      const state = useAppStore.getState()
      return owner.activeElement === root && liveViewMode.current === 'preview' &&
        state.currentDocument?.id === documentId && !state.windowBusy && !owner.querySelector('dialog[open]')
    }
    // WebKit's native Select All targets the body, even with Preview focused.
    // A menu command need not dispatch a keydown. Leave local drags alone.
    const selectAll = (event: Event) => {
      if (event.target !== owner.body || event.defaultPrevented || !ownsSelection()) return
      event.preventDefault()
      owner.getSelection()?.selectAllChildren(root)
    }
    // Preserve native copy for ordinary ranges. If a range crosses into app
    // chrome, copy only its intersection with the rendered document.
    const copy = (event: ClipboardEvent) => {
      if (event.defaultPrevented || !ownsSelection()) return
      const selection = owner.getSelection()
      if (!selection || selection.isCollapsed) return
      if (selection.rangeCount === 1 && root.contains(selection.anchorNode) && root.contains(selection.focusNode)) return
      event.preventDefault()
      if (selection.rangeCount !== 1) return
      const range = selection.getRangeAt(0)
      if (!range.intersectsNode(root)) return
      const forward = selection.anchorNode === range.startContainer && selection.anchorOffset === range.startOffset
      const start = root.contains(range.startContainer)
        ? [range.startContainer, range.startOffset] as const : [root, 0] as const
      const end = root.contains(range.endContainer)
        ? [range.endContainer, range.endOffset] as const : [root, root.childNodes.length] as const
      // Selection serializes rendered block breaks. Range.toString() can join
      // a heading directly to the next paragraph.
      if (forward) selection.setBaseAndExtent(...start, ...end)
      else selection.setBaseAndExtent(...end, ...start)
      if (root.contains(selection.anchorNode) && root.contains(selection.focusNode)) {
        event.clipboardData?.setData('text/plain', selection.toString())
      }
    }
    owner.addEventListener('selectstart', selectAll)
    owner.addEventListener('copy', copy)
    return () => {
      owner.removeEventListener('selectstart', selectAll)
      owner.removeEventListener('copy', copy)
    }
  }, [active, standalonePreview, documentId])

  useLayoutEffect(() => {
    const root = previewRef.current, scroller = previewScrollRef.current, overlay = previewGutterRef.current
    if (!previewLineNumbers || !root || !scroller || !overlay) return
    const gutter = observePreviewLineNumbers(root, scroller, overlay, () => {
      const current = useAppStore.getState().currentDocument
      const map = previewMap.current
      if (liveViewMode.current !== 'preview' || !current || current.id !== documentId ||
          (current.reloadCount ?? 0) !== reloadCount || !map || map.owner.documentId !== documentId ||
          map.owner.revision !== (current.revision ?? 0) || map.owner.generation !== previewGeneration.current) return
      return map
    })
    previewGutter.current = gutter
    return () => {
      gutter.dispose()
      previewGutter.current = undefined
    }
  }, [documentId, previewLineNumbers, reloadCount])

  useLayoutEffect(() => { previewGutter.current?.schedule() }, [
    currentDocument?.revision, config.renderedFontSize, config.renderedFontFamily, config.renderedLineHeight,
  ])

  const latestPreview = useRef(updatePreview)
  latestPreview.current = updatePreview
  const schedulePreview = (content: string) => {
    if (previewTimer.current) clearTimeout(previewTimer.current)
    if (content.length <= 4096) {
      latestPreview.current(content)
      return
    }
    // Coalesce expensive large previews after typing. An old diagram must
    // not finish into the visible preview while the new revision is pending.
    invalidatePreview()
    const revision = useAppStore.getState().documents.find(item => item.id === documentId)?.revision
    previewTimer.current = setTimeout(() => {
      previewTimer.current = null
      const doc = useAppStore.getState().documents.find(item => item.id === documentId)
      if (doc && doc.revision === revision && doc.content === content) latestPreview.current(content)
    }, 100)
  }
  const latestScheduledPreview = useRef(schedulePreview)
  latestScheduledPreview.current = schedulePreview

  // Initialize CodeMirror editor when entering markdown mode (lazy init)
  useEffect(() => {
    if ((!active || !showSource) && !transfer?.data.source) return
    if (editorViewRef.current) return
    console.log('[EDITOR] useEffect triggered for editor initialization')
    console.log('[EDITOR] editorRef.current:', editorRef.current)

    // Wait for DOM to be ready
    const timer = setTimeout(() => {
      if (!editorRef.current) return

    console.log('[EDITOR] Theme is dark:', isDark)
    console.log('[EDITOR] Config theme:', config.theme)

    const defaultContent = source()

    console.log('[EDITOR] Creating CodeMirror editor with content length:', defaultContent.length)

    // Create CodeMirror editor state
    const stateConfig = {
      doc: defaultContent,
      extensions: [
        markdown({ base: markdownLanguage }),
        CodeMirrorView.domEventHandlers({ beforeinput: event => cancelAutomaticReplacement(event) }),
        embeddedSourceFolds(),
        sourceGutter.current.of(lineNumbers ? sourceLineNumbers() : []),
        sourceSearchDecorations,
        highlighting.current.of(config.syntaxHighlighting ? [sourceCodeHighlighting, detectSourceCodeFences.of(config.detectUnlabeledCodeFences)] : []),
        CodeMirrorView.clipboardOutputFilter.of(() => {
          const view = editorViewRef.current
          if (!view) return ''
          const text = source(), coordinates = sourceCoordinates(text), selection = view.state.selection.main
          return text.slice(coordinates.toSource(selection.from), coordinates.toSource(selection.to))
        }),
        history(), // Enable undo/redo functionality
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        preferences.current.of([
          ...(config.wordWrap ? [CodeMirrorView.lineWrapping] : []),
          ...(config.wrapContinuation ? [wrapContinuation()] : []),
          EditorState.tabSize.of(config.tabWidth), ...(isDark ? [oneDark] : []),
        ]),
        sourceSelectionDrawing.current.of(drawSelection()),
        CodeMirrorView.updateListener.of((update) => {
          if (isSwitchingModeRef.current) return
          if (update.selectionSet) {
            lastMarkdownAnchorRef.current = update.state.selection.main.anchor
            syncRef.current?.selection()
            captureView.current()
          }
          if (update.geometryChanged) syncRef.current?.invalidate()
          if ((update.selectionSet || update.docChanged) && useAppStore.getState().currentDocument?.id === documentId) formattingListenerRef.current?.(latestFormatting.current())
          if (update.docChanged) {
            const prior = source()
            const newContent = editorText(prior) === update.startState.doc.toString() ? applyEditorChanges(prior, update.changes, sourceNewline.current) : update.state.doc.toString()
            console.log('[EDITOR] Content changed, length:', newContent.length)
            updateDocumentContent(newContent)
            latestScheduledPreview.current(newContent)
          }
        }),
        CodeMirrorView.theme({
          '&': {
            height: '100%',
            minHeight: '0',
            fontSize: 'var(--editor-font-size, 14px)', // Support zoom functionality
            fontFamily: 'var(--source-font-family, monospace)'
          },
          '.cm-content': {
            padding: '16px',
            minHeight: '100%'
          },
          '.cm-focused': {
            outline: 'none'
          },
          '.cm-editor': {
            height: '100%'
          },
          '.cm-scroller': {
            fontFamily: 'inherit',
            overflowX: 'auto'
          }
        }),
      ]
    } satisfies EditorStateConfig

    // A transferred hidden engine is hydrated before the move is acknowledged.
    let view: CodeMirrorView
    try {
      const state = transfer?.data.source
        ? restoreSourceEngine(transfer.data.source, stateConfig.extensions)
        : EditorState.create(stateConfig)
      view = new CodeMirrorView({ state, parent: editorRef.current })
    } catch (error) {
      if (transfer) { transfer.failed(error); return }
      throw error
    }

    editorViewRef.current = view
    setSourceView(view)
    console.log('[EDITOR] CodeMirror editor created successfully')

    if (transfer?.data.source) {
      lastMarkdownAnchorRef.current = view.state.selection.main.anchor
      updatePreview(defaultContent)
      return
    }

    // A fresh source engine starts at zero; retained engines keep their own selection.
    const anchor = Math.min(
      lastMarkdownAnchorRef.current,
      view.state.doc.length
    )
    try {
      view.dispatch({ selection: { anchor, head: Math.min(initialViewState.current?.sourceHead ?? anchor, view.state.doc.length) } })
      requestAnimationFrame(() => {
        if (editorViewRef.current !== view) return
        const viewportAnchor = initialSourceViewport.current
        if (viewportAnchor === undefined) view.scrollDOM.scrollTop = initialViewState.current?.sourceScroll ?? 0
        else view.dispatch({ effects: CodeMirrorView.scrollIntoView(Math.min(viewportAnchor, view.state.doc.length), { y: 'start', yMargin: 16 }) })
      })
      if (showSource) view.focus()
    } catch {}

    if (config.collapseSource) view.dispatch({ effects: findEmbeddedSource(view.state).map(range => foldEffect.of(range)) })

    // Initial preview update
    // Force equal split at mount
    if (!transfer) setSplitPos(50)
    updatePreview(defaultContent)

    }, 100) // 100ms delay to ensure DOM is ready

    return () => {
      clearTimeout(timer)
      // Keep CodeMirror view alive across mode switches to preserve selection/state
    }
  }, [source, active, showSource, documentId, currentDocument?.id, isDark, lineNumbers, config.theme, config.syntaxHighlighting, config.detectUnlabeledCodeFences, config.wordWrap, config.wrapContinuation, config.tabWidth, config.collapseSource, updatePreview, updateDocumentContent, transfer])

  useEffect(() => {
    if (!receivedSource || !active || !showSource || !sourceView || initialSourceScrollHandled.current) return
    const frame = requestAnimationFrame(() => {
      if (useAppStore.getState().currentDocument?.id !== documentId) return
      initialSourceScrollHandled.current = true
      const anchor = initialSourceViewport.current
      if (anchor === undefined) sourceView.scrollDOM.scrollTop = initialViewState.current?.sourceScroll ?? 0
      else sourceView.dispatch({ effects: CodeMirrorView.scrollIntoView(Math.min(anchor, sourceView.state.doc.length), { y: 'start', yMargin: 16 }) })
    })
    return () => cancelAnimationFrame(frame)
  }, [active, documentId, showSource, receivedSource, sourceView])

  useEffect(() => {
    editorViewRef.current?.dispatch({ effects: preferences.current.reconfigure([
      ...(config.wordWrap ? [CodeMirrorView.lineWrapping] : []), EditorState.tabSize.of(config.tabWidth), ...(isDark ? [oneDark] : []),
      ...(config.wrapContinuation ? [wrapContinuation()] : []),
    ]) })
  }, [isDark, config.wordWrap, config.wrapContinuation, config.tabWidth])

  useLayoutEffect(() => {
    // A horizontal gutter shift can leave the viewport unchanged. Refresh
    // selection geometry in the same transaction, with its original layer order.
    editorViewRef.current?.dispatch({ effects: [
      sourceGutter.current.reconfigure(lineNumbers ? sourceLineNumbers() : []),
      sourceSelectionDrawing.current.reconfigure(drawSelection()),
    ] })
  }, [lineNumbers])

  useEffect(() => {
    const enabled = config.syntaxHighlighting
    const detectUnlabeledCodeFences = config.detectUnlabeledCodeFences
    editorViewRef.current?.dispatch({ effects: highlighting.current.reconfigure(enabled ? [sourceCodeHighlighting, detectSourceCodeFences.of(detectUnlabeledCodeFences)] : []) })
    if (tiptap && !tiptap.isDestroyed) {
      updateRenderedHighlightSettings(tiptap, { enabled, detectUnlabeledCodeFences })
    }
  }, [config.syntaxHighlighting, config.detectUnlabeledCodeFences, tiptap])

  useEffect(() => {
    const view = editorViewRef.current
    if (!view) return
    if (config.collapseSource) view.dispatch({ effects: findEmbeddedSource(view.state).map(range => foldEffect.of(range)) })
    else unfoldAll(view)
  }, [config.collapseSource])

  const standalonePreviewRevision = standalonePreview ? currentDocument?.revision : undefined
  useEffect(() => {
    if (!active || !showPreview) return
    const frame = requestAnimationFrame(() => updatePreview(source()))
    return () => cancelAnimationFrame(frame)
  }, [active, showPreview, source, standalonePreviewRevision, updatePreview])

  // Update CodeMirror content only when switching docs (not on every keystroke from WYSIWYG)
  useEffect(() => {
    if (!showSource || !active) return
    if (editorViewRef.current && currentDocument) {
      const view = editorViewRef.current
      const oldDoc = view.state.doc.toString()
      if (oldDoc !== editorText(currentDocument.content || '')) {
        isSwitchingModeRef.current = true
        const prevAnchor = lastMarkdownAnchorRef.current
        const newLen = (currentDocument.content || '').length
        synchronizeSource(view, currentDocument.content || '', Math.min(prevAnchor, newLen), config.collapseSource)
        view.focus()
        lastMarkdownAnchorRef.current = Math.min(prevAnchor, newLen)
        updatePreview(currentDocument.content || '')
        queueMicrotask(() => { isSwitchingModeRef.current = false })
      }
    }
  }, [active, showSource, currentDocument, updatePreview, config.collapseSource])

  useEffect(() => () => {
    editorViewRef.current?.destroy()
    editorViewRef.current = null
  }, [])

  // Persist view state separately from content/revision/history. The ID remains captured.
  useEffect(() => {
    if (!documentId || !active) return
    let frame = 0
    const save = () => {
      frame = 0
      const state = useAppStore.getState()
      if (state.currentDocument?.id !== documentId) return
      const patch: NonNullable<import('../store/useAppStore').Document['viewState']> = {}
      let sourceViewportAnchor: number | undefined
      if (sourceView && showSource) {
        const box = sourceView.scrollDOM.getBoundingClientRect()
        const y = box.top + 16
        // A single logical line can occupy several screens with word wrap on.
        // Anchor the visible visual row rather than the start of its line.
        const row = box.height > 0 && typeof sourceView.root.elementFromPoint === 'function' ?
          sourceView.posAtCoords({ x: Math.max(box.left, sourceView.contentDOM.getBoundingClientRect().left) + 20, y }) : null
        sourceViewportAnchor = row ?? sourceView.lineBlockAtHeight(Math.max(0, y - sourceView.documentTop)).from
        Object.assign(patch, {
          sourceAnchor: sourceView.state.selection.main.anchor, sourceHead: sourceView.state.selection.main.head,
          sourceScroll: sourceView.scrollDOM.scrollTop,
        })
      }
      if (showPreview) patch.previewScroll = previewScrollRef.current?.scrollTop ?? 0
      if (tiptap && !tiptap.isDestroyed && viewMode === 'wysiwyg') Object.assign(patch, { renderedAnchor: tiptap.state.selection.anchor, renderedHead: tiptap.state.selection.head, renderedScroll: wysiwygContainerRef.current?.scrollTop ?? 0 })
      state.rememberView(documentId, patch, sourceViewportAnchor)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(save) }
    captureView.current = schedule
    const unregisterCapture = registerActiveViewCapture(documentId, () => {
      cancelAnimationFrame(frame)
      save()
    })
    sourceView?.scrollDOM.addEventListener('scroll', schedule)
    sourceView?.dom.addEventListener('keyup', schedule)
    sourceView?.dom.addEventListener('pointerup', schedule)
    const wys = wysiwygContainerRef.current, preview = previewScrollRef.current
    wys?.addEventListener('scroll', schedule); preview?.addEventListener('scroll', schedule)
    tiptap?.on('selectionUpdate', schedule)
    document.addEventListener('selectionchange', schedule)
    return () => {
      unregisterCapture()
      cancelAnimationFrame(frame)
      if (captureView.current === schedule) captureView.current = () => {}
      sourceView?.scrollDOM.removeEventListener('scroll', schedule); sourceView?.dom.removeEventListener('keyup', schedule); sourceView?.dom.removeEventListener('pointerup', schedule)
      wys?.removeEventListener('scroll', schedule); preview?.removeEventListener('scroll', schedule)
      tiptap?.off('selectionUpdate', schedule); document.removeEventListener('selectionchange', schedule)
    }
  }, [sourceView, tiptap, active, documentId, showSource, showPreview, viewMode])

  // Attach after actual lazy engine creation; each active session owns all jobs/listeners.
  useEffect(() => {
    if (!sourceView || !active || viewMode !== 'markdown' || !config.syncPreview || !previewRef.current || !previewScrollRef.current) return
    const controller = synchronizePreview({ view: sourceView, root: previewRef.current, scroller: previewScrollRef.current,
      getMap: () => previewMap.current, getSource: source,
      valid: map => {
        const state = useAppStore.getState(), doc = state.documents.find(item => item.id === documentId)
        return state.currentDocument?.id === documentId && map === previewMap.current && map.owner.documentId === documentId && map.owner.revision === (doc?.revision ?? 0)
      },
    })
    syncRef.current = controller
    return () => { controller.dispose(); if (syncRef.current === controller) syncRef.current = null }
  }, [sourceView, active, viewMode, config.syncPreview, documentId, source])

  if (!currentDocument) {
    return (
      <div style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'var(--bg-primary)',
        color: 'var(--text-secondary)'
      }}>
        <div style={{ textAlign: 'center' }}>
          <h2 style={{
            margin: '0 0 1rem 0',
            color: 'var(--text-primary)',
            fontWeight: 600
          }}>
            Welcome to MarkWriter
          </h2>
          <p style={{ margin: 0, fontSize: '0.95rem' }}>
            Create a new document or open an existing one to get started.
          </p>
        </div>
      </div>
    )
  }

    const isEmpty = (currentDocument?.content || '').trim().length === 0

    return (
    <div className="document-editor-session">
    {reviewSourceEdit && <div className="source-edit-resolution" role="group" aria-label="Review Markdown formatting">
      <p role="alert">This rendered edit requires Markdown formatting changes outside the edited block.</p>
      <button type="button" onClick={() => resolveSourceEdit(true)}>Apply edit and formatting changes</button>
      <button type="button" onClick={() => resolveSourceEdit(false)}>Discard rendered edit</button>
    </div>}
    <FindReplace documentId={documentId} source={currentDocument.content} view={sourceView} editor={tiptap}
      mode={editorMode} active={active && viewMode !== 'preview' && !reviewSourceEdit} open={find.open} replace={find.replace} request={find.request}
      onClose={() => { setFind(current => ({ ...current, open: false })); if (editorMode === 'markdown') sourceView?.focus(); else tiptap?.commands.focus() }}
      onSource={() => changeMode('markdown')} />
    <div
      className="editor-container"
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: viewMode === 'wysiwyg' ? 'column' : 'row',
        overflow: 'hidden',
        backgroundColor: 'var(--bg-primary)',
        position: 'relative'
      }}
      ref={containerRef}
    >
      {viewMode === 'wysiwyg' && active && !reviewSourceEdit && <TableTools editor={tiptap} />}
      <div style={{ display: viewMode === 'wysiwyg' ? 'none' : 'flex', flex: 1, minWidth: 0 }}>
          {/* Editor Pane */}
          <div style={{
            flexBasis: showPreview ? `${splitPos}%` : '100%',
            minWidth: 0,
            display: showSource ? 'flex' : 'none',
            flexDirection: 'column',
            borderRight: '1px solid var(--border-color)'
          }}>
            <div style={{
              padding: '8px 16px',
              backgroundColor: 'var(--bg-secondary)',
              borderBottom: '1px solid var(--border-color)',
              fontSize: '14px',
              fontWeight: 500,
              color: 'var(--text-primary)'
            }}>
              Markdown
              <span className="source-fold-actions">
                <button type="button" title="Collapse embedded source (⌘⌥[ / Ctrl⇧[)" onClick={() => {
                  const view = editorViewRef.current
                  if (view) view.dispatch({ effects: findEmbeddedSource(view.state).map(range => foldEffect.of(range)) })
                }}>Collapse source</button>
                <button type="button" onClick={() => { const view = editorViewRef.current; if (view) unfoldAll(view) }}>Expand source</button>
              </span>
            </div>
            <div
              ref={editorRef}
              style={{
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
                backgroundColor: 'var(--bg-primary)',
                fontSize: 'var(--editor-font-size, 14px)' // Support zoom
              }}
            />
            {isEmpty && (
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
                color: 'var(--text-secondary)'
              }}>
                <div style={{ textAlign: 'center', fontSize: '0.95rem' }}>Start editing or Open file</div>
              </div>
            )}
          </div>

          {/* Splitter */}
          {viewMode === 'markdown' && <div
            onMouseDown={() => {
              isDraggingSplit.current = true
              const container = containerRef.current
              const onMove = (ev: MouseEvent) => {
                if (!isDraggingSplit.current || !container) return
                const rect = container.getBoundingClientRect()
                const x = Math.min(Math.max(ev.clientX - rect.left, rect.width * 0.2), rect.width * 0.8)
                const pct = (x / rect.width) * 100
                setSplitPos(Math.min(Math.max(pct, 20), 80))
              }
              const onUp = () => {
                isDraggingSplit.current = false
                window.removeEventListener('mousemove', onMove)
                window.removeEventListener('mouseup', onUp)
              }
              window.addEventListener('mousemove', onMove)
              window.addEventListener('mouseup', onUp)
            }}
            style={{ width: '6px', cursor: 'col-resize', background: 'var(--bg-secondary)' }}
          />}

          {/* Preview Pane */}
          <div style={{
            flexBasis: showSource ? `${100 - splitPos}%` : '100%',
            minWidth: 0,
            display: showPreview ? 'flex' : 'none',
            flexDirection: 'column',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '8px 16px',
              backgroundColor: 'var(--bg-secondary)',
              borderBottom: '1px solid var(--border-color)',
              fontSize: '14px',
              fontWeight: 500,
              color: 'var(--text-primary)'
            }}>
              Preview {diagramCount > 0 && (
                <span style={{
                  fontSize: '12px',
                  opacity: 0.7,
                  marginLeft: '8px'
                }}>
                  ({diagramCount} diagram{diagramCount !== 1 ? 's' : ''})
                </span>
              )}
            </div>
            <div ref={previewScrollRef} className={standalonePreview
              ? previewLineNumbers ? 'standalone-preview rendered-gutter-enabled' : 'standalone-preview'
              : undefined}
              style={{
                '--rendered-number-digits': renderedGutterDigits,
                flex: 1,
                overflow: 'auto',
                backgroundColor: 'var(--bg-primary)',
                position: 'relative'
              } as React.CSSProperties}>
              {/* HTML Preview */}
              <div
                ref={previewRef}
                className="markwriter-preview" role="region" aria-label="Read-only Markdown preview" tabIndex={0}
                style={{
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--rendered-font-family, system-ui)',
                  lineHeight: 'var(--rendered-line-height, 1.6)',
                  fontSize: 'var(--preview-font-size, 16px)' // Support zoom for preview
                }}
              />
              {previewLineNumbers && <div ref={previewGutterRef} className="rendered-line-numbers" aria-hidden="true" />}
              {isEmpty && (
                <div style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'none',
                  color: 'var(--text-secondary)'
                }}>
                  <div style={{ textAlign: 'center', fontSize: '0.95rem' }}>{viewMode === 'preview' ? 'No content to preview' : 'Start editing or Open file'}</div>
                </div>
              )}
            </div>
          </div>
      </div>
        {/* WYSIWYG stays mounted to preserve editor history and NodeViews. */}
        <div style={{
          flex: 1,
          display: viewMode === 'wysiwyg' ? 'flex' : 'none',
          flexDirection: 'column',
          overflow: 'hidden'
        }}>
          <div style={{
            padding: '8px 16px',
            backgroundColor: 'var(--bg-secondary)',
            borderBottom: '1px solid var(--border-color)',
            fontSize: '14px',
            fontWeight: 500,
            color: 'var(--text-primary)'
          }}>
            WYSIWYG Editor
          </div>
          <div ref={wysiwygContainerRef} className={lineNumbers ? 'rendered-gutter-enabled' : undefined}
            onPointerDownCapture={respectRenderedInput} onWheelCapture={respectRenderedInput}
            onKeyDownCapture={respectRenderedInput} onTouchStartCapture={respectRenderedInput}
            style={{ '--rendered-number-digits': renderedGutterDigits, position: 'relative', flex: 1, overflow: 'auto', backgroundColor: 'var(--bg-primary)' } as React.CSSProperties}>
            <EditorContent editor={tiptap} />
            {lineNumbers && <div ref={renderedGutterRef} className="rendered-line-numbers" aria-hidden="true" />}
            {isEmpty && (
              <div style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
                color: 'var(--text-secondary)'
              }}>
                <div style={{ textAlign: 'center', fontSize: '0.95rem' }}>Start editing or Open file</div>
              </div>
            )}
          </div>
        </div>


    </div></div>
  )
})

DocumentEditor.displayName = 'DocumentEditor'

// Both editing engines and their undo histories belong to one document.
export const EditorView = forwardRef<EditorViewRef, EditorViewProps>((props, ref) => {
  const documents = useAppStore(state => state.documents)
  const id = useAppStore(state => state.currentDocument?.id)
  if (!documents.length) return <DocumentEditor active ref={ref} {...props} />
  return <>{documents.map(doc => <div key={doc.id} data-active={doc.id === id} data-document-id={doc.id} hidden={doc.id !== id}
    style={{ display: doc.id === id ? 'flex' : 'none', flex: 1, minHeight: 0 }}>
    <DocumentEditor key={doc.reloadCount ?? 0} reloadCount={doc.reloadCount} documentId={doc.id} active={doc.id === id} ref={doc.id === id ? ref : undefined} {...props} />
  </div>)}</>
})
EditorView.displayName = 'EditorView'
