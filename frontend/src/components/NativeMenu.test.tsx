import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { save } from '@tauri-apps/plugin-dialog'
import type { EditorViewRef } from './EditorView'
import { registerEditorTransfer } from '../lib/editorComposition'
import { defaultConfig } from '../lib/preferences'
import { MenuBar } from './MenuBar'
import { useAppStore, type Document } from '../store/useAppStore'

const native = vi.hoisted(() => ({ listener: undefined as undefined | ((event: { payload: { action: string, generation: number } }) => void) }))
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class { onmessage = (_value: unknown) => {} },
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: vi.fn(() => ({ label: 'main' })) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (_name, listener) => { native.listener = listener; return () => { native.listener = undefined } }) }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn().mockResolvedValue('2.5.1') }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(), open: vi.fn() }))

const originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent')
const originalShowModal = HTMLDialogElement.prototype.showModal
const originalClose = HTMLDialogElement.prototype.close
const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand')

const doc = (id: string, revision = 0): Document => ({ id, title: id, content: id, revision, isDirty: false, lastModified: new Date(0) })
const latestGeneration = () => {
  const calls = vi.mocked(invoke).mock.calls.filter(([name]) => name === 'sync_native_menu')
  return (calls.at(-1)?.[1] as { state: { generation: number } }).state.generation
}
const send = (action: string, generation = latestGeneration()) => native.listener?.({ payload: { action, generation } })

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(null)
  vi.mocked(getCurrentWindow).mockReturnValue({ label: 'main' } as ReturnType<typeof getCurrentWindow>)
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Macintosh)' })
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')) }
  Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn() })
  const a = doc('a')
  useAppStore.setState({ documents: [a], currentDocument: a, pendingClose: null, pendingDiskReload: null })
})
afterEach(() => {
  cleanup()
  if (originalUserAgent) Object.defineProperty(navigator, 'userAgent', originalUserAgent)
  else Reflect.deleteProperty(navigator, 'userAgent')
  HTMLDialogElement.prototype.showModal = originalShowModal
  HTMLDialogElement.prototype.close = originalClose
  if (originalExecCommand) Object.defineProperty(document, 'execCommand', originalExecCommand)
  else Reflect.deleteProperty(document, 'execCommand')
  vi.restoreAllMocks()
})

