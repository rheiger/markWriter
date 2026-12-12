import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { UpdateDialog } from './UpdateDialog'
import type { AvailableUpdate, UpdateCheckResult } from '../lib/useUpdateChecks'

HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }

const available: AvailableUpdate = {
  kind: 'available',
  currentVersion: '2.12.2',
  version: '2.13.1',
  releasePageUrl: 'https://github.com/rheiger/markWriter/releases/tag/v2.13.1',
  installer: { kind: 'available', url: 'https://github.com/rheiger/markWriter/releases/download/v2.13.1/MarkWriter-2.13.1-macos-arm64.dmg' },
}

it('hands the matching installer to the browser after the user chooses it', async () => {
  const openLink = vi.fn().mockResolvedValue(undefined)
  render(<UpdateDialog check={async () => available} openLink={openLink} onClose={vi.fn()} />)
  const download = await screen.findByRole('button', { name: 'Open installer download' })
  expect(screen.getByRole('status')).toHaveTextContent('Version 2.13.1 is available (installed: 2.12.2).')
  expect(openLink).not.toHaveBeenCalled()
  fireEvent.click(download)
  await waitFor(() => expect(openLink).toHaveBeenCalledWith('2.13.1', available.installer.kind === 'available' && available.installer.url))
})

it.each([
  ['missingInstaller', 'This release has no matching installer for this platform.'],
  ['unsupportedPlatform', 'Installer matching is unavailable for this platform.'],
] as const)('offers the release page for %s', async (reason, message) => {
  const openLink = vi.fn().mockResolvedValue(undefined)
  const check = vi.fn()
  render(<UpdateDialog check={check} initialUpdate={{ ...available, installer: { kind: 'unavailable', reason } }} openLink={openLink} onClose={vi.fn()} />)
  expect(screen.getByRole('status')).toHaveTextContent(message)
  expect(check).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open release page' }))
  await waitFor(() => expect(openLink).toHaveBeenCalledWith('2.13.1', available.releasePageUrl))
})

it('makes a failed browser handoff retryable without exposing raw errors', async () => {
  const openLink = vi.fn().mockRejectedValueOnce(new Error('private OS path')).mockResolvedValueOnce(undefined)
  render(<UpdateDialog check={vi.fn()} initialUpdate={available} openLink={openLink} onClose={vi.fn()} />)
  const download = screen.getByRole('button', { name: 'Open installer download' })
  fireEvent.click(download)
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not open.*Try again/)
  expect(screen.queryByText(/private OS path/)).toBeNull()
  fireEvent.click(download)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(openLink).toHaveBeenCalledTimes(2)
})

it('shows a failure without exposing a raw network or server error', async () => {
  render(<UpdateDialog check={async () => { throw new Error('private URL and token') }} openLink={vi.fn()} onClose={vi.fn()} />)
  expect(await screen.findByText(/Could not check/)).toBeVisible()
  expect(screen.queryByText(/private URL/)).toBeNull()
})

it('ignores a stale check when the checker changes', async () => {
  let finish!: (result: UpdateCheckResult) => void
  const first = () => new Promise<UpdateCheckResult>(resolve => { finish = resolve })
  const second = async (): Promise<UpdateCheckResult> => ({ kind: 'current', version: '2.12.2' })
  const view = render(<UpdateDialog check={first} openLink={vi.fn()} onClose={vi.fn()} />)
  view.rerender(<UpdateDialog check={second} openLink={vi.fn()} onClose={vi.fn()} />)
  expect(await screen.findByText(/2.12.2 is up to date/)).toBeVisible()
  finish(available)
  await waitFor(() => expect(screen.queryByText(/2.13.1/)).toBeNull())
})

it.each([
  ['Skip This Release', 'skip'],
  ['Remind Me Later', 'remind'],
] as const)('saves %s before dismissing the dialog', async (name, action) => {
  const onChoice = vi.fn().mockRejectedValueOnce(new Error('unwritable preferences')).mockResolvedValueOnce(undefined)
  const onClose = vi.fn()
  const openLink = vi.fn()
  render(<UpdateDialog check={vi.fn()} initialUpdate={available} openLink={openLink} onChoice={onChoice} onClose={onClose} />)

  fireEvent.click(screen.getByRole('button', { name }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your update choice. Try again.')
  expect(onClose).not.toHaveBeenCalled()
  expect(openLink).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(onChoice).toHaveBeenLastCalledWith(available, action)
  expect(openLink).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Upgrade Now' })).toBeNull()
})

it.each([
  ['rateLimited', 'GitHub is limiting requests'],
  ['incomplete', 'The release list was incomplete'],
  ['serviceUnavailable', 'The release service is unavailable'],
] as const)('does not offer downloads or a current verdict for %s', async (kind, message) => {
  render(<UpdateDialog check={async () => ({ kind })} openLink={vi.fn()} onClose={vi.fn()} />)
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(message))
  expect(screen.getByRole('status')).not.toHaveTextContent('up to date')
  expect(screen.queryByRole('button', { name: /^Open / })).not.toBeInTheDocument()
})

it.each([
  'networkUnavailable', 'rateLimited', 'serviceUnavailable', 'incomplete', 'error',
] as const)('retries %s in place and only offers a download after successful discovery', async kind => {
  const next = Promise.withResolvers<UpdateCheckResult>()
  const check = vi.fn<() => Promise<UpdateCheckResult>>()
  if (kind === 'error') check.mockRejectedValueOnce(new Error('private connection error'))
  else check.mockResolvedValueOnce({ kind })
  check.mockReturnValueOnce(next.promise)
  const onAvailable = vi.fn()
  const openLink = vi.fn()
  render(<UpdateDialog check={check} onAvailable={onAvailable} openLink={openLink} onClose={vi.fn()} />)
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getByRole('status')).not.toHaveTextContent(/private|up to date|is available/)
  expect(screen.queryByRole('button', { name: /^Open / })).toBeNull()
  expect(check).toHaveBeenCalledOnce()
  retry.focus()
  fireEvent.click(retry)
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('Checking for updates…')
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(check).toHaveBeenCalledTimes(2)
  next.resolve(available)
  expect(await screen.findByRole('button', { name: 'Open installer download' })).toBeVisible()
  expect(onAvailable).toHaveBeenCalledExactlyOnceWith(available)
  expect(openLink).not.toHaveBeenCalled()
})

it('ignores a retry that settles after the user closes the dialog', async () => {
  const next = Promise.withResolvers<UpdateCheckResult>()
  const check = vi.fn().mockResolvedValueOnce({ kind: 'networkUnavailable' }).mockReturnValueOnce(next.promise)
  const onAvailable = vi.fn()
  const view = render(<UpdateDialog check={check} onAvailable={onAvailable} openLink={vi.fn()} onClose={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  view.unmount()
  next.resolve(available)
  await next.promise
  expect(onAvailable).not.toHaveBeenCalled()
})

it('does not retry or offer downloads for a browser-only session', async () => {
  render(<UpdateDialog check={async () => ({ kind: 'unsupported', reason: 'Open the desktop app.' })}
    openLink={vi.fn()} onClose={vi.fn()} />)
  expect(await screen.findByText(/Updates are unavailable/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /^(Retry|Open )/ })).toBeNull()
})
