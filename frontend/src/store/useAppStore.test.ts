import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { confirm, message, save } from '@tauri-apps/plugin-dialog'
import { defaultConfig } from '../lib/preferences'
import { flushWorkspace, watchWorkspace } from '../lib/persistence'
import { useAppStore, confirmDiscardChanges, registerActiveViewCapture, saveCopyWithDialog, watchOpenDocuments } from './useAppStore'
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn(), message: vi.fn(), save: vi.fn() }))
const desktop = vi.hoisted(() => ({ active: false }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => desktop.active }))
const call = vi.mocked(invoke)
const initial = { id: 'one', title: 'One', content: '# Before', savedContent: '# Before', path: '/one.md', isDirty: false, lastModified: new Date() }
const state = () => useAppStore.getState()
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

beforeEach(() => {
  desktop.active = false
  call.mockReset()
  vi.mocked(confirm).mockReset()
  vi.mocked(message).mockReset()
  vi.mocked(save).mockReset()
  call.mockImplementation(async (command, args: any) => command === 'canonical_document_path' ? args.path : {})
  useAppStore.setState({ config: defaultConfig, documents: [], fileViews: [], currentDocument: null, isLoading: false, error: null, pendingClose: null, pendingDiskReload: null })
  state().setCurrentDocument({ ...initial })
})
describe('document ownership and file races', () => {
  it.each([
    { syntaxHighlighting: true, detectUnlabeledCodeFences: true, automatic: true, explicit: true },
    { syntaxHighlighting: true, detectUnlabeledCodeFences: false, automatic: false, explicit: true },
    { syntaxHighlighting: false, detectUnlabeledCodeFences: true, automatic: false, explicit: false },
  ])('exports captured C++ code when automatic highlighting is $automatic and explicit highlighting is $explicit', async ({
    syntaxHighlighting, detectUnlabeledCodeFences, automatic, explicit,
  }) => {
    const code = [
      '#include <iostream>', '#include <vector>', 'int main() {', '  std::vector<int> values {1, 2};',
      '  std::cout << "café 🧪" << values.front();', '}',
    ].join('\n') + '\n'
    const container = ['> ```', ...code.trimEnd().split('\n').map(line => '> ' + line), '> ```'].join('\n')
    const content = ['Hard break  \ncontinued', container, '```c++\n' + code + '```', '[Link](https://example.com/)'].join('\n\n').replaceAll('\n', '\r\n')
    state().updateDocumentContent(content)
    state().updateConfig({ syntaxHighlighting, detectUnlabeledCodeFences })
    const snapshot = state().currentDocument!
    const exporting = state().exportDocument('/c-family.html', 'html', snapshot)
    state().updateConfig({ syntaxHighlighting: !syntaxHighlighting, detectUnlabeledCodeFences: !detectUnlabeledCodeFences })
    state().setCurrentDocument({ ...initial, id: 'two', content: 'Other file', path: '/two.md' })
    await exporting

    expect(state().currentDocument?.id).toBe('two')
    expect(state().documents.find(doc => doc.id === snapshot.id)).toEqual(snapshot)
    const record = call.mock.calls.find(([command]) => command === 'export_document')?.[1]
    expect(record).toMatchObject({ content, id: snapshot.id, path: '/c-family.html', format: 'html' })
    const html = new DOMParser().parseFromString(record?.html as string, 'text/html')
    const blocks = [...html.querySelectorAll('pre code')]
    expect(blocks.map(block => block.textContent)).toEqual([code, code])
    expect(blocks.map(block => [...block.querySelectorAll('.hljs-built_in')].some(span => span.textContent === 'front')))
      .toEqual([automatic, explicit])
    expect(html.querySelector('blockquote pre code')).toBe(blocks[0])
    expect(html.querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
    expect(html.querySelector('script, link[rel="stylesheet"], [data-mw-text], [data-mw-block]')).toBeNull()
  })

  it('exports the captured document and highlighting preference while preserving code text and active links', async () => {
    const code = 'def export_probe(value):\n    print("Grüezi 😀", value)\n    return None\n'
    const content = `First line  \nsecond line\n\n\`\`\`\n${code}\`\`\`\n\n\`\`\`py\n${code}\`\`\`\n\n[Link](https://example.com/)`.replaceAll('\n', '\r\n')
    state().updateDocumentContent(content)
    state().updateConfig({ detectUnlabeledCodeFences: false })
    const snapshot = state().currentDocument!
    const exporting = state().exportDocument('/capture.html', 'html', snapshot)
    state().updateConfig({ detectUnlabeledCodeFences: true })
    state().setCurrentDocument({ ...initial, id: 'two', content: 'Other file', path: '/two.md' })
    await exporting

    expect(state().currentDocument?.id).toBe('two')
    expect(state().documents.find(doc => doc.id === snapshot.id)).toEqual(snapshot)
    const record = call.mock.calls.find(([command]) => command === 'export_document')?.[1]
    expect(record).toMatchObject({ content, id: snapshot.id, path: '/capture.html', format: 'html' })
    const html = new DOMParser().parseFromString(record?.html as string, 'text/html')
    const [unlabeled, explicit] = [...html.querySelectorAll('pre code')]
    expect(unlabeled.textContent).toBe(code)
    expect(explicit.textContent).toBe(code)
    expect(unlabeled.querySelector('[class^="hljs-"]')).toBeNull()
    expect(explicit.querySelector('.hljs-keyword')?.textContent).toBe('def')
    expect(html.querySelector('a')?.getAttribute('href')).toBe('https://example.com/')
  })

  it('adds New/Open without discarding dirty documents and activates canonical duplicates', async () => {
    state().updateDocumentContent('Unsaved')
    call.mockResolvedValueOnce({ id: 'two', title: 'Two', content: 'B', path: '/two.md' })
    await state().openDocument('/two.md')
    call.mockResolvedValueOnce({ id: 'duplicate', path: '/one.md' })
    await state().openDocument('/alias.md')
    expect(state().documents).toHaveLength(2)
    expect(state().currentDocument?.content).toBe('Unsaved')
    expect(state().currentDocument?.isDirty).toBe(true)
  })
  it('restores navigation by canonical path after a tab is closed', async () => {
    state().rememberView('one', { renderedScroll: 740, renderedAnchor: 25, renderedHead: 25 })
    expect(await state().closeDocument('one')).toBe(true)
    call.mockResolvedValueOnce({ id: 'new-one', title: 'One', content: 'Fresh bytes', path: '/one.md' })
    await state().openDocument('/alias.md')
    expect(state().currentDocument).toMatchObject({ id: 'new-one', content: 'Fresh bytes', isDirty: false,
      viewState: { renderedScroll: 740, renderedAnchor: 25, renderedHead: 25 } })
    call.mockResolvedValueOnce({ id: 'first', title: 'First', content: 'New file', path: '/first.md' })
    await state().openDocument('/first.md')
    expect(state().currentDocument?.viewState).toBeUndefined()
  })
  it('captures an outgoing viewport before making another tab active', async () => {
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md' })
    state().activateDocument('one')
    const unregister = registerActiveViewCapture('one', () => {
      expect(state().currentDocument?.id).toBe('one')
      state().rememberView('one', { renderedScroll: 512 })
    })
    try {
      state().activateDocument('two')
      expect(await state().closeDocument('one')).toBe(true)
      expect(state().fileViews[0].viewState.renderedScroll).toBe(512)
    } finally { unregister() }
  })
  it('saves a captured owner while tab switching and newer edits remain dirty', async () => {
    let finish!: (result: unknown) => void
    call.mockImplementation(async (command, args: any) => command === 'canonical_document_path' ? args.path : new Promise(resolve => { finish = resolve }))
    const saving = state().saveDocumentAs('/copy.md')
    await tick()
    state().updateDocumentContent('Newer')
    state().setCurrentDocument({ ...initial, id: 'two', content: 'Other', path: '/two.md' })
    finish({ path: '/copy.md' }); await saving
    expect(state().currentDocument?.id).toBe('two')
    expect(state().documents[0]).toMatchObject({ content: 'Newer', path: '/copy.md', isDirty: true })
  })
  it('establishes a comparison baseline on a successful save of a recovered legacy draft', async () => {
    state().setCurrentDocument({ ...initial, isDirty: true, savedContent: '', unknownSavedBaseline: true })
    expect(await state().saveDocument()).toBe(true)
    expect(call).toHaveBeenCalledWith('save_document', expect.objectContaining({ expected: '', content: initial.content }))
    expect(state().currentDocument?.unknownSavedBaseline).toBeUndefined()
    expect(state().currentDocument?.savedContent).toBe(initial.content)
  })
  it('captures text and backup retention before an asynchronous Save As dialog', async () => {
    let choose!: (value: string) => void
    vi.mocked(save).mockImplementation(() => new Promise(resolve => { choose = resolve }))
    desktop.active = true
    call.mockImplementation(async (command, args) => {
      if (command === 'canonical_document_path') return args?.path
      if (command === 'prepare_document_save_as') return { exists: false, token: 'absent' }
      return {}
    })
    state().setCurrentDocument({ ...initial, path: undefined })
    state().updateConfig({ backupGenerations: 2 })
    const saving = state().saveDocument()
    state().updateDocumentContent('Newer')
    state().updateConfig({ backupGenerations: 6 })
    choose('/new.md'); await saving
    expect(call).toHaveBeenCalledWith('save_document_as', {
      content: '# Before', id: 'one', path: '/new.md', backupGenerations: 2, destinationToken: 'absent',
    })
    expect(confirm).not.toHaveBeenCalled()
    expect(state().currentDocument?.isDirty).toBe(true)
  })
  it('Open waits for a reserved Save As destination and activates its single owner', async () => {
    let finish!: (result: unknown) => void
    call.mockImplementation(async (command, args: any) => {
      if (command === 'canonical_document_path') return args.path
      if (command === 'save_document_as') return new Promise(resolve => { finish = resolve })
      if (command === 'open_document') return { id: 'racer', path: '/copy.md', content: 'Old disk' }
      return {}
    })
    const saving = state().saveDocumentAs('/copy.md'); await tick()
    const opening = state().openDocument('/copy.md'); await tick()
    expect(state().documents).toHaveLength(1)
    finish({ path: '/copy.md' }); await saving; await opening
    expect(state().documents).toHaveLength(1)
    expect(state().currentDocument).toMatchObject({ id: 'one', path: '/copy.md', content: '# Before' })
  })
  it('rejects Save As ownership collisions before native writes', async () => {
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md' })
    expect(await state().saveDocumentAs('/one.md')).toBe(false)
    expect(call).not.toHaveBeenCalledWith('save_document_as', expect.anything())
  })
  it('keeps failed saves and cancelled closes open', async () => {
    state().updateDocumentContent('Unsaved')
    call.mockRejectedValueOnce('Permission denied')
    expect(await state().saveDocument()).toBe(false)
    const close = state().closeDocument('one')
    state().pendingClose!.resolve('cancel')
    expect(await close).toBe(false)
    expect(state().currentDocument?.content).toBe('Unsaved')
  })
  it('retains dirty tabs when Close Save is cancelled or fails', async () => {
    state().setCurrentDocument({ ...initial, path: undefined, isDirty: true })
    vi.mocked(save).mockResolvedValueOnce(null)
    const cancelled = state().closeDocument('one'); state().pendingClose!.resolve('save')
    expect(await cancelled).toBe(false)
    expect(state().documents).toHaveLength(1)
    state().setCurrentDocument({ ...initial, isDirty: true })
    call.mockRejectedValueOnce('Write failed')
    const failed = state().closeDocument('one'); state().pendingClose!.resolve('save')
    expect(await failed).toBe(false)
    expect(state().currentDocument?.isDirty).toBe(true)
  })
  it('a queued Save to an older destination cannot undo a completed Save As ownership change', async () => {
    let finish!: (result: unknown) => void
    call.mockImplementation(async (command, args: any) => command === 'canonical_document_path' ? args.path :
      command === 'save_document_as' ? new Promise(resolve => { finish = resolve }) : {})
    const as = state().saveDocumentAs('/new.md'); await tick()
    const saveOld = state().saveDocument()
    finish({ path: '/new.md', title: 'New' }); await as; await saveOld
    expect(state().currentDocument).toMatchObject({ path: '/new.md', title: 'New' })
  })
  it('closes only the captured other tabs, saving and discarding each reviewed draft', async () => {
    state().setCurrentDocument({ ...initial, id: 'save', path: '/save.md', content: 'Keep this edit', isDirty: true })
    state().setCurrentDocument({ ...initial, id: 'discard', path: '/discard.md', content: 'Discard this edit', isDirty: true })
    const closing = state().closeOtherDocuments('one')
    await tick()
    expect(state().pendingClose?.id).toBe('save')
    expect(await state().closeDocument('one')).toBe(false)
    expect(await confirmDiscardChanges()).toBe(false)
    state().setCurrentDocument({ ...initial, id: 'new', path: '/new.md' })
    state().pendingClose!.resolve('save')
    await tick()
    expect(state().pendingClose?.id).toBe('discard')
    state().pendingClose!.resolve('discard')
    expect(await closing).toBe(true)
    expect(state().documents.map(d => d.id)).toEqual(['one', 'new'])
    expect(state().currentDocument?.id).toBe('new')
    expect(call).toHaveBeenCalledWith('save_document', {
      id: 'save', path: '/save.md', expected: '# Before', content: 'Keep this edit', backupGenerations: 0,
    })
  })
  it.each([
    ['Cancel', 'cancel'],
    ['cancelling Save As', 'save'],
  ] as const)('stops closing other tabs after %s', async (_, decision) => {
    state().setCurrentDocument({ ...initial, id: 'clean', path: '/clean.md' })
    state().setCurrentDocument({ ...initial, id: 'draft', path: undefined, isDirty: true })
    state().setCurrentDocument({ ...initial, id: 'later', path: '/later.md' })
    vi.mocked(save).mockResolvedValueOnce(null)
    const closing = state().closeOtherDocuments('one')
    await tick()
    expect(state().pendingClose?.id).toBe('draft')
    state().pendingClose!.resolve(decision)
    expect(await closing).toBe(false)
    expect(state().documents.map(d => d.id)).toEqual(['one', 'draft', 'later'])
    expect(state().documents[1].isDirty).toBe(true)
  })
  it('leaves remaining other tabs open when recovery cannot be updated', async () => {
    desktop.active = true
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md' })
    state().setCurrentDocument({ ...initial, id: 'three', path: '/three.md' })
    call.mockRejectedValueOnce('Storage unavailable')
    expect(await state().closeOtherDocuments('one')).toBe(false)
    expect(state().documents.map(d => d.id)).toEqual(['one', 'two', 'three'])
    expect(state().error).toContain('Cannot remove recovery copy')
    expect(await state().closeOtherDocuments('missing')).toBe(false)
    expect(state().documents.map(d => d.id)).toEqual(['one', 'two', 'three'])
  })
  it('Quit inspects every dirty tab and Cancel retains the entire workspace', async () => {
    state().updateDocumentContent('A*')
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md', isDirty: true })
    const quit = confirmDiscardChanges()
    expect(state().pendingClose?.id).toBe('one')
    state().pendingClose!.resolve('discard'); await tick()
    expect(state().pendingClose?.id).toBe('two')
    state().pendingClose!.resolve('cancel')
    expect(await quit).toBe(false)
    expect(state().documents).toHaveLength(2)
    expect(state().documents[0].isDirty).toBe(true)
  })
  it('Save All preserves newer edits and stops on failure', async () => {
    state().updateDocumentContent('A*')
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md', isDirty: true })
    expect(await state().saveAll()).toBe(true)
    expect(state().documents.every(d => !d.isDirty)).toBe(true)
  })
  it('discard closes only its reviewed owner and reordering keeps the active tab', async () => {
    state().updateDocumentContent('A*')
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md' })
    state().reorderDocument('two', 0)
    expect(state().currentDocument?.id).toBe('two')
    const close = state().closeDocument('one'); state().pendingClose!.resolve('discard')
    expect(await close).toBe(true)
    expect(state().documents.map(d => d.id)).toEqual(['two'])
  })
})

describe('external file changes', () => {
  it('reports a background tab change without altering either editor buffer', async () => {
    state().updateDocumentContent('Unsaved original')
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md', content: 'Other' })
    call.mockResolvedValueOnce('changed')
    await state().refreshDocumentDisk('one')
    expect(call).toHaveBeenCalledWith('monitor_document_disk', { path: '/one.md', expected: '# Before' })
    expect(state().currentDocument).toMatchObject({ id: 'two', content: 'Other' })
    expect(state().documents[0]).toMatchObject({ id: 'one', content: 'Unsaved original', diskIssue: 'changed', isDirty: true })
    call.mockResolvedValueOnce('missing')
    await state().refreshDocumentDisk('one')
    expect(state().documents[0].diskIssue).toBe('missing')
    call.mockResolvedValueOnce('unchanged')
    await state().refreshDocumentDisk('one')
    expect(state().documents[0].diskIssue).toBeUndefined()
    expect(state().documents[0].content).toBe('Unsaved original')
  })

  it('stops scheduled reads after close, cycles through owners, and skips transient work on unmount', async () => {
    vi.useFakeTimers()
    state().setCurrentDocument({ ...initial, id: 'two', path: '/two.md' })
    let finish!: (result: unknown) => void
    call.mockImplementation(async (command, args: any) =>
      command !== 'monitor_document_disk' ? {} : args.path === '/one.md' ? 'unchanged' : new Promise(resolve => { finish = resolve }))
    const stop = watchOpenDocuments()
    try {
      await vi.advanceTimersByTimeAsync(500)
      expect(call).toHaveBeenNthCalledWith(1, 'monitor_document_disk', { path: '/one.md', expected: '# Before' })
      expect(await state().closeDocument('one')).toBe(true)
      await vi.advanceTimersByTimeAsync(500)
      expect(call).toHaveBeenNthCalledWith(2, 'monitor_document_disk', { path: '/two.md', expected: '# Before' })
      await vi.advanceTimersByTimeAsync(3000)
      expect(call).toHaveBeenCalledTimes(2)
      stop()
      finish('changed')
      await vi.advanceTimersByTimeAsync(3000)
      expect(call).toHaveBeenCalledTimes(2)
      expect(state().currentDocument?.diskIssue).toBeUndefined()
    } finally { stop(); vi.useRealTimers() }
  })

  it('guards native Save As through a picker alias to the owned filename', async () => {
    state().updateDocumentContent('Draft')
    call.mockImplementation(async (command, args: any) => {
      if (command === 'canonical_document_path') {
        expect(args.ownedPaths).toEqual(['/one.md'])
        return '/one.md'
      }
      if (command === 'save_document') throw { diskState: 'changed' }
      return {}
    })
    expect(await state().saveDocumentAs('/alias/one.md')).toBe(false)
    expect(call).toHaveBeenCalledWith('save_document', { id: 'one', path: '/one.md', expected: '# Before', content: 'Draft', backupGenerations: 0 })
    expect(call).not.toHaveBeenCalledWith('save_document_as', expect.anything())
    expect(state().currentDocument).toMatchObject({ diskIssue: 'changed', isDirty: true, content: 'Draft', savedContent: '# Before' })
  })

  it('uses the guarded save for Save All and the Save actions in Close and Quit', async () => {
    state().updateDocumentContent('Draft')
    call.mockRejectedValue({ diskState: 'missing' })
    expect(await state().saveAll()).toBe(false)
    const close = state().closeDocument('one')
    state().pendingClose!.resolve('save')
    expect(await close).toBe(false)
    const quit = confirmDiscardChanges()
    state().pendingClose!.resolve('save')
    expect(await quit).toBe(false)
    expect(call.mock.calls.map(([command]) => command)).toEqual(['save_document', 'save_document', 'save_document'])
    expect(state().currentDocument).toMatchObject({ diskIssue: 'missing', isDirty: true, content: 'Draft' })
  })

  it('reports a rejected disk read result and preserves explicitly confirmed drafts on failure', async () => {
    state().updateDocumentContent('Draft')
    const doc = state().currentDocument!
    call.mockRejectedValueOnce('unreadable')
    expect(await state().reloadDocument(doc)).toBe(false)
    expect(call).not.toHaveBeenCalled()
    expect(await state().reloadDocument(doc, true)).toBe(false)
    expect(state().currentDocument).toMatchObject({ diskIssue: 'unreadable', content: 'Draft', isDirty: true })
  })

  it('re-reads at explicit reload and invalidates an old confirmation after a newer edit', async () => {
    state().updateDocumentContent('Discarded draft')
    const captured = state().currentDocument!
    let finish!: (result: string) => void
    call.mockImplementationOnce(async () => new Promise(resolve => { finish = resolve }))
    const loading = state().reloadDocument(captured, true)
    state().updateDocumentContent('Newer draft')
    finish('First disk content')
    expect(await loading).toBe(false)
    expect(state().currentDocument?.content).toBe('Newer draft')
    call.mockResolvedValueOnce('Latest disk content')
    expect(await state().reloadDocument(state().currentDocument!, true)).toBe(true)
    expect(state().currentDocument).toMatchObject({ id: 'one', path: '/one.md', content: 'Latest disk content',
      savedContent: 'Latest disk content', reloadCount: 1, isDirty: false })
    expect(state().currentDocument?.diskIssue).toBeUndefined()
  })

  it('commits the approved reload in memory before writing recovery and rejects old engine callbacks', async () => {
    desktop.active = true
    state().updateDocumentContent('Draft before reload')
    let rejected!: (reason: string) => void
    call.mockImplementation(async command => {
      if (command === 'read_document_disk') return 'Fresh disk content'
      if (command === 'save_workspace') return new Promise((_, reject) => { rejected = reject })
      return {}
    })
    const pending = state().reloadDocument(state().currentDocument!, true)
    await tick()
    expect(state().currentDocument).toMatchObject({ content: 'Fresh disk content', reloadCount: 1, isDirty: false })
    state().updateDocumentContent('Stale editor callback', 'one', 0)
    expect(state().currentDocument?.content).toBe('Fresh disk content')
    state().updateDocumentContent('Edit on the new baseline', 'one', 1)
    rejected('Disk full')
    expect(await pending).toBe(true)
    expect(state().currentDocument).toMatchObject({ content: 'Edit on the new baseline', isDirty: true })
    expect(state().error).toContain('recovery storage could not be updated')
  })

  it('captures the latest draft and path after an in-flight Save As settles', async () => {
    desktop.active = true
    vi.useFakeTimers()
    let finishSave!: (value: { path: string }) => void
    let saveAs: Promise<boolean> | undefined
    call.mockImplementation(async (command, args) => {
      if (command === 'canonical_document_path') return (args as { path: string }).path
      if (command === 'save_document_as') return new Promise(resolve => { finishSave = resolve })
      return {}
    })
    const stop = watchWorkspace()
    try {
      state().updateDocumentContent('Draft at Save As')
      saveAs = state().saveDocumentAs('/new.md')
      await vi.advanceTimersByTimeAsync(400)
      expect(call).not.toHaveBeenCalledWith('save_workspace', expect.anything())

      state().updateDocumentContent('Newer edit during Save As')
      finishSave({ path: '/new.md' })
      expect(await saveAs).toBe(true)
      await vi.advanceTimersByTimeAsync(400)
      expect(call).toHaveBeenCalledWith('save_workspace', {
        epoch: 0,
        value: expect.objectContaining({ documents: [expect.objectContaining({
          id: initial.id, path: '/new.md', content: 'Newer edit during Save As', isDirty: true,
        })] }),
      })
      expect(state().error).toBeNull()
    } finally {
      stop()
      finishSave?.({ path: '/new.md' })
      await saveAs
      await flushWorkspace()
      vi.useRealTimers()
    }
  })

  it('retries a stale background recovery rejection while explicit flushes still fail', async () => {
    desktop.active = true
    vi.useFakeTimers()
    const stale = { kind: 'stale-workspace', message: 'Document ownership changed before this recovery snapshot was written.' }
    let failNext = true
    call.mockImplementation(async command => {
      if (command === 'save_workspace' && failNext) { failNext = false; throw stale }
      return {}
    })
    const stop = watchWorkspace()
    try {
      state().updateDocumentContent('Latest draft')
      await vi.advanceTimersByTimeAsync(400)
      expect(state().error).toBeNull()
      await vi.advanceTimersByTimeAsync(400)
      expect(call.mock.calls.filter(([command]) => command === 'save_workspace')).toHaveLength(2)
      expect(state().error).toBeNull()

      failNext = true
      await expect(flushWorkspace()).rejects.toThrow(stale.message)
      await vi.advanceTimersByTimeAsync(800)
      expect(call.mock.calls.filter(([command]) => command === 'save_workspace')).toHaveLength(3)
    } finally { stop(); await flushWorkspace(); vi.useRealTimers() }
  })

  it('does not postpone dirty recovery writes for disk-status-only updates', async () => {
    desktop.active = true
    vi.useFakeTimers()
    call.mockImplementation(async command => command === 'monitor_document_disk' ? 'changed' : {})
    const stop = watchWorkspace()
    try {
      state().updateDocumentContent('Persist this draft')
      await vi.advanceTimersByTimeAsync(300)
      await state().refreshDocumentDisk('one')
      await vi.advanceTimersByTimeAsync(100)
      expect(call).toHaveBeenCalledWith('save_workspace', {
      epoch: 0,
        value: expect.objectContaining({ documents: [expect.objectContaining({ content: 'Persist this draft' })] }),
      })
      const persisted = call.mock.calls.find(([command]) => command === 'save_workspace')?.[1] as { value: { documents: object[] } }
      expect(persisted.value.documents[0]).not.toHaveProperty('diskIssue')
    } finally { stop(); await flushWorkspace(); vi.useRealTimers() }
  })

  it('waits for an in-flight scan to release the path before saving and ignores its earlier status', async () => {
    let finish!: (result: string) => void
    call.mockImplementationOnce(async () => new Promise(resolve => { finish = resolve }))
    const monitor = state().refreshDocumentDisk('one')
    const write = state().saveDocument()
    await tick()
    expect(call).not.toHaveBeenCalledWith('save_document', expect.anything())
    finish('missing')
    await monitor
    expect(await write).toBe(true)
    expect(state().currentDocument?.diskIssue).toBeUndefined()
  })

  it('uses the latest saved baseline and captures the applied policy for each queued same-path write', async () => {
    let finish!: (result: unknown) => void
    call.mockImplementationOnce(async () => new Promise(resolve => { finish = resolve }))
    state().updateConfig({ backupGenerations: 2 })
    state().updateDocumentContent('First edit')
    const first = state().saveDocument()
    state().updateConfig({ backupGenerations: 3 })
    state().updateDocumentContent('Second edit')
    const second = state().saveDocument()
    state().updateConfig({ backupGenerations: 0 })
    finish({ path: '/one.md' })
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(call.mock.calls).toEqual([
      ['save_document', { id: 'one', path: '/one.md', expected: '# Before', content: 'First edit', backupGenerations: 2 }],
      ['save_document', { id: 'one', path: '/one.md', expected: 'First edit', content: 'Second edit', backupGenerations: 3 }],
    ])
    expect(state().currentDocument).toMatchObject({ savedContent: 'Second edit', isDirty: false })
  })

  it('declines an owned copy path and preserves the original ownership and dirty state', async () => {
    state().updateDocumentContent('Draft')
    const doc = state().currentDocument!
    vi.mocked(save).mockResolvedValueOnce(null)
    expect(await saveCopyWithDialog(doc)).toBe(false)
    expect(call).not.toHaveBeenCalled()
    expect(await state().saveDocumentCopy(doc, '/one.md')).toBe(false)
    expect(call).not.toHaveBeenCalledWith('save_document_copy', expect.anything())
    expect(await state().saveDocumentCopy(doc, '/copy.md')).toBe(true)
    expect(call).toHaveBeenCalledWith('save_document_copy', { path: '/copy.md', content: 'Draft' })
    expect(state().currentDocument).toMatchObject({ id: 'one', path: '/one.md', content: 'Draft', isDirty: true })
  })
})

it('requires a fresh overwrite confirmation for an existing unowned Save As target', async () => {
  desktop.active = true
  state().updateConfig({ backupGenerations: 2 })
  state().updateDocumentContent('Draft')
  call.mockImplementation(async (command, args) => {
    if (command === 'canonical_document_path') return args?.path
    if (command === 'prepare_document_save_as') return { exists: true, token: 'existing' }
    if (command === 'save_document_as') throw 'The destination changed after confirmation.'
    return {}
  })
  vi.mocked(confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  expect(await state().saveDocumentAs('/existing.md')).toBe(false)
  expect(call).not.toHaveBeenCalledWith('save_document_as', expect.anything())
  expect(await state().saveDocumentAs('/existing.md')).toBe(false)
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(call).toHaveBeenCalledWith('save_document_as', {
    id: 'one', path: '/existing.md', content: 'Draft', backupGenerations: 2, destinationToken: 'existing',
  })
  expect(state().documents[0]).toMatchObject({
    path: '/one.md', savedContent: '# Before', content: 'Draft', isDirty: true,
  })
  expect(state().error).toContain('changed after confirmation')
})

it('checkpoints the captured baseline and newer draft while a committed backup warning is visible', async () => {
  const saved = Promise.withResolvers<{ path: string, backupWarning: string }>()
  const dismissed = Promise.withResolvers<void>()
  call.mockImplementationOnce(() => saved.promise)
  vi.mocked(message).mockImplementationOnce(() => dismissed.promise)
  desktop.active = true
  const stop = watchWorkspace()
  state().updateDocumentContent('Saved revision')
  const saving = state().saveDocument()
  try {
    state().updateDocumentContent('Newer draft')
    saved.resolve({ path: '/one.md', backupWarning: 'File saved. Backup cleanup is pending.' })
    await vi.waitFor(() => expect(message).toHaveBeenCalledWith('File saved. Backup cleanup is pending.', {
      title: 'Document backups', kind: 'warning',
    }))
    const document = { path: '/one.md', content: 'Newer draft', savedContent: 'Saved revision', isDirty: true }
    expect(state().currentDocument).toMatchObject(document)
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith('save_workspace', expect.objectContaining({
      value: expect.objectContaining({ documents: [expect.objectContaining(document)] }),
    })))
  } finally {
    dismissed.resolve()
    stop()
  }
  expect(await saving).toBe(true)
})

it.each(['Close', 'Quit'])('presents a committed backup warning before completing %s Save', async action => {
  state().updateConfig({ backupGenerations: 2 })
  state().updateDocumentContent('Saved on close')
  const dismissed = Promise.withResolvers<void>()
  call.mockResolvedValueOnce({ path: '/one.md', backupWarning: 'File saved. Backup cleanup is pending.' })
  vi.mocked(message).mockReturnValueOnce(dismissed.promise)
  const closing = action === 'Close' ? state().closeDocument('one') : confirmDiscardChanges()
  state().pendingClose!.resolve('save')
  try {
    await vi.waitFor(() => expect(message).toHaveBeenCalledOnce())
    expect(call).toHaveBeenCalledWith('save_document', expect.objectContaining({ backupGenerations: 2 }))
    expect(state().currentDocument).toMatchObject({ savedContent: 'Saved on close', isDirty: false })
  } finally {
    dismissed.resolve()
  }
  expect(await closing).toBe(true)
  if (action === 'Close') expect(state().documents).toEqual([])
})

it('still guards an identical queued Save using the newly committed baseline', async () => {
  const written = Promise.withResolvers<{ path: string }>()
  call.mockImplementationOnce(() => written.promise)
  state().updateConfig({ backupGenerations: 2 })
  state().updateDocumentContent('Captured revision')
  const first = state().saveDocument()
  const repeated = state().saveDocument()
  written.resolve({ path: '/one.md' })
  expect(await first).toBe(true)
  expect(await repeated).toBe(true)
  expect(call).toHaveBeenLastCalledWith('save_document', {
    id: 'one', path: '/one.md', expected: 'Captured revision', content: 'Captured revision', backupGenerations: 2,
  })
  expect(state().currentDocument).toMatchObject({ savedContent: 'Captured revision', isDirty: false })
})

it.each(['preflight', 'confirmation'])('does not use a Save As token when ownership changes during %s', async stage => {
  desktop.active = true
  const prepared = Promise.withResolvers<{ exists: boolean, token: string }>()
  const confirmed = Promise.withResolvers<boolean>()
  call.mockImplementation(async (command, args) => {
    if (command === 'canonical_document_path') return args?.path
    if (command === 'prepare_document_save_as') return prepared.promise
    return {}
  })
  vi.mocked(confirm).mockReturnValueOnce(confirmed.promise)
  const saving = state().saveDocumentAs('/existing.md')
  try {
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith('prepare_document_save_as', { id: 'one', path: '/existing.md' }))
    if (stage === 'confirmation') {
      prepared.resolve({ exists: true, token: 'existing' })
      await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
    }
    state().setCurrentDocument({ ...initial, path: '/moved.md' })
  } finally {
    prepared.resolve({ exists: true, token: 'existing' })
    confirmed.resolve(true)
  }
  expect(await saving).toBe(false)
  expect(call).not.toHaveBeenCalledWith('save_document_as', expect.anything())
  if (stage === 'preflight') expect(confirm).not.toHaveBeenCalled()
  expect(state().currentDocument?.path).toBe('/moved.md')
})