describe('native Mac menu dispatch', () => {
  it('updates the line numbers check and accepts commands in current Preview', async () => {
    const toggle = vi.fn()
    const { rerender } = render(<MenuBar lineNumbers onToggleLineNumbers={toggle} />)
    await act(async () => {})
    expect(invoke).toHaveBeenCalledWith('sync_native_menu', expect.objectContaining({
      state: expect.objectContaining({ lineNumbers: true }),
    }))
    const generation = latestGeneration()
    act(() => send('line-numbers', generation))
    expect(toggle).toHaveBeenCalledOnce()

    rerender(<MenuBar lineNumbers={false} onToggleLineNumbers={toggle} />)
    expect(invoke).toHaveBeenCalledWith('sync_native_menu', expect.objectContaining({
      state: expect.objectContaining({ lineNumbers: false }),
    }))
    act(() => send('line-numbers', generation))
    expect(toggle).toHaveBeenCalledOnce()
    rerender(<MenuBar editorMode="preview" lineNumbers={false} onToggleLineNumbers={toggle} />)
    expect(invoke).toHaveBeenCalledWith('sync_native_menu', expect.objectContaining({
      state: expect.objectContaining({ viewMode: 'preview', lineNumbers: false }),
    }))
    act(() => send('line-numbers'))
    expect(toggle).toHaveBeenCalledTimes(2)
  })

  it.each(['tab', 'revision'])('rejects queued actions after a %s change before React renders', async change => {
    const insert = vi.fn(), undo = vi.fn()
    const editorViewRef = { current: { insertMarkdown: insert, undo } as unknown as EditorViewRef }
    render(<MenuBar editorViewRef={editorViewRef} editorMode="markdown" />)
    await act(async () => {})
    const generation = latestGeneration()
    act(() => {
      const next = change === 'tab' ? doc('b') : doc('a', 1)
      useAppStore.setState({ documents: [next], currentDocument: next })
      send('erd', generation)
      send('undo', generation)
    })
    expect(insert).not.toHaveBeenCalled()
    expect(undo).not.toHaveBeenCalled()
    expect(useAppStore.getState().currentDocument?.content).toBe(change === 'tab' ? 'b' : 'a')
    act(() => send('erd'))
    expect(insert).toHaveBeenCalledOnce()
  })

  it('defers native comparison while the owner is composing and captures the committed text afterward', async () => {
    const owner = useAppStore.getState().currentDocument!
    let composing = true
    const unregister = registerEditorTransfer(owner.id, { isComposing: () => composing, capture: vi.fn() })
    try {
      render(<MenuBar />)
      await act(async () => {})
      act(() => send('compare-markdown'))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(useAppStore.getState().currentDocument).toBe(owner)
      expect(useAppStore.getState().error).toMatch(/Finish entering text/)
      composing = false
      act(() => useAppStore.getState().updateDocumentContent('committed text'))
      act(() => send('compare-markdown'))
      expect(screen.getByText('committed text')).toBeVisible()
    } finally { unregister() }
  })

  it('holds a read-only owner snapshot across a captured Save As, tab switch and external change', async () => {
    const original = { ...doc('first'), path: '/first.md', content: 'saved', savedContent: 'saved' }
    const other = doc('second')
    useAppStore.setState({ documents: [original, other], currentDocument: original, config: defaultConfig })
    const store = useAppStore.getState
    store().updateDocumentContent('saving')
    let finish!: () => void
    vi.mocked(invoke).mockImplementation(async command => {
      if (command === 'canonical_document_path') return '/copy.md'
      if (command === 'prepare_document_save_as') return { exists: false, token: 'prepared' }
      if (command === 'save_document_as') return new Promise(resolve => { finish = () => resolve({ path: '/copy.md' }) })
      return null
    })
    const saving = store().saveDocumentAs('/copy.md')
    await waitFor(() => expect(finish).toBeDefined())
    store().updateDocumentContent('newer')
    render(<MenuBar />)
    await act(async () => {})
    const snapshot = store().currentDocument
    act(() => send('compare-markdown'))
    expect(store().currentDocument).toBe(snapshot)
    expect(screen.getByText('saved')).toBeVisible()
    expect(screen.getByText('newer')).toBeVisible()
    act(() => store().activateDocument('second'))
    await act(async () => { finish(); await saving })
    expect(screen.getByRole('dialog', { name: /first/ })).toBeVisible()
    expect(screen.getByText('saved')).toBeVisible()
    expect(store().documents[0]).toMatchObject({ path: '/copy.md', content: 'newer', savedContent: 'saving', isDirty: true })
    fireEvent.change(screen.getByLabelText('Comparison layout'), { target: { value: 'unified' } })
    expect(screen.getAllByRole('columnheader')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    act(() => store().setCurrentDocument({ ...store().documents[0], diskIssue: 'changed', diskContent: 'outside' }))
    act(() => send('compare-markdown'))
    expect(screen.getByText('saving')).toBeVisible()
    expect(screen.getByText(/file changed on disk/)).toBeVisible()
    expect(screen.queryByText('outside')).toBeNull()
    expect(screen.getByLabelText('Comparison layout')).toHaveValue('split')
  })

  it('allows Undo in a modal input while blocking document insertion', async () => {
    const insert = vi.fn()
    render(<MenuBar editorViewRef={{ current: { insertMarkdown: insert } as unknown as EditorViewRef }} />)
    await act(async () => {})
    act(() => send('settings'))
    const input = screen.getByLabelText('Source font')
    input.focus()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    act(() => { send('undo'); send('erd') })
    expect(document.execCommand).toHaveBeenCalledWith('undo')
    expect(insert).not.toHaveBeenCalled()
  })

  it('invalidates native clipboard and editing command generations across reload confirmation', async () => {
    const insert = vi.fn()
    render(<MenuBar editorViewRef={{ current: { insertMarkdown: insert } as unknown as EditorViewRef }} editorMode="markdown" />)
    await act(async () => {})
    const oldGeneration = latestGeneration()
    act(() => {
      useAppStore.setState({ pendingDiskReload: { document: doc('a'), loading: false } })
      send('erd', oldGeneration)
    })
    const modalGeneration = latestGeneration()
    act(() => send('erd', modalGeneration))
    act(() => {
      useAppStore.setState({ pendingDiskReload: null })
      send('erd', modalGeneration)
    })
    expect(insert).not.toHaveBeenCalled()
    act(() => send('erd'))
    expect(insert).toHaveBeenCalledOnce()
  })

  it('uses the screen menu while About and Help still open and close', async () => {
    render(<MenuBar />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'File', exact: true })).toBeNull()
    act(() => send('about'))
    expect(screen.getByRole('dialog', { name: 'About MarkWriter' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    act(() => send('help'))
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByRole('heading', { name: /help/i })).toBeVisible()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search help' }), { target: { value: 'download sample files' } })
    expect(screen.getByText(/requires an internet connection/)).toBeVisible()
    expect(invoke).not.toHaveBeenCalledWith('download_sample_files', expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reports native download progress and cancellation across a tab change without starting another request', async () => {
    const original = useAppStore.getState().currentDocument
    const other = doc('b')
    let transfer!: { id: string; progress: { onmessage: (value: unknown) => void } }
    let finish!: (outcome: unknown) => void
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === 'download_sample_files') {
        transfer = args as typeof transfer
        return new Promise(resolve => { finish = resolve })
      }
      return command === 'cancel_sample_download' ? true : null
    })
    render(<MenuBar />)
    await act(async () => {})

    act(() => send('download-samples'))
    expect(screen.getByText('Choose where to save the sample ZIP.')).toBeVisible()
    act(() => {
      transfer.progress.onmessage({ kind: 'checking' })
      transfer.progress.onmessage({ kind: 'downloading', received: 13, total: 51 })
      useAppStore.setState({ currentDocument: other, documents: [original!, other] })
    })
    expect(screen.getByRole('progressbar', { name: 'Sample download progress' })).toHaveAttribute('value', '13')
    act(() => send('download-samples'))
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === 'download_sample_files')).toHaveLength(1)

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel Download' })) })
    expect(invoke).toHaveBeenCalledWith('cancel_sample_download', { id: transfer.id })
    await act(async () => finish({ kind: 'cancelled' }))
    expect(screen.getByText('Sample download cancelled.')).toBeVisible()
    expect(useAppStore.getState().documents).toEqual([original, other])
  })

  it('retries from the Help menu after displaying a native transfer error', async () => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Linux' })
    const results = [Promise.reject('The sample download timed out. Try again.').catch(error => error),
      Promise.resolve({ kind: 'saved', destination: '/samples/MarkWriter-2.32.3-samples.zip' })]
    vi.mocked(invoke).mockImplementation(async command => {
      if (command !== 'download_sample_files') return null
      const value = await results.shift()
      if (typeof value === 'string') throw value
      return value
    })
    render(<MenuBar />)
    const start = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Help' }))
      fireEvent.click(screen.getByRole('button', { name: 'Download Sample Files…' }))
    }
    start()
    expect(await screen.findByRole('alert')).toHaveTextContent('The sample download timed out.')
    start()
    expect(await screen.findByText('/samples/MarkWriter-2.32.3-samples.zip')).toBeVisible()
  })
})

