import React, { useState, useEffect, useRef } from 'react'
import { useAppStore, useTheme, blockedBySourceEdit, openDocumentWithDialog, saveWithDialog, withDocumentDialog } from '../store/useAppStore'
import { save } from '@tauri-apps/plugin-dialog'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { acceptsNativeCommand } from '../lib/nativeCommands'
import { EditorViewRef, EditorMode } from './EditorView'
import './MenuBar.css'
import { mermaidErdTemplate, dotTemplate, mathTemplate } from '../lib/templates'
import { editorIsComposing } from '../lib/editorComposition'
import { captureComparison, type ComparisonSnapshot } from '../lib/markdownComparison'
import { MarkdownComparison } from './MarkdownComparison'
import { SettingsDialog } from './SettingsDialog'
import { AboutDialog } from './AboutDialog'
import { HelpDialog } from './HelpDialog'
import { PreviewSetup } from './PreviewSetup'
import { version as buildVersion } from '../../package.json'
import { SampleDownloadPanel, useSampleDownload } from './SampleDownload'
import { UpdateDialog } from './UpdateDialog'
import { updateInterval, useUpdateChecks, type AutomaticUpdateCheck, type AvailableUpdate, type UpdateCheckResult } from '../lib/useUpdateChecks'
import { updateNow } from '../lib/updateClock'
import { saveUpdateChoice } from '../lib/persistence'
import type { UpdateChoiceAction } from '../lib/preferences'
import { SqlImportDialog } from './SqlImportDialog'
import { convertSqlInWorker } from '../lib/sqlDdlClient'
import type { SqlDialect } from '../lib/sqlDdl'
import { dbmlRenderer } from '../lib/dbmlRenderer'
import { dialogFolderOptions } from '../lib/dialogFolders'
import { closeEditorWindow, createEditorWindow, focusEditorWindow, requestAppQuit } from '../lib/windowWorkspace'
import { WindowPicker } from './WindowPicker'
const viewChoices = [
  ['source', 'Source'],
  ['markdown', 'Split'],
  ['preview', 'Preview'],
  ['wysiwyg', 'WYSIWYG'],
] as const
const updateDiscovery = {
  manual: () => isTauri()
    ? invoke<UpdateCheckResult>('check_updates')
    : Promise.resolve<UpdateCheckResult>({ kind: 'unsupported', reason: 'Open the desktop app to check for updates.' }),
  automatic: (reminder?: number) => invoke<AutomaticUpdateCheck>('check_automatic_updates', { reminder }),
  claimNotice: (scan: number, version: string) => invoke<boolean>('claim_update_notice', { scan, version }),
}
const openUpdateLink = (version: string, url: string) => invoke<void>('open_update_link', { version, url })
const rememberUpdateChoice = (update: AvailableUpdate, action: UpdateChoiceAction) => saveUpdateChoice(update.version,
  action === 'skip' ? { kind: 'skip' } : { kind: 'remind', until: updateNow() + updateInterval })


interface MenuBarProps {
  editorMode?: EditorMode
  editorViewRef?: React.RefObject<EditorViewRef>
  openButtonRef?: React.RefObject<HTMLButtonElement>
  lineNumbers?: boolean
  onToggleLineNumbers?: () => void
}

