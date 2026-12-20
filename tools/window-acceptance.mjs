import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { readdir } from 'node:fs/promises'

async function verifyDraftMove({ dir, original, secondary, switchTo, handles, moveTab, run, click, menu, action, snapshot, wait }) {
  // One-time hosted rehearsal only. Never merge this network dependency.
  const extraction = join(dir, 'published-241')
  await mkdir(extraction)
  const zip = join(dir, 'MarkWriter-2.40.2-samples.zip')
  execFileSync('curl', ['--proto', '=https', '-fsSL', '--retry', '3', '-o', zip,
    'https://github.com/rheiger/markWriter/releases/download/v2.40.2/MarkWriter-2.40.2-samples.zip'])
  const archiveDigest = createHash('sha256').update(await readFile(zip)).digest('hex')
  assert.equal(archiveDigest, 'a806cef8ec9879287d06f8d04a071921100874fe84405985ec2db6a40020bf80')
  if (process.platform === 'win32') execFileSync('tar', ['-xf', zip, '-C', extraction])
  else execFileSync('unzip', ['-q', zip, '-d', extraction])
  assert.equal((await readdir(extraction)).length, 51)
  console.log('Verified fresh published archive', archiveDigest)
  const entries = new Map()
  for (const name of ['source-fidelity.md', 'editor-gutters.md']) {
    entries.set(name, await readFile(join(extraction, name)))
  }
  const originals = [
    { title: 'editor-gutters.md', hash: 'c77f6999e534121b25b822eb85de697426aa77f2981a9bc3bacd988dab88138f', word: 'Editor', insert: 'X', ending: 'LF' },
    { title: 'source-fidelity.md', hash: '20ed41f32faa1b1a8efd4be9d27f0a885d818a2620ddcee0afd5b408d5c55d5e', word: 'Intro', insert: 'Y', ending: 'CRLF' },
  ].map(sample => {
    const bytes = entries.get(sample.title)
    assert.ok(bytes, `Missing downloadable sample ${sample.title}`)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sample.hash, sample.title)
    const text = bytes.toString('utf8')
    const before = sample.ending === 'CRLF' ? text.slice(0, -1).replaceAll('\n', '\r\n') : text
    const anchor = before.indexOf(sample.word)
    assert.ok(anchor >= 0 && anchor < before.indexOf('\n'), `First-line selection for ${sample.title}`)
    const edited = before.slice(0, anchor) + sample.insert + before.slice(anchor)
    return { ...sample, bytes, before, edited, anchor, head: anchor + sample.word.length + 1 }
  })
  const samples = join(dir, 'move-samples')
  await mkdir(samples)
  for (const draft of originals) await writeFile(join(samples, draft.title), draft.bytes, { flag: 'wx' })

  const getTab = draft => `//button[@role="tab" and contains(@title,"${draft.title}")]`
  const firstLine = text => text.split(/\r?\n/, 1)[0]
  const unsaved = 'dialog[aria-label="Unsaved changes"][open]'
  const expectPrompt = draft => wait(() => run(`return document.querySelector(arguments[0])?.textContent.includes(arguments[1])`,
    unsaved, draft.title), `unsaved-changes prompt for ${draft.title}`)
  const expectDraft = (draft, dirty) => wait(async () => {
    const doc = (await snapshot()).document
    return doc?.id === draft.id && doc.isDirty === dirty && doc.content === (dirty ? draft.edited : draft.before)
      && doc.savedContent === draft.before && await run(
        `const tab = document.querySelector('[role=tab][aria-selected=true]');
        return tab?.title.endsWith(arguments[0]) && !!tab.querySelector('[aria-label=Unsaved]')===arguments[1];`,
        draft.title, dirty)
  }, `${draft.title}: ${dirty ? 'only the intended edit and the unsaved dot' : 'saved baseline and clean tab'}`)

  for (const movedIndex of [0, 1]) {
    const folder = join(samples, movedIndex === 0 ? 'move-lf' : 'move-crlf')
    await mkdir(folder)
    const drafts = []
    await switchTo(original)
    for (const sample of originals) {
      const path = join(folder, sample.title)
      await writeFile(path, sample.before, { flag: 'wx' })
      const opened = (await action('open', path)).document
      const draft = { ...sample, path, id: opened.id, canonical: opened.path }
      drafts.push(draft)
      await menu('View', 'Source')
      await wait(() => run('return !!document.querySelector("[data-active=true] .cm-content")'), 'Source editor mounted')
      await run('document.querySelector("[data-active=true] .cm-content").focus()')
      await action('selectSource', draft.anchor)
      assert.equal(await run('return document.execCommand("insertText",false,arguments[0])', draft.insert), true)
      await expectDraft(draft, true)
    }
    const moved = drafts[movedIndex]
    const other = drafts[1 - movedIndex]
    await click(getTab(moved))
    await wait(() => run(`return document.querySelector('[data-active=true] .cm-content')
      ?.closest('[data-document-id]')?.dataset.documentId===arguments[0]`, moved.id), 'moved source editor mounted')
    await action('selectSource', moved.anchor, moved.head)
    const selection = { anchor: moved.anchor, head: moved.head }
    const readSelection = () => run('return window.__MARKWRITER_ACCEPTANCE__.sourceInfo()?.selection')
    assert.deepEqual(await readSelection(), selection, 'selected the edited word before moving')
    const revision = (await snapshot()).document.revision
    await moveTab(moved.title)
    await wait(async () => !(await snapshot()).documents.some(doc => doc.id === moved.id), 'source relinquished moved draft')
    // A no-op duplicate open would also leave one owner. Put a clean tab
    // in front so only a real focus request can reactivate the moved draft.
    await switchTo(secondary)
    await expectDraft(moved, true)
    const placeholder = (await action('create')).document
    assert.notEqual(placeholder.id, moved.id)
    await switchTo(original)
    await action('open', moved.path)
    assert.ok(!(await snapshot()).documents.some(doc => doc.path === moved.canonical), 'duplicate open stays in the owning window')

    await switchTo(secondary)
    await expectDraft(moved, true)
    await action('close', placeholder.id)
    const state = await snapshot()
    assert.equal(state.documents.filter(doc => doc.path === moved.canonical).length, 1)
    assert.equal(state.document.revision, revision)
    await wait(() => run('return !!window.__MARKWRITER_ACCEPTANCE__.sourceInfo()'), 'destination source editor mounted')
    assert.deepEqual(await readSelection(), selection, 'destination retained the exact selection')
    await menu('View', 'Compare with Saved Markdown…')
    await wait(() => run(`const dialog = document.querySelector('dialog[open]');
      if (!dialog?.getAttribute('aria-label')?.endsWith(arguments[0])) return false;
      const lines = ['removed','added'].map(kind => [...dialog.querySelectorAll('.comparison-line.'+kind)]);
      return lines.every((matches,index) => matches.length===1 &&
        matches[0].querySelector('code')?.textContent===arguments[index+1] &&
        matches[0].querySelector('small')?.textContent===arguments[3]);`,
    moved.title, firstLine(moved.before), firstLine(moved.edited), moved.ending), 'moved draft comparison has the exact saved/current first line and ending')
    await click('//dialog//button[normalize-space(.)="Close"]')
    await menu('Edit', 'Undo')
    await expectDraft(moved, false)
    await switchTo(original)
    await click(getTab(other))
    await expectDraft(other, true)
    await switchTo(secondary)
    await menu('Edit', 'Redo')
    await expectDraft(moved, true)

    await switchTo(original)
    await expectDraft(other, true)
    await menu('Edit', 'Undo')
    await expectDraft(other, false)
    await switchTo(secondary)
    await expectDraft(moved, true)
    await switchTo(original)
    await menu('Edit', 'Redo')
    await expectDraft(other, true)

    await switchTo(secondary)
    await expectDraft(moved, true)
    await menu('Window', 'Close Window')
    await expectPrompt(moved)
    await click('//dialog//button[normalize-space(.)="Cancel"]')
    await wait(() => run('return !document.querySelector("dialog[open]")'), 'window close canceled with moved draft')
    assert.equal((await handles()).length, 2)
    await expectDraft(moved, true)
    for (const draft of drafts) assert.deepEqual(await readFile(draft.path), Buffer.from(draft.before), `unsaved copy ${draft.title}`)

    await menu('File', 'Save')
    await wait(async () => {
      const doc = (await snapshot()).document
      return doc?.id === moved.id && !doc.isDirty && doc.savedContent === moved.edited
    }, 'moved copy saved through File menu')
    assert.deepEqual(await readFile(moved.path), Buffer.from(moved.edited))
    await menu('File', 'Close Tab')
    await wait(async () => !(await snapshot()).documents.some(doc => doc.id === moved.id), 'saved moved tab closed')
    const reopened = (await action('open', moved.path)).document
    assert.equal(reopened.path, moved.canonical)
    assert.equal(reopened.content, moved.edited)
    assert.equal(reopened.isDirty, false)
    await menu('File', 'Close Tab')
    await wait(async () => !(await snapshot()).documents.some(doc => doc.id === reopened.id), 'reopened moved tab closed')

    await switchTo(original)
    await expectDraft(other, true)
    await menu('File', 'Close Tab')
    await expectPrompt(other)
    await click('//dialog//button[normalize-space(.)="Discard"]')
    await wait(async () => !(await snapshot()).documents.some(doc => doc.id === other.id), 'companion discarded in the original window')
    assert.deepEqual(await readFile(other.path), Buffer.from(other.before))
    assert.deepEqual(await readFile(moved.path), Buffer.from(moved.edited))
    for (const draft of originals) assert.deepEqual(await readFile(join(samples, draft.title)), draft.bytes, `unchanged original ${draft.title}`)
    console.log(`Draft move passed for ${moved.title} (${moved.ending})`)
  }
}