it('starts HTML Export in its own folder and retains the original document during lookup', async () => {
  const original = { ...doc('first'), path: '/owned/first.md' }
  const other = doc('second')
  const exportDocument = vi.fn()
  const previousExport = useAppStore.getState().exportDocument
  let finishLookup!: (available: boolean) => void
  vi.mocked(invoke).mockImplementation(command => command === 'is_dialog_directory_available'
    ? new Promise(resolve => { finishLookup = resolve })
    : Promise.resolve(null))
  vi.mocked(save).mockResolvedValueOnce('/exports/first.html')
  useAppStore.setState({ documents: [original, other], currentDocument: original, exportDocument,
    config: { ...defaultConfig, automaticUpdateChecks: false, defaultDocumentFolder: '/documents', defaultHtmlExportFolder: '/exports' } })
  try {
    render(<MenuBar />)
    await act(async () => {})
    act(() => send('export'))
    expect(invoke).toHaveBeenCalledWith('is_dialog_directory_available', { path: '/exports' })
    act(() => { useAppStore.setState({ currentDocument: other }) })
    await act(async () => finishLookup(true))
    expect(save).toHaveBeenCalledWith({ filters: [{ name: 'HTML', extensions: ['html'] }], defaultPath: '/exports' })
    expect(exportDocument).toHaveBeenCalledWith('/exports/first.html', 'html', original)
  } finally {
    useAppStore.setState({ exportDocument: previousExport, config: { ...defaultConfig } })
  }
})

