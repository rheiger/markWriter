import { readFileSync } from 'node:fs'
import { act, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import App from './App'
import { applyPreferences } from './lib/persistence'
import { defaultConfig } from './lib/preferences'
import { useAppStore, type Document } from './store/useAppStore'

const gutterSource = readFileSync('../tools/fixtures/editor-gutters/source.md', 'utf8')

const doc = (id: string, title: string, content: string): Document => ({
  id, title, content, revision: 4, isDirty: true, lastModified: new Date(0),
})

function openViewMenu(view: RenderResult) {
  const trigger = view.getByRole('button', { name: 'View' })
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
}

function toggleItem(view: RenderResult) {
  openViewMenu(view)
  return view.getByRole('menuitemcheckbox', { name: 'Line Numbers' })
}

function selectView(view: RenderResult, name: string) {
  openViewMenu(view)
  fireEvent.click(view.getByRole('button', { name }))
}

beforeEach(() => {
  useAppStore.setState({
    config: defaultConfig, documents: [], fileViews: {}, currentDocument: null,
    error: null, pendingClose: null, pendingDiskReload: null,
  })
})

// Each case drives four complete editor views and mounts a second window.
it.each([true, false])('uses the saved default %s until a window overrides it', { timeout: 15_000 }, async saved => {
  const lf = doc('lf', 'LF fixture', gutterSource)
  const crlf = doc('crlf', 'CRLF fixture', gutterSource.replace(/\n$/, '').replaceAll('\n', '\r\n'))
  const state = useAppStore.getState
  state().setCurrentDocument(crlf)
  state().setCurrentDocument(lf)
  await applyPreferences({ ...state().config, defaultLineNumbers: saved })
  const firstWindow = render(<App />)
  const override = !saved
  expect(toggleItem(firstWindow)).toHaveAttribute('aria-checked', String(saved))

  fireEvent.click(toggleItem(firstWindow))
  expect(toggleItem(firstWindow)).toHaveAttribute('aria-checked', String(override))
  expect(state().config.defaultLineNumbers).toBe(saved)

  selectView(firstWindow, 'Source')
  await waitFor(() => expect(firstWindow.container.querySelector('[data-active=true] .cm-editor')).toBeVisible())
  expect(Boolean(firstWindow.container.querySelector('[data-active=true] .cm-lineNumbers'))).toBe(override)
  selectView(firstWindow, 'Split')
  const splitPreview = await firstWindow.findByRole('region', { name: 'Read-only Markdown preview' })
  expect(Boolean(firstWindow.container.querySelector('[data-active=true] .cm-lineNumbers'))).toBe(override)
  expect(splitPreview.parentElement?.querySelector('.rendered-line-numbers')).toBeNull()
  selectView(firstWindow, 'Preview')
  const preview = await firstWindow.findByRole('region', { name: 'Read-only Markdown preview' })
  const previewGutter = () => preview.parentElement?.querySelector('.rendered-line-numbers')
  expect(Boolean(previewGutter())).toBe(override)
  expect(toggleItem(firstWindow)).toHaveAttribute('aria-checked', String(override))
  fireEvent.click(toggleItem(firstWindow))
  expect(Boolean(previewGutter())).toBe(saved)
  expect(toggleItem(firstWindow)).toHaveAttribute('aria-checked', String(saved))
  fireEvent.click(toggleItem(firstWindow))

  fireEvent.click(firstWindow.getByRole('tab', { name: /CRLF fixture/ }))
  selectView(firstWindow, 'WYSIWYG')
  await waitFor(() => expect(firstWindow.container.querySelector('[data-active=true] .tiptap')).toBeVisible())
  expect(Boolean(firstWindow.container.querySelector('[data-active=true] .rendered-line-numbers'))).toBe(override)

  for (const next of [override, saved]) {
    await act(() => applyPreferences({ ...state().config, defaultLineNumbers: next }))
    expect(toggleItem(firstWindow)).toHaveAttribute('aria-checked', String(override))
  }
  expect(state().documents).toMatchObject([crlf, lf])
  firstWindow.unmount()

  const newWindow = render(<App />)
  expect(toggleItem(newWindow)).toHaveAttribute('aria-checked', String(saved))
  await act(() => applyPreferences({ ...state().config, defaultLineNumbers: override }))
  expect(toggleItem(newWindow)).toHaveAttribute('aria-checked', String(override))
})
