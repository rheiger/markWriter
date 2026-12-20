import { createRef } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { HelpDialog } from './HelpDialog'
import { useAppStore } from '../store/useAppStore'

HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }

it('navigates bundled topics and searches their content without changing the document', () => {
  useAppStore.getState().setCurrentDocument({ id: 'help-test', title: 'Help test', content: '# Keep this', isDirty: false, lastModified: new Date() })
  const original = useAppStore.getState().currentDocument
  render(<HelpDialog onClose={vi.fn()} />)

  expect(screen.getByRole('heading', { name: 'Getting started' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Code and diagrams' }))
  expect(screen.getByRole('heading', { name: 'Code and diagrams' })).toBeVisible()
  expect(screen.getByText(/```mermaid/)).toBeVisible()

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search help' }), { target: { value: 'ReCoVeRy CoPy' } })
  const topics = within(screen.getByRole('navigation', { name: 'Help topics' }))
  expect(topics.getByRole('button', { name: 'Files and recovery' })).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Files and recovery' })).toBeVisible()
  expect(topics.queryByRole('button', { name: 'Code and diagrams' })).toBeNull()
  expect(useAppStore.getState().currentDocument).toBe(original)
  expect(useAppStore.getState().currentDocument).toMatchObject({ content: '# Keep this', isDirty: false })
})

it('finds Finder RPM limits and the draft and font controls by their menu labels', () => {
  render(<HelpDialog onClose={vi.fn()} />)
  const search = screen.getByRole('searchbox', { name: 'Search help' })
  for (const [query, title, expected] of [
    ['example.spec', 'Code and diagrams', 'first 4 KiB'],
    ['Move Tab to Window', 'Files and recovery', 'selection and Undo history'],
    ['Rendered font', 'Appearance and settings', 'rendered pane of Split'],
  ]) {
    fireEvent.change(search, { target: { value: query } })
    expect(screen.getByRole('heading', { name: title })).toBeVisible()
    expect(screen.getByRole('article')).toHaveTextContent(expected)
  }
})

it('provides an empty search state and returns to all topics when cleared', () => {
  render(<HelpDialog onClose={vi.fn()} />)
  const search = screen.getByRole('searchbox', { name: 'Search help' })
  fireEvent.change(search, { target: { value: 'no-such-help-topic-987' } })
  expect(screen.getByText(/No help topics match/)).toBeVisible()
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getByRole('button', { name: 'Getting started' })).toBeVisible()
})

it('finds reference content and describes the supported math boundary', () => {
  render(<HelpDialog onClose={vi.fn()} />)
  const search = screen.getByRole('searchbox', { name: 'Search help' })
  fireEvent.change(search, { target: { value: 'equation numbering' } })
  expect(screen.getByRole('heading', { name: 'Mathematics' })).toBeVisible()
  expect(screen.getByText(/```math/)).toHaveTextContent('\\frac{a}{b} = c')
  expect(screen.getByText(/Inline dollar delimiters, equation numbering and cross-references are not supported/)).toBeVisible()
  fireEvent.change(search, { target: { value: 'Ctrl+H' } })
  expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible()
  expect(screen.getByRole('cell', { name: 'Ctrl+H' })).toBeVisible()
})

it('finds opt-in system editor choices independently of preview setup', () => {
  render(<HelpDialog onClose={vi.fn()} />)
  const search = screen.getByRole('searchbox', { name: 'Search help' })
  for (const value of ['default editor', 'Open With .markdown', 'Change All', 'Default apps', 'text/markdown']) {
    fireEvent.change(search, { target: { value } })
    expect(screen.getByRole('heading', { name: 'Choose a default editor' })).toBeVisible()
  }
  expect(screen.getByText(/Keep your current default/)).toBeVisible()
  expect(screen.getByText(/Finder also supports .mdown and .mkd/)).toHaveTextContent('preview provider is a separate choice')
  expect(screen.getByText(/Settings → Apps → Default apps/)).toHaveTextContent('Repeat for .markdown')
  expect(screen.getByText(/Always use for this file type/)).toHaveTextContent('.md, .markdown and .mkd')
  expect(screen.getByText(/To switch back/)).toBeVisible()
})

it('contains keyboard focus, closes on Escape and restores the invoking control', () => {
  const close = vi.fn()
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const returnFocusRef = createRef<HTMLButtonElement>()
  Object.defineProperty(returnFocusRef, 'current', { value: trigger })
  const view = render(<HelpDialog onClose={close} returnFocusRef={returnFocusRef} />)
  const search = screen.getByRole('searchbox', { name: 'Search help' })
  const closeButton = screen.getByRole('button', { name: 'Close' })
  expect(search).toHaveFocus()
  fireEvent.keyDown(search, { key: 'Tab', shiftKey: true })
  expect(closeButton).toHaveFocus()
  fireEvent.keyDown(closeButton, { key: 'Tab' })
  expect(search).toHaveFocus()
  fireEvent.keyDown(search, { key: 'Escape', isComposing: true })
  expect(close).not.toHaveBeenCalled()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
  view.unmount()
  expect(trigger).toHaveFocus()
  trigger.remove()
})

it('closes through the Close button and native cancel event', () => {
  const close = vi.fn()
  const view = render(<HelpDialog onClose={close} />)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(close).toHaveBeenCalledOnce()
  view.unmount()
  const cancel = vi.fn()
  render(<HelpDialog onClose={cancel} />)
  fireEvent(screen.getByRole('dialog', { name: 'MarkWriter Help' }), new Event('cancel', { cancelable: true }))
  expect(cancel).toHaveBeenCalledOnce()
})

it('finds the native sample download instructions in the offline guide', () => {
  render(<HelpDialog onClose={vi.fn()} />)

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search help' }), { target: { value: 'download sample files' } })
  expect(screen.getByRole('heading', { name: 'Getting started' })).toBeVisible()
  expect(screen.getByText('1 topic found')).toBeVisible()
  expect(screen.getByText(/Help → Download Sample Files…/)).toBeVisible()
  expect(screen.getByText(/the MarkWriter Samples subfolder in your Downloads folder/)).toBeVisible()
  expect(screen.getByText(/extract the ZIP to a writable folder/i)).toBeVisible()
})