const automaticUpdate = (result: unknown) => ({
  nextCheckAt: Date.now() + 86_400_000,
  completed: { scan: 1, result },
})

it('announces an update without taking focus or touching the active document', async () => {
  let finish!: (value: unknown) => void
  vi.mocked(invoke).mockImplementation(command => command === 'check_automatic_updates'
    ? new Promise(resolve => { finish = result => resolve(automaticUpdate(result)) })
    : Promise.resolve(command === 'claim_update_notice' ? true : null))
  const source = { ...doc('draft', 3), isDirty: true }
  useAppStore.setState({ documents: [source], currentDocument: source, config: { ...defaultConfig } })
  const focus = vi.fn(() => screen.getByRole('textbox', { name: 'Editor fixture' }).focus())
  render(<><MenuBar editorViewRef={{ current: { focus } as unknown as EditorViewRef }} />
    <textarea aria-label="Editor fixture" defaultValue={source.content} /></>)
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Editor fixture' })
  editor.focus()
  editor.setSelectionRange(1, 3)
  await act(async () => {})
  const url = 'https://github.com/rheiger/markWriter/releases/tag/v2.13.1'
  await act(async () => finish({
    kind: 'available', version: '2.13.1', currentVersion: '2.12.2', releasePageUrl: url,
    installer: { kind: 'unavailable', reason: 'missingInstaller' },
  }))
  expect(screen.getByRole('status')).toHaveTextContent('MarkWriter 2.13.1 is available.')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(editor).toHaveFocus()
  expect(editor.selectionStart).toBe(1)
  expect(editor.selectionEnd).toBe(3)
  expect(useAppStore.getState().currentDocument).toBe(source)

  const viewUpdate = screen.getByRole('button', { name: 'View update' })
  viewUpdate.focus()
  fireEvent.click(viewUpdate)
  const dialog = screen.getByRole('dialog', { name: 'Check for Updates' })
  expect(dialog).toBeVisible()
  expect(vi.mocked(invoke).mock.calls.filter(([name]) => name === 'check_automatic_updates')).toHaveLength(1)
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).not.toContain('check_updates')
  fireEvent.click(screen.getByRole('button', { name: 'Open release page' }))
  await act(async () => {})
  expect(invoke).toHaveBeenCalledWith('open_update_link', { version: '2.13.1', url })
  screen.getByRole('button', { name: 'Close' }).focus()
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('button', { name: 'View update' })).toBeNull()
  expect(editor).toHaveFocus()
  expect(editor.selectionStart).toBe(1)
  expect(editor.selectionEnd).toBe(3)
})