export async function verifyMultiWindow({
  dir, run, click, menu, mode, action, snapshot, wait, restartApplication, windowCommand, pointer,
}) {
  const handles = () => windowCommand('GET', '/handles')
  const switchTo = handle => windowCommand('POST', '', { handle })
  const original = await windowCommand('GET', '')
  assert.deepEqual(await handles(), [original])
  await menu('Window', 'New Window')
  const secondary = await wait(async () => (await handles()).find(handle => handle !== original), 'second native window')
  await switchTo(secondary)
  await wait(() => run('return !!document.querySelector(".app-main")'), 'independent window loaded')
  assert.equal((await snapshot()).documents.length, 0)

  await switchTo(original)
  await menu('Window', 'Show Windows…')
  await wait(() => run('return !!document.querySelector(\'dialog[aria-label="Windows"][open]\')'), 'native window list')
  await run('document.querySelector(\'dialog[aria-label="Windows"]\').dispatchEvent(new Event("cancel", {cancelable:true}))')
  await wait(() => run('return !document.querySelector("dialog[open]")'), 'window list dismissed')

  // Change a global preference with both WebViews live.
  await menu('File', 'Settings…')
  await run(`const select=[...document.querySelectorAll("dialog label")].find(label=>label.textContent.startsWith("Default editor for new documents")).querySelector("select");
    select.value="markdown"; select.dispatchEvent(new Event("change",{bubbles:true}));`)
  await click('//dialog//button[normalize-space(.)="Apply"]')
  await wait(async () => (await snapshot()).config.defaultEditorMode === 'markdown', 'default editor preference saved')
  await switchTo(secondary)
  await wait(async () => (await snapshot()).config.defaultEditorMode === 'markdown', 'preferences reach an existing second window')
  const empty = (await action('create')).document
  assert.equal(empty.mode, 'markdown')
  await action('close', empty.id)

  async function moveTab(title) {
    const point = await run(`const tab=[...document.querySelectorAll('.document-tab [role=tab]')].find(tab=>tab.title.endsWith(arguments[0]));
      tab.scrollIntoView({block:'nearest',inline:'nearest'});
      const bounds=tab.getBoundingClientRect();
      return {x:Math.round(bounds.left+bounds.width/2),y:Math.round(bounds.top+bounds.height/2)};`, title)
    await pointer([{
      type: 'pointer', id: 'move-tab', parameters: { pointerType: 'mouse' }, actions: [
        { type: 'pointerMove', origin: 'viewport', duration: 0, ...point },
        { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 },
      ],
    }])
    await click('//*[@role="menuitem" and normalize-space(.)="Move Tab to Window…"]')
    await wait(() => run(`return [...document.querySelectorAll('dialog[aria-label="Move Tab to Window"][open] .window-list button')]
      .some(button=>button.textContent.trim()!=='New Window' && !button.disabled)`), 'destination window listed')
    const target = '//dialog[@aria-label="Move Tab to Window"]//button[not(@disabled) and normalize-space(.)!="New Window" and normalize-space(.)!="Cancel"]'
    await click(target)
  }

  await verifyDraftMove({ dir, original, secondary, switchTo, handles, moveTab, run, click, menu, action, snapshot, wait })

  const drafts = []
  for (const editorMode of ['Markdown', 'WYSIWYG']) {
    const title = `move-${editorMode.toLowerCase()}.md`
    const path = join(dir, title)
    const before = '# Window transfer\n\nA clean fixture paragraph.\n'
    const change = ` edit-${editorMode.toLowerCase()}`
    await writeFile(path, before)
    await switchTo(original)
    const opened = (await action('open', path)).document
    await mode(editorMode)
    if (editorMode === 'Markdown') {
      await action('selectSource', before.indexOf(' paragraph'))
      await run(`document.querySelector('[data-active=true] .cm-content').focus();
        document.execCommand('insertText',false,arguments[0]);`, change)
    } else {
      await run(`const editor=document.querySelector('[data-active=true] .tiptap').editor;
        editor.chain().focus('end').insertContent(arguments[0]).run();`, change)
    }
    await wait(async () => (await snapshot()).document?.content.includes(change), `${editorMode} source edit`)
    const draft = (await snapshot()).document
    assert.equal(draft.isDirty, true)
    await moveTab(title)
    await wait(async () => !(await snapshot()).documents.some(doc => doc.id === opened.id), 'source tab relinquished after move')
    await action('open', path)
    assert.ok(!(await snapshot()).documents.some(doc => doc.path === opened.path), 'duplicate open must remain in the owning window')

    await switchTo(secondary)
    await wait(async () => (await snapshot()).document?.id === opened.id, 'destination activates moved tab')
    assert.equal((await snapshot()).document.content, draft.content)
    assert.equal((await snapshot()).document.revision, draft.revision)
    assert.equal((await snapshot()).document.mode, draft.mode)
    await mode(editorMode)
    await menu('View', 'Compare with Saved Markdown…')
    await wait(() => run(`const dialog = document.querySelector('dialog[open]');
      return dialog?.getAttribute('aria-label').includes(arguments[0]) &&
        [...dialog.querySelectorAll('.comparison-line.added')].some(line => line.textContent.includes(arguments[1]));`, title, change), 'comparison belongs to the moved draft')
    await switchTo(original)
    assert.equal(await run('return !!document.querySelector("dialog[open]")'), false)
    await switchTo(secondary)
    await click('//dialog//button[normalize-space(.)="Close"]')
    await menu('Edit', 'Undo')
    await wait(async () => (await snapshot()).document.content === before, `${editorMode} Undo after tab move`)
    await menu('Edit', 'Redo')
    await wait(async () => (await snapshot()).document.content === draft.content, `${editorMode} Redo after tab move`)
    drafts.push({ id: draft.id, content: draft.content, path, before })
  }

  await action('checkpointForRestart')
  await restartApplication()
  await wait(async () => (await handles()).length === 2, 'secondary native window restored after restart')
  let recovered
  for (const handle of await handles()) {
    await switchTo(handle)
    await wait(() => run('return !!document.querySelector(".app-main")'), 'restored workspace initialized')
    const state = await snapshot()
    if (state.documents.some(doc => doc.id === drafts[0].id)) recovered = handle
  }
  assert.ok(recovered)
  await switchTo(recovered)
  for (const draft of drafts) {
    assert.equal((await snapshot()).documents.find(doc => doc.id === draft.id)?.content, draft.content)
    assert.equal((await snapshot()).documents.find(doc => doc.id === draft.id)?.isDirty, true)
    assert.equal(await readFile(draft.path, 'utf8'), draft.before)
  }
  await menu('Window', 'Close Window')
  await wait(() => run('return !!document.querySelector(\'dialog[aria-label="Unsaved changes"][open]\')'), 'closing a second window prompts for dirty tabs')
  await click('//dialog//button[normalize-space(.)="Cancel"]')
  await wait(() => run('return !document.querySelector("dialog[open]")'), 'window close canceled')
  assert.equal((await handles()).length, 2)
  const remaining = (await snapshot()).documents
  assert.ok(drafts.every(draft => remaining.some(doc => doc.id === draft.id && doc.isDirty)))

  // Restoring workspace HTML precedes the native acknowledgement that the
  // renderer's quit listener exists, particularly for a large primary window.
  await wait(async () => {
    const windows = await run('return window.__MARKWRITER_ACCEPTANCE__.editorWindows()')
    return windows.length === 2 && windows.every(window => window.ready)
  }, 'restored native windows acknowledged their IPC listeners')
  for (const handle of await handles()) {
    await switchTo(handle)
    await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.canReviewQuit()'), 'restored editor ready to review Quit')
  }
  await switchTo(recovered)
  await menu('File', 'Quit')
  const reviewWindow = await wait(async () => {
    for (const handle of await handles()) {
      await switchTo(handle)
      const detail = await run(`return {
        confirming: !!document.querySelector('dialog[aria-label="Unsaved changes"][open]'),
        error: window.__MARKWRITER_ACCEPTANCE__.snapshot().error
      };`)
      if (detail.confirming) return handle
      if (detail.error?.includes('quit')) throw new Error(detail.error)
    }
    return null
  }, 'app Quit asks a window to review its dirty documents')
  await switchTo(reviewWindow)
  await click('//dialog//button[normalize-space(.)="Cancel"]')
  await wait(() => run('return !document.querySelector("dialog[open]")'), 'coordinated app Quit canceled')
  assert.equal((await handles()).length, 2)
  return [
    'independent windows, window list and shared default editor preference',
    'sample LF and CRLF draft moves preserve single ownership, saved baseline, selection and independent Undo/Redo, with Cancel and exact native Save/reopen',
    'dirty tab moves preserve comparison ownership and Markdown/WYSIWYG Undo and Redo',
    'dirty moved drafts recover in their destination window after interruption and Cancel preserves the window and app',
  ]
}