export const MenuBar: React.FC<MenuBarProps> = ({
  editorViewRef, openButtonRef, editorMode = 'wysiwyg', lineNumbers = true, onToggleLineNumbers,
}) => {
  const {
    currentDocument,
    config,
    updateConfig,
    createNewDocument,
    saveDocument,
    exportDocument,
    pendingClose,
    pendingDiskReload,
    windowBusy,
  } = useAppStore()
  const sourceFont = editorMode === 'source' || editorMode === 'markdown'
  const fontSizeKey = sourceFont ? 'fontSize' : 'renderedFontSize'
  const defaultTextSize = sourceFont ? 14 : 16

  const { theme, setTheme } = useTheme()
  const [activeMenu, setActiveMenu] = useState<string | null>(null)
  const [fullscreen, setFullscreen] = useState<boolean>()
  const windowActionPending = useRef(false)
  useEffect(() => {
    if (!activeMenu) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopPropagation()
      const trigger = document.querySelector<HTMLButtonElement>('.menu-bar .menu-trigger.active')
      setActiveMenu(null); trigger?.focus()
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [activeMenu])

  const [comparison, setComparison] = useState<ComparisonSnapshot | null>(null)
  const viewTrigger = useRef<HTMLButtonElement>(null)
  const openComparison = () => {
    setActiveMenu(null)
    const doc = useAppStore.getState().currentDocument
    if (!doc || blockedBySourceEdit(doc.id)) return
    if (editorIsComposing(doc.id)) {
      useAppStore.getState().setError('Finish entering text before comparing Markdown.')
      return
    }
    setComparison(captureComparison(doc))
  }
  const [helpOpen, setHelpOpen] = useState(false)
  const [previewSetupOpen, setPreviewSetupOpen] = useState(false)
  const samples = useSampleDownload()
  const [updatesOpen, setUpdatesOpen] = useState<true | AvailableUpdate | null>(null)
  const { check, notice, markSeen, dismissNotice } = useUpdateChecks(isTauri() && config.automaticUpdateChecks, updateDiscovery)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [windowsOpen, setWindowsOpen] = useState(false)
  const helpRef = useRef<HTMLButtonElement>(null)
  const updateNoticeRef = useRef<HTMLDivElement>(null)
  const focusAfterUpdate = () => {
    if (currentDocument && editorViewRef?.current) editorViewRef.current.focus()
    else (openButtonRef?.current ?? helpRef.current)?.focus({ preventScroll: true })
  }
  const dismissUpdateNotice = () => {
    if (updateNoticeRef.current?.contains(document.activeElement)) focusAfterUpdate()
    dismissNotice()
  }
  const [sqlTarget, setSqlTarget] = useState<ReturnType<typeof clipboardTarget>>(null)
  const ownerEpoch = useRef(0)
  const nativeMac = isTauri() && navigator.userAgent.includes('Mac')
  const nativeLinux = isTauri() && navigator.userAgent.includes('Linux')
  const canEdit = !!currentDocument && editorMode !== 'preview'
  const menuIdentity = useRef({ key: '', generation: 0 })
  const modal = !!comparison || windowBusy || windowsOpen || helpOpen || previewSetupOpen || aboutOpen || settingsOpen || !!updatesOpen || !!sqlTarget || !!pendingClose || !!pendingDiskReload
  const identityKey = JSON.stringify([currentDocument?.id,currentDocument?.revision,editorMode,modal,config.syntaxHighlighting,lineNumbers,theme])
  if (menuIdentity.current.key !== identityKey) menuIdentity.current = { key: identityKey, generation: menuIdentity.current.generation + 1 }
  const generation = menuIdentity.current.generation
  useEffect(() => {
    if (!isTauri() || nativeMac || activeMenu !== 'window') return
    let active = true
    const readState = () => {
      void getCurrentWindow().isFullscreen().then(value => { if (active) setFullscreen(value) })
        .catch(error => { if (active) useAppStore.getState().setError(String(error)) })
    }
    readState()
    // The webview resizes when the window manager changes fullscreen state.
    window.addEventListener('resize', readState)
    return () => { active = false; window.removeEventListener('resize', readState) }
  }, [activeMenu, nativeMac])
  const renderedOwner = useRef(currentDocument)
  renderedOwner.current = currentDocument
  useEffect(() => useAppStore.subscribe((state, previous) => {
    if (state.currentDocument?.id !== previous.currentDocument?.id || state.currentDocument?.revision !== previous.currentDocument?.revision || state.currentDocument?.mode !== previous.currentDocument?.mode || state.pendingClose !== previous.pendingClose || state.pendingDiskReload !== previous.pendingDiskReload || state.windowBusy !== previous.windowBusy) {
      ownerEpoch.current++
      menuIdentity.current = { key: '', generation: menuIdentity.current.generation + 1 }
    }
  }), [])


  // File menu handlers
  const handleNew = async () => {
    setActiveMenu(null)
    console.log('[DEBUG] handleNew called')
    try {
      console.log('[MENU] Creating new document...')
      await createNewDocument()
      console.log('[MENU] Created new document successfully')
    } catch (error) {
      console.error('[MENU] Failed to create new document:', error)
      alert(`Failed to create new document: ${error}`)
    }
  }

  const handleOpen = async () => {
    setActiveMenu(null)
    console.log('[DEBUG] handleOpen called')
    try {
      await openDocumentWithDialog()
    } catch (error) {
      console.error('[MENU] Failed to open file:', error)
      alert(`Failed to open file: ${error}`)
    }
  }

  const handleSave = async () => {
    setActiveMenu(null)
    console.log('[DEBUG] handleSave called')
    try {
      if (currentDocument?.path) {
        console.log('[MENU] Saving document to:', currentDocument.path)
        await saveDocument(currentDocument.id)
        console.log('[MENU] Document saved successfully')
      } else {
        console.log('[MENU] No path available, using Save As')
        await handleSaveAs()
      }
    } catch (error) {
      console.error('[MENU] Failed to save document:', error)
      alert(`Failed to save document: ${error}`)
    }
  }

  const handleSaveAs = async () => {
    setActiveMenu(null)
    const snapshot = currentDocument
    if (!snapshot) return
    console.log('[DEBUG] handleSaveAs called')
    try {
      await saveWithDialog(snapshot, true)
    } catch (error) {
      console.error('[MENU] Failed to save file:', error)
      alert(`Failed to save file: ${error}`)
    }
  }

  const handleExportHTML = async () => {
    setActiveMenu(null)
    const snapshot = currentDocument
    if (!snapshot) return
    console.log('[DEBUG] handleExportHTML called')
    try {
      await withDocumentDialog(async () => {
        const folder = useAppStore.getState().config.defaultHtmlExportFolder
        const selected = await save({
          filters: [{ name: 'HTML', extensions: ['html'] }],
          ...(folder ? await dialogFolderOptions(folder) : {}),
        })
        if (selected) await exportDocument(selected, 'html', snapshot)
      })
    } catch (error) {
      console.error('[MENU] Failed to export file:', error)
      alert(`Failed to export file: ${error}`)
    }
  }

  const handleNewWindow = () => { setActiveMenu(null); void createEditorWindow() }
  const handleCloseWindow = () => { setActiveMenu(null); void closeEditorWindow() }
  const handleWindowList = () => { setActiveMenu(null); setWindowsOpen(true) }
  const handleQuit = () => { setActiveMenu(null); void requestAppQuit() }

  // Edit menu handlers - CodeMirror 6 integration
  const handleUndo = () => {
    if (!canEdit) return
    if (editorViewRef?.current) {
      try {
        editorViewRef.current.undo()
        console.log('[MENU] Executed undo')
      } catch (error) {
        console.error('[MENU] Undo failed:', error)
      }
    } else {
      console.warn('[MENU] Editor reference not available for undo')
    }
    setActiveMenu(null)
  }

  const handleRedo = () => {
    if (!canEdit) return
    if (editorViewRef?.current) {
      try {
        editorViewRef.current.redo()
        console.log('[MENU] Executed redo')
      } catch (error) {
        console.error('[MENU] Redo failed:', error)
      }
    } else {
      console.warn('[MENU] Editor reference not available for redo')
    }
    setActiveMenu(null)
  }

  // Clipboard permission/OS work may finish after navigation or another edit.
  // A cancelled Cut still copies text, but must never delete a newer selection.
  const clipboardTarget = () => {
    const editor = editorViewRef?.current, document = useAppStore.getState().currentDocument
    const selection = editor?.getSelectionIdentity()
    if (!editor || !document || selection == null) return null
    const revision = document.revision ?? 0, epoch = ownerEpoch.current
    return { editor, valid: () => {
      const current = useAppStore.getState().currentDocument
      const activeSelection = editorViewRef?.current?.getSelectionIdentity()
      return !useAppStore.getState().windowBusy && epoch === ownerEpoch.current && current?.id === document.id && (current.revision ?? 0) === revision &&
        activeSelection?.editor === selection.editor && activeSelection.selection === selection.selection
    } }
  }

  const handleSqlImport = () => {
    setActiveMenu(null)
    const target = clipboardTarget()
    if (!target) return
    setSqlTarget(target)
  }

  const loadSqlImport = async (dialect: SqlDialect, signal: AbortSignal) => {
    if (!sqlTarget?.valid()) throw new Error('The destination changed. Reopen SQL import.')
    let source: string | null
    try { source = await invoke<string | null>('pick_sql_source') }
    catch (error) { throw new Error(String(error)) }
    if (signal.aborted || source === null) return null
    if (!sqlTarget.valid()) throw new Error('The destination changed. Reopen SQL import.')
    return convertSqlInWorker(source, dialect, signal)
  }

  const appendSqlImport = async (dbml: string, signal: AbortSignal) => {
    if (!sqlTarget?.valid()) throw new Error('The destination changed. Reopen SQL import.')
    await dbmlRenderer.render(dbml, 'sql-import-review', signal)
    if (signal.aborted) return
    if (!sqlTarget.valid()) throw new Error('The destination changed. Reopen SQL import.')
    const editor = editorViewRef?.current
    if (!editor) throw new Error('The destination editor is unavailable.')
    editor.appendDbml(dbml)
  }

  const handleCut = async () => {
    setActiveMenu(null)
    const target = clipboardTarget()
    if (target) {
      try {
        const selection = target.editor.getSelection()
        if (selection) {
          await navigator.clipboard.writeText(selection)
          if (!target.valid()) return
          target.editor.insertText('') // Replace only the captured, still-current selection.
          console.log('[MENU] Cut selection to clipboard')
        }
      } catch (error) {
        console.error('[MENU] Cut failed:', error)
      }
    }
  }

  const handleCopy = async () => {
    setActiveMenu(null)
    if (editorViewRef?.current) {
      try {
        const selection = editorViewRef.current.getSelection()
        if (selection) {
          await navigator.clipboard.writeText(selection)
          console.log('[MENU] Copied selection to clipboard')
        }
      } catch (error) {
        console.error('[MENU] Copy failed:', error)
      }
    }
  }

  const handlePaste = async () => {
    setActiveMenu(null)
    const target = clipboardTarget()
    if (target) {
      try {
        const text = await navigator.clipboard.readText()
        if (!target.valid()) return
        target.editor.insertText(text)
        console.log('[MENU] Pasted from clipboard')
      } catch (error) {
        console.error('[MENU] Paste failed:', error)
      }
    }
  }

  const handleSelectAll = () => {
    if (editorViewRef?.current) {
      try {
        editorViewRef.current.selectAll()
        console.log('[MENU] Selected all text')
      } catch (error) {
        console.error('[MENU] Select All failed:', error)
      }
    }
    setActiveMenu(null)
  }

  const handleFind = (replace = false) => {
    if (!canEdit) return
    editorViewRef?.current?.openFind(replace)
    setActiveMenu(null)
  }
  useEffect(() => {
    const search = (event: KeyboardEvent) => {
      if (nativeMac || !canEdit || useAppStore.getState().windowBusy || document.querySelector('dialog[open]')) return
      const mac = navigator.userAgent.includes('Mac')
      const mod = mac ? event.metaKey : event.ctrlKey
      if (!currentDocument || !mod) return
      const key = event.key.toLowerCase()
      if (key === 'f' || (mac ? key === 'h' && event.shiftKey : key === 'h')) {
        event.preventDefault(); event.stopPropagation()
        editorViewRef?.current?.openFind(key === 'h')
      }
    }
    document.addEventListener('keydown', search, true)
    return () => document.removeEventListener('keydown', search, true)
  }, [canEdit, currentDocument, editorViewRef, nativeMac])

  // View menu handlers
  const handleZoomIn = () => { updateConfig({ [fontSizeKey]: Math.min(config[fontSizeKey] + 2, 32) }); setActiveMenu(null) }
  const handleZoomOut = () => { updateConfig({ [fontSizeKey]: Math.max(config[fontSizeKey] - 2, 10) }); setActiveMenu(null) }
  const handleActualSize = () => { updateConfig({ [fontSizeKey]: defaultTextSize }); setActiveMenu(null) }
  const handleAbout = () => { setAboutOpen(true); setActiveMenu(null) }
  const canToggleLineNumbers = !!currentDocument && !modal && !!onToggleLineNumbers
  const handleLineNumbers = () => {
    if (!canToggleLineNumbers) return
    onToggleLineNumbers?.()
    setActiveMenu(null)
    if (!nativeMac) editorViewRef?.current?.focus()
  }

  const handleViewMode = (mode: EditorMode) => {
    if (currentDocument && !modal) {
      // Invalidate work captured before the requested presentation change.
      ownerEpoch.current++
      editorViewRef?.current?.setMode(mode)
    }
    setActiveMenu(null)
  }

  const handleWindowAction = async (action: 'minimize' | 'maximize' | 'fullscreen', restoreFocus: boolean) => {
    if (!isTauri() || nativeMac || modal || windowActionPending.current) return
    windowActionPending.current = true
    setActiveMenu(null)
    if (restoreFocus) {
      if (currentDocument) editorViewRef?.current?.focus()
      else openButtonRef?.current?.focus({ preventScroll: true })
    }
    const desktop = getCurrentWindow()
    try {
      if (action === 'minimize') await desktop.minimize()
      else if (action === 'maximize') await desktop.toggleMaximize()
      else await desktop.setFullscreen(!await desktop.isFullscreen())
    } catch (error) {
      useAppStore.getState().setError(String(error))
    } finally { windowActionPending.current = false }
  }

  const toggleMenu = (menuName: string) => {
    setActiveMenu(activeMenu === menuName ? null : menuName)
  }

  const closeMenus = () => setActiveMenu(null)

  // Keyboard shortcut handling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (useAppStore.getState().windowBusy || document.querySelector('dialog[open]') || e.defaultPrevented) return
      if (nativeMac) return
      if (isTauri() && e.key === 'F11' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        if (!e.repeat) void handleWindowAction('fullscreen', false)
        return
      }
      const isMac = navigator.userAgent.includes('Mac')
      const modKey = isMac ? e.metaKey : e.ctrlKey

      if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault(); e.stopPropagation()
        const state = useAppStore.getState(), docs = state.documents
        if (!docs.length) return
        const index = docs.findIndex(doc => doc.id === state.currentDocument?.id)
        state.activateDocument(docs[(index + (e.shiftKey ? -1 : 1) + docs.length) % docs.length].id)
        return
      }
      const target = e.target as HTMLElement
      if (target?.closest('input, textarea, select') || (editorMode !== 'preview' && target?.closest('.markwriter-preview'))) {
        // The math source field edits the active document. Save must work while
        // it owns focus; other form fields retain their ordinary input shortcuts.
        const owner = target.closest<HTMLElement>('[data-active="true"]')
        if (!e.isComposing && modKey && e.key.toLowerCase() === 's' && target.closest('.math-source-editor') && owner?.dataset.documentId === currentDocument?.id) {
          e.preventDefault(); e.stopPropagation()
          if (e.shiftKey) void handleSaveAs(); else void handleSave()
        }
        return
      }
      if (modKey) {
        let shouldPrevent = false
        let actionToExecute: (() => void) | null = null

        switch (e.key) {
          case ',':
            shouldPrevent = true
            actionToExecute = () => setSettingsOpen(true)
            break
          case 'W':
            if (e.shiftKey && isTauri()) { shouldPrevent = true; actionToExecute = handleCloseWindow }
            break
          case 'w':
            shouldPrevent = true
            actionToExecute = () => { if (currentDocument) void useAppStore.getState().closeDocument(currentDocument.id) }
            break
          case 'Tab': {
            shouldPrevent = true
            actionToExecute = () => {
              const state = useAppStore.getState(), docs = state.documents
              if (!docs.length) return
              const i = docs.findIndex(doc => doc.id === state.currentDocument?.id)
              state.activateDocument(docs[(i + (e.shiftKey ? -1 : 1) + docs.length) % docs.length].id)
            }
            break
          }
          case 'N':
            if (e.shiftKey && isTauri()) { shouldPrevent = true; actionToExecute = handleNewWindow }
            break
          case 'n':
            shouldPrevent = true
            actionToExecute = handleNew
            break
          case 'o':
            shouldPrevent = true
            actionToExecute = handleOpen
            break
          case 's':
            shouldPrevent = true
            actionToExecute = e.shiftKey ? handleSaveAs : handleSave
            break
          case 'q':
            if (isMac) {
              shouldPrevent = true
              actionToExecute = handleQuit
            }
            break
          case 'z':
            if (e.shiftKey) {
              shouldPrevent = true
              actionToExecute = handleRedo
            } else {
              shouldPrevent = true
              actionToExecute = handleUndo
            }
            break
          case 'a':
            shouldPrevent = true
            actionToExecute = handleSelectAll
            break
          case '=':
          case '+':
            shouldPrevent = true
            actionToExecute = handleZoomIn
            break
          case '-':
            shouldPrevent = true
            actionToExecute = handleZoomOut
            break
          case '0':
            shouldPrevent = true
            actionToExecute = handleActualSize
            break
        }

        if (shouldPrevent) {
          e.preventDefault()
          e.stopPropagation()

          // Execute action
          if (actionToExecute) {
            const execute = actionToExecute
            setTimeout(() => {
              if (!useAppStore.getState().windowBusy) execute()
            }, 0)
          }
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  })

  // The backend captures this generation at the actual screen-menu click.
  // Delayed events are discarded after tab/revision/mode/modal transitions.
  const nativeActions = useRef<(action: string) => void>(() => {})
  nativeActions.current = action => {
    const field = document.activeElement?.closest('input, textarea, select')
    if (field && ['undo','redo'].includes(action)) { document.execCommand(action); return }
    const actions: Record<string, () => void> = {
      new: () => { void handleNew() }, open: () => { void handleOpen() },
      'new-window': handleNewWindow, 'close-window': handleCloseWindow, 'window-list': handleWindowList,
      save: () => { void handleSave() }, 'save-as': () => { void handleSaveAs() },
      'save-all': () => { void useAppStore.getState().saveAll() },
      'close-tab': () => { if (currentDocument) void useAppStore.getState().closeDocument(currentDocument.id) },
      export: () => { void handleExportHTML() }, quit: () => { void handleQuit() },
      undo: handleUndo, redo: handleRedo, find: () => handleFind(), replace: () => handleFind(true),
      updates: () => setUpdatesOpen(true), settings: () => setSettingsOpen(true), about: handleAbout, help: () => setHelpOpen(true),
      'download-samples': () => { void samples.start() },
      source: () => handleViewMode('source'), markdown: () => handleViewMode('markdown'),
      preview: () => handleViewMode('preview'), wysiwyg: () => handleViewMode('wysiwyg'),
      'line-numbers': handleLineNumbers,
      'compare-markdown': openComparison, 'import-sql': handleSqlImport,
      erd: () => editorViewRef?.current?.insertMarkdown(mermaidErdTemplate),
      dot: () => editorViewRef?.current?.insertMarkdown(dotTemplate), math: () => editorViewRef?.current?.insertMarkdown(mathTemplate),
      highlighting: () => updateConfig({ syntaxHighlighting: !config.syntaxHighlighting }),
      'theme-system': () => setTheme('system'), 'theme-light': () => setTheme('light'), 'theme-dark': () => setTheme('dark'),
      'zoom-in': handleZoomIn, 'zoom-out': handleZoomOut, 'actual-size': handleActualSize,
    }
    actions[action]?.()
  }
  useEffect(() => {
    if (!nativeMac) return
    let disposed = false
    let stop: (() => void) | undefined
    const target = getCurrentWindow().label ?? 'main'
    void listen<{action: string; generation: number}>('native-command', event => {
      if (useAppStore.getState().windowBusy) return
      const fieldEdit = ['undo','redo'].includes(event.payload.action) && !!document.activeElement?.closest('input,textarea')
      const current = useAppStore.getState().currentDocument
      const owner = renderedOwner.current
      if (current?.id !== owner?.id || current?.revision !== owner?.revision) return
      if (!acceptsNativeCommand(event.payload, menuIdentity.current.generation, !fieldEdit &&
        (!!useAppStore.getState().pendingDiskReload || !!document.querySelector('dialog[open]')))) return
      nativeActions.current(event.payload.action)
    }, { target }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten }).catch(error => useAppStore.getState().setError(String(error)))
    return () => { disposed = true; stop?.() }
  }, [nativeMac])
  useEffect(() => {
    if (!isTauri()) return
    void invoke('sync_native_menu', { state: { generation, ready: true, hasDocument: !!currentDocument, modal,
      viewMode: editorMode, highlighting: config.syntaxHighlighting, lineNumbers, theme, title: currentDocument?.title || 'MarkWriter' } })
      .catch(error => useAppStore.getState().setError(String(error)))
  }, [generation, currentDocument, modal, editorMode, config.syntaxHighlighting, lineNumbers, theme])

  const menuBar = (
    <div className={nativeMac ? 'native-menu-host' : 'menu-bar'}>
      {comparison && <MarkdownComparison snapshot={comparison} defaults={config} onClose={() => setComparison(null)}
        fallbackFocus={() => { if (viewTrigger.current) viewTrigger.current.focus(); else focusAfterUpdate() }} />}
      {sqlTarget && <SqlImportDialog onSelectFile={loadSqlImport} onInsert={appendSqlImport} onClose={() => setSqlTarget(null)} />}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      {windowsOpen && <WindowPicker onClose={() => setWindowsOpen(false)} onChoose={label => {
        setWindowsOpen(false)
        if (label) void focusEditorWindow(label)
      }} />}
      {!nativeMac && <>
      {/* File Menu */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${activeMenu === 'file' ? 'active' : ''}`}
          onClick={() => toggleMenu('file')}
        >
          File
        </button>
        {activeMenu === 'file' && (
          <div className="menu-dropdown">
            <button className="menu-option" onClick={handleNew}>
              <span>New</span>
              <span className="shortcut">⌘N</span>
            </button>
            <button className="menu-option" onClick={handleOpen}>
              <span>Open...</span>
              <span className="shortcut">⌘O</span>
            </button>
            <div className="menu-separator" />
            <button
              className="menu-option"
              onClick={handleSave}
              disabled={!currentDocument}
            >
              <span>Save</span>
              <span className="shortcut">⌘S</span>
            </button>
            <button
              className="menu-option"
              onClick={handleSaveAs}
              disabled={!currentDocument}
            >
              <span>Save As...</span>
              <span className="shortcut">⇧⌘S</span>
            </button>
            <button className="menu-option" onClick={() => { void useAppStore.getState().saveAll(); closeMenus() }}>Save All</button>
            <button className="menu-option" disabled={!currentDocument} onClick={() => { if (currentDocument) void useAppStore.getState().closeDocument(currentDocument.id); closeMenus() }}>Close Tab</button>
            <div className="menu-separator" />
            <button
              className="menu-option"
              onClick={handleExportHTML}
              disabled={!currentDocument}
            >
              <span>Export as HTML...</span>
            </button>
            <div className="menu-separator" />
            <button className="menu-option" onClick={() => { closeMenus(); setSettingsOpen(true) }}>Settings…</button>
            <button className="menu-option" onClick={handleQuit}>
              <span>Quit</span>
              <span className="shortcut">⌘Q</span>
            </button>
          </div>
        )}
      </div>

      {/* Edit Menu */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${activeMenu === 'edit' ? 'active' : ''}`}
          onClick={() => toggleMenu('edit')}
        >
          Edit
        </button>
        {activeMenu === 'edit' && (
          <div className="menu-dropdown">
            <button
              className="menu-option"
              onClick={handleUndo}
              disabled={!canEdit}
            >
              <span>Undo</span>
              <span className="shortcut">⌘Z</span>
            </button>
            <button
              className="menu-option"
              onClick={handleRedo}
              disabled={!canEdit}
            >
              <span>Redo</span>
              <span className="shortcut">⇧⌘Z</span>
            </button>
            <div className="menu-separator" />
            <button
              className="menu-option"
              onClick={handleCut}
              disabled={!canEdit}
            >
              <span>Cut</span>
              <span className="shortcut">⌘X</span>
            </button>
            <button
              className="menu-option"
              onClick={handleCopy}
              disabled={!currentDocument}
            >
              <span>Copy</span>
              <span className="shortcut">⌘C</span>
            </button>
            <button
              className="menu-option"
              onClick={handlePaste}
              disabled={!canEdit}
            >
              <span>Paste</span>
              <span className="shortcut">⌘V</span>
            </button>
            <div className="menu-separator" />
            <button
              className="menu-option"
              onClick={handleSelectAll}
              disabled={!currentDocument}
            >
              <span>Select All</span>
              <span className="shortcut">⌘A</span>
            </button>
            <div className="menu-separator" />
            <button
              className="menu-option"
              onClick={() => handleFind()}
              disabled={!canEdit}
            >
              <span>Find...</span>
              <span className="shortcut">⌘F / Ctrl+F</span>
            </button>
            <button className="menu-option" disabled={!canEdit} onClick={() => handleFind(true)}>
              <span>Replace...</span><span className="shortcut">⌘⇧H / Ctrl+H</span>
            </button>
          </div>
        )}
      </div>

      <div className="menu-item">
        <button className={`menu-trigger ${activeMenu === 'insert' ? 'active' : ''}`} onClick={() => toggleMenu('insert')}>Insert</button>
        {activeMenu === 'insert' && <div className="menu-dropdown">
          <div className="menu-label">Diagram</div>
          <button className="menu-option" disabled={!canEdit} onClick={() => { editorViewRef?.current?.insertMarkdown(mermaidErdTemplate); closeMenus() }}>Mermaid ERD</button>
          <button className="menu-option" disabled={!canEdit} onClick={() => { editorViewRef?.current?.insertMarkdown(dotTemplate); closeMenus() }}>DOT</button>
          <button className="menu-option" disabled={!canEdit} onClick={handleSqlImport}>Import SQL DDL…</button>
          <button className="menu-option" disabled={!canEdit} onClick={() => { editorViewRef?.current?.insertMarkdown(mathTemplate); closeMenus() }}>Math block</button>
        </div>}
      </div>
      {/* View Menu */}
      <div className="menu-item">
        <button
          className={`menu-trigger ${activeMenu === 'view' ? 'active' : ''}`}
          ref={viewTrigger}
          aria-expanded={activeMenu === 'view'}
          onClick={() => toggleMenu('view')}
        >
          View
        </button>
        {activeMenu === 'view' && (
          <div className="menu-dropdown">
            {viewChoices.map(([mode, label]) => <button key={mode} className="menu-option"
              aria-pressed={!!currentDocument && editorMode === mode} disabled={!currentDocument || modal}
              onClick={() => handleViewMode(mode)}>
              <span>{label}</span><span aria-hidden="true">{currentDocument && editorMode === mode ? '✓' : ''}</span>
            </button>)}
            <div className="menu-separator" />
            <button className="menu-option" disabled={!currentDocument || modal} onClick={openComparison}>Compare with Saved Markdown…</button>
            <div className="menu-separator" />
            <button className="menu-option" role="menuitemcheckbox" aria-checked={lineNumbers}
              disabled={!canToggleLineNumbers} onClick={handleLineNumbers}>
              <span>Line Numbers</span><span aria-hidden="true">{lineNumbers ? '✓' : ''}</span>
            </button>
            <button className="menu-option" role="menuitemcheckbox" aria-checked={config.syntaxHighlighting}
              onClick={() => { updateConfig({ syntaxHighlighting: !config.syntaxHighlighting }); setActiveMenu(null) }}>
              <span>Syntax highlighting</span><span aria-hidden="true">{config.syntaxHighlighting ? '✓' : ''}</span>
            </button>
            <div className="menu-separator" />
            <div className="menu-label">Theme</div>
            {(['system', 'light', 'dark'] as const).map(value => <button key={value} className="menu-option"
              role="menuitemradio" aria-checked={theme === value}
              onClick={() => { setTheme(value); setActiveMenu(null) }}>
              <span>{value === 'system' ? 'Auto' : value === 'light' ? 'Light' : 'Dark'}</span>
              <span aria-hidden="true">{theme === value ? '✓' : ''}</span>
            </button>)}
            <div className="menu-separator" />
            <button className="menu-option" onClick={handleZoomIn}>
              <span>Zoom In</span>
              <span className="shortcut">⌘+</span>
            </button>
            <button className="menu-option" onClick={handleZoomOut}>
              <span>Zoom Out</span>
              <span className="shortcut">⌘-</span>
            </button>
            <button className="menu-option" onClick={handleActualSize}>
              <span>Actual Size</span>
              <span className="shortcut">⌘0</span>
            </button>
          </div>
        )}
      </div>

      {isTauri() && <div className="menu-item">
        <button className={`menu-trigger ${activeMenu === 'window' ? 'active' : ''}`}
          aria-expanded={activeMenu === 'window'}
          onClick={() => toggleMenu('window')}>Window</button>
        {activeMenu === 'window' && <div className="menu-dropdown">
          <button className="menu-option" onClick={handleNewWindow}>New Window</button>
          <button className="menu-option" onClick={handleCloseWindow}>Close Window</button>
          <div className="menu-separator" />
          <button className="menu-option" disabled={modal} onClick={() => void handleWindowAction('minimize', true)}>Minimize</button>
          <button className="menu-option" disabled={modal || fullscreen === true} onClick={() => void handleWindowAction('maximize', true)}>Maximize / Restore</button>
          <button className="menu-option" disabled={modal} onClick={() => void handleWindowAction('fullscreen', true)}>
            <span>{fullscreen === undefined ? 'Full Screen' : fullscreen ? 'Exit Full Screen' : 'Enter Full Screen'}</span>
            <span className="shortcut">F11</span>
          </button>
          <div className="menu-separator" />
          <button className="menu-option" onClick={handleWindowList}>Show Windows…</button>
        </div>}
      </div>}

      {/* Help Menu */}
      <div className="menu-item">
        <button
          ref={helpRef}
          className={`menu-trigger ${activeMenu === 'help' ? 'active' : ''}`}
          onClick={() => toggleMenu('help')}
        >
          Help
        </button>
        {activeMenu === 'help' && (
          <div className="menu-dropdown">
            <button className="menu-option" onClick={() => { closeMenus(); setHelpOpen(true) }}>User Guide</button>
            <button className="menu-option" onClick={() => { closeMenus(); void samples.start() }}>Download Sample Files…</button>
            {nativeLinux && <button className="menu-option" onClick={() => { closeMenus(); setPreviewSetupOpen(true) }}>Preview Setup…</button>}
            <button className="menu-option" onClick={() => { closeMenus(); setUpdatesOpen(true) }}>Check for Updates…</button>
            <button className="menu-option" onClick={handleAbout}>
              <span>About MarkWriter</span>
            </button>
          </div>
        )}
      </div>

      </>}
      {updatesOpen && <UpdateDialog check={check} initialUpdate={updatesOpen === true ? undefined : updatesOpen}
        onAvailable={markSeen} onChoice={isTauri() ? rememberUpdateChoice : undefined} openLink={openUpdateLink}
        fallbackFocus={focusAfterUpdate} onClose={() => {
          if (updatesOpen !== true) markSeen(updatesOpen)
          setUpdatesOpen(null)
        }} />}
      {helpOpen && <HelpDialog returnFocusRef={helpRef} onClose={() => { setHelpOpen(false); helpRef.current?.focus() }} />}
      {aboutOpen && <AboutDialog onClose={() => { setAboutOpen(false); helpRef.current?.focus() }} />}

      {!nativeMac && <>
      {/* Document Title Display */}
      <div className="document-title">
        {currentDocument ? (
          <>
            <span className="title">{currentDocument.title || 'Untitled'}</span>
            {currentDocument.isDirty && <span className="dirty-indicator">•</span>}
          </>
        ) : (
          <span className="no-document">No document</span>
        )}
      </div>

      {/* Click outside to close menus */}
      {activeMenu && (
        <div className="menu-overlay" onClick={closeMenus} />
      )}
      </>}
    </div>
  )
  return (
    <>
      {menuBar}
      {nativeLinux && <PreviewSetup open={previewSetupOpen} version={buildVersion}
        onOpen={() => setPreviewSetupOpen(true)} onClose={() => setPreviewSetupOpen(false)}
        fallbackFocus={() => helpRef.current?.focus()} />}
      {samples.status && <SampleDownloadPanel status={samples.status} cancel={() => void samples.cancel()} dismiss={samples.dismiss} />}
      <div ref={updateNoticeRef} className={notice ? 'update-notice' : undefined}>
        <span role="status">{notice && 'MarkWriter ' + notice.version + ' is available.'}</span>
        {notice && <>
          <button type="button" onClick={() => setUpdatesOpen(notice)}>View update</button>
          <button type="button" onClick={dismissUpdateNotice}>Dismiss</button>
        </>}
      </div>
    </>
  )
}