it.each([
  { noticeFocused: true, hasDocument: true },
  { noticeFocused: false, hasDocument: true },
  { noticeFocused: true, hasDocument: false },
])('dismisses the notice with focus ownership $noticeFocused and document $hasDocument', async ({ noticeFocused, hasDocument }) => {
  vi.mocked(invoke).mockImplementation(async command => command === 'check_automatic_updates' ? automaticUpdate({
    kind: 'available', version: '2.13.1', currentVersion: '2.12.2',
    releasePageUrl: 'https://github.com/rheiger/markWriter/releases/tag/v2.13.1',
    installer: { kind: 'unavailable', reason: 'missingInstaller' },
  }) : command === 'claim_update_notice' ? true : null)
  useAppStore.setState({ config: { ...defaultConfig } })
  if (!hasDocument) useAppStore.setState({ documents: [], currentDocument: null })
  const editorFocus = vi.fn(() => screen.getByRole('textbox', { name: 'Editor fixture' }).focus())
  const openButtonRef = { current: null }
  render(<><MenuBar editorViewRef={{ current: { focus: editorFocus } as unknown as EditorViewRef }} openButtonRef={openButtonRef} />
    <textarea aria-label="Editor fixture" />
    <button ref={openButtonRef} type="button">Open fixture</button>
    <button type="button">Elsewhere</button></>)
  const dismiss = await screen.findByRole('button', { name: 'Dismiss' })
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
  const fallback = hasDocument
    ? screen.getByRole('textbox', { name: 'Editor fixture' })
    : screen.getByRole('button', { name: 'Open fixture' })
  const initialFocus = noticeFocused ? dismiss : elsewhere
  initialFocus.focus()
  fireEvent.click(dismiss)
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  expect(noticeFocused ? fallback : elsewhere).toHaveFocus()
  expect(editorFocus).toHaveBeenCalledTimes(noticeFocused && hasDocument ? 1 : 0)
})

it('restores focus after the keyboard update command removes its menu item', async () => {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Windows NT 10.0)' })
  vi.mocked(invoke).mockImplementation(async command =>
    command === 'check_updates' ? { kind: 'current', version: '2.12.2' } : null)
  useAppStore.setState({ config: { ...defaultConfig, automaticUpdateChecks: false } })
  const focus = vi.fn(() => screen.getByRole('textbox', { name: 'Editor fixture' }).focus())
  render(<><MenuBar editorViewRef={{ current: { focus } as unknown as EditorViewRef }} />
    <textarea aria-label="Editor fixture" /></>)

  fireEvent.click(screen.getByRole('button', { name: 'Help', exact: true }))
  const check = screen.getByRole('button', { name: 'Check for Updates…' })
  check.focus()
  fireEvent.click(check)
  expect(check.isConnected).toBe(false)
  expect(await screen.findByText('Version 2.12.2 is up to date.')).toBeVisible()
  const dialog = screen.getByRole('dialog', { name: 'Check for Updates' })
  screen.getByRole('button', { name: 'Close' }).focus()
  fireEvent(dialog, new Event('cancel', { cancelable: true }))

  expect(screen.getByRole('textbox', { name: 'Editor fixture' })).toHaveFocus()
  expect(focus).toHaveBeenCalledOnce()
})

