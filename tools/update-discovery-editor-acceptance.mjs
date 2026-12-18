import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyEditorDuringDiscovery({ dir, run, wait, check }) {
  const first = join(dir, 'first-synthetic-tab.md')
  const active = join(dir, 'synthetic-update-draft.md')
  const initial = '# Synthetic update draft\n\nA paragraph with stable text.\n'
  await writeFile(first, '# Independent tab\n')
  await writeFile(active, initial)
  for (const file of [first, active]) {
    await run('return window.__MARKWRITER_ACCEPTANCE__.open(arguments[0])', file)
  }
  const editable = 'document.querySelector("[data-active=true] .tiptap")'
  await wait(() => run(`return !!(${editable})?.editor`), 'synthetic draft editor ready')
  await run(`return (${editable}).editor.chain().focus('end').insertContent(' Unsaved change.').run()`)
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.snapshot().document?.isDirty'), 'synthetic draft has an unsaved edit')
  await run(`const node = ${editable}; node.editor.commands.setTextSelection({from: 3, to: 8}); node.focus()`)
  const capture = () => run(`const node = ${editable};
    const {documents, document: active} = window.__MARKWRITER_ACCEPTANCE__.snapshot();
    const {from, to} = node.editor.state.selection;
    return {tabs: documents.map(doc => doc.id), id: active.id, content: active.content, revision: active.revision,
      dirty: active.isDirty, focus: node.ownerDocument.activeElement === node, from, to}`)
  const draft = await capture()
  assert.ok(draft.dirty && draft.focus)
  assert.equal(draft.to - draft.from, 5)
  assert.ok(draft.tabs.length > 1)
  for (const outcome of ['available', 'networkUnavailable']) {
    await check(outcome)
    assert.deepEqual(await capture(), draft, `editor state after background discovery returned ${outcome}`)
  }
  assert.equal(await run(`return (${editable}).editor.commands.undo()`), true)
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.snapshot().document?.content === arguments[0]', initial), 'undo retains exact original Markdown')
  assert.equal(await run(`return (${editable}).editor.commands.redo()`), true)
  await wait(() => run('return window.__MARKWRITER_ACCEPTANCE__.snapshot().document?.content === arguments[0]', draft.content), 'redo retains the unsaved Markdown')
}