it('writes the skip choice from the update dialog and still finds the release from the native menu', async () => {
  const update = {
    kind: 'available', version: '2.13.1', currentVersion: '2.12.2',
    releasePageUrl: 'https://github.com/rheiger/markWriter/releases/tag/v2.13.1',
    installer: { kind: 'unavailable', reason: 'missingInstaller' },
  }
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === 'check_automatic_updates') return automaticUpdate(update)
    if (command === 'claim_update_notice') return true
    return command === 'check_updates' ? update : null
  })
  useAppStore.setState({ config: { ...defaultConfig }, updateChoices: {} })
  const source = { ...doc('synthetic draft', 4), isDirty: true }
  useAppStore.setState({ documents: [source], currentDocument: source })
  try {
    render(<MenuBar />)
    fireEvent.click(await screen.findByRole('button', { name: 'View update' }))
    fireEvent.click(screen.getByRole('button', { name: 'Skip This Release' }))
    await act(async () => {})
    expect(invoke).toHaveBeenCalledWith('save_preferences', expect.objectContaining({
      value: { version: 1, config: defaultConfig, updateChoices: { [update.version]: { kind: 'skip' } } },
      base: { version: 1, config: defaultConfig },
    }))
    expect(screen.queryByRole('button', { name: 'View update' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useAppStore.getState().currentDocument).toBe(source)
    expect(invoke).not.toHaveBeenCalledWith('save_workspace', expect.anything())
    expect(invoke).not.toHaveBeenCalledWith('open_update_link', expect.anything())

    act(() => send('updates'))
    expect(await screen.findByText('Version 2.13.1 is available (installed: 2.12.2).')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Open release page' })).toBeVisible()
  } finally {
    useAppStore.setState({ updateChoices: {} })
  }
})

it('does not execute an editor shortcut queued before a window transaction locked the workspace', async () => {
  const undo = vi.fn()
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (X11; Linux x86_64)' })
  render(<MenuBar editorViewRef={{ current: { undo } as unknown as EditorViewRef }} />)
  await act(async () => {})
  vi.useFakeTimers()
  try {
    act(() => {
      fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
      useAppStore.setState({ windowBusy: true })
      vi.runOnlyPendingTimers()
    })
    expect(undo).not.toHaveBeenCalled()

    act(() => useAppStore.setState({ windowBusy: false }))
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    act(() => vi.runOnlyPendingTimers())
    expect(undo).toHaveBeenCalledOnce()
  } finally {
    act(() => useAppStore.setState({ windowBusy: false }))
    vi.useRealTimers()
  }
})

describe('Windows and Linux Window menu', () => {
  it('toggles fullscreen by menu and F11, restores focus and preserves the dirty tab', async () => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (X11; Linux x86_64)' })
    let fullscreen = false
    const desktop = {
      label: 'main',
      isFullscreen: vi.fn(async () => fullscreen),
      setFullscreen: vi.fn(async (value: boolean) => { fullscreen = value }),
      minimize: vi.fn(async () => {}),
      toggleMaximize: vi.fn(async () => {}),
    }
    vi.mocked(getCurrentWindow).mockReturnValue(desktop as unknown as ReturnType<typeof getCurrentWindow>)
    const dirty = { ...doc('a', 1), isDirty: true }
    useAppStore.setState({ currentDocument: dirty, documents: [dirty] })
    const focus = vi.fn()
    render(<MenuBar editorViewRef={{ current: { focus } as unknown as EditorViewRef }} />)
    const trigger = screen.getByRole('button', { name: 'Window', exact: true })
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole('button', { name: 'Enter Full Screen F11' }))
    await waitFor(() => expect(desktop.setFullscreen).toHaveBeenCalledWith(true))
    expect(focus).toHaveBeenCalledOnce()
    fireEvent.click(trigger)
    await screen.findByRole('button', { name: 'Exit Full Screen F11' })
    expect(screen.getByRole('button', { name: 'Maximize / Restore' })).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'F11' })
    await waitFor(() => expect(desktop.setFullscreen).toHaveBeenCalledWith(false))
    fireEvent.click(trigger)
    await screen.findByRole('button', { name: 'Enter Full Screen F11' })
    fireEvent.click(screen.getByRole('button', { name: 'Maximize / Restore' }))
    expect(desktop.toggleMaximize).toHaveBeenCalledOnce()
    await act(async () => {})
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Minimize', exact: true }))
    expect(desktop.minimize).toHaveBeenCalledOnce()
    expect(useAppStore.getState().currentDocument).toBe(dirty)
  })
})
