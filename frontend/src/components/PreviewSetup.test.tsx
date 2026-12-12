import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { PreviewSetup } from './PreviewSetup'
import { MenuBar } from './MenuBar'
import { HelpDialog } from './HelpDialog'
import { version as buildVersion } from '../../package.json'
import { defaultConfig } from '../lib/preferences'
import { previewTestFile, type PreviewDiagnostics, type PreviewSetupStatus } from '../lib/previewSetup'
import { useAppStore } from '../store/useAppStore'

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => true),
  invoke: vi.fn(),
  Channel: class { onmessage = (_value: unknown) => {} },
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main' }) }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn().mockResolvedValue('2.36.5') }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(), open: vi.fn() }))

const originalAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent')
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
const originalShowModal = HTMLDialogElement.prototype.showModal

const cleanStatus: PreviewSetupStatus = {
  distribution: 'Debian', distributionVersion: '13', architecture: 'x86_64', desktop: ['GNOME'],
  fileManagers: ['nautilus', 'dolphin'], target: 'debian13', sushiRequiredVersion: '46.0-2', sushiPackage: 'installed',
  sushiViewer: 'absent', dolphinPackage: 'missing', dolphinPreference: 'notListed',
}
const noFailures: PreviewDiagnostics = { failures: { sushi: null, dolphin: null }, storageUnavailable: false }
const failure: NonNullable<PreviewDiagnostics['failures']['sushi']> = {
  id: '00000000-0000-0000-0000-000000000001',
  diagnostic: { step: 'enableViewer', reason: 'viewerConflict', exitStatus: 1 },
}
const props = { open: true, onOpen: vi.fn(), onClose: vi.fn(), version: '2.36.5' }
let status: PreviewSetupStatus
let diagnostics: PreviewDiagnostics
let diagnosticsChanged: (() => void) | undefined
let failProbe: boolean

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (X11; Linux x86_64)' })
  vi.mocked(isTauri).mockReturnValue(true)
  status = cleanStatus
  diagnostics = noFailures
  diagnosticsChanged = undefined
  failProbe = false
  vi.mocked(listen).mockImplementation(async (name, handler) => {
    if (name === 'preview-setup-changed') {
      diagnosticsChanged = () => handler({ event: name, id: 1, payload: undefined })
    }
    return vi.fn()
  })
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'preview_setup_status') {
      if (failProbe) throw new Error('/home/synthetic-user/private-file')
      return status
    }
    if (command === 'preview_setup_diagnostics') return diagnostics
    if (command === 'preview_setup_confirm_test' && args && 'addon' in args) {
      diagnostics = { ...diagnostics, failures: { ...diagnostics.failures, [String(args.addon)]: null } }
    }
    return undefined
  })
  useAppStore.setState({ config: { ...defaultConfig, automaticUpdateChecks: false } })
})

afterEach(() => {
  cleanup()
  HTMLDialogElement.prototype.showModal = originalShowModal
  if (originalAgent) Object.defineProperty(navigator, 'userAgent', originalAgent)
  else Reflect.deleteProperty(navigator, 'userAgent')
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
  else Reflect.deleteProperty(navigator, 'clipboard')
  vi.clearAllMocks()
})

it('opens the dialog via Linux Help and shows independent companions for Files and Dolphin in GNOME', async () => {
  const owner = { id: 'preview-setup-owner', title: 'Current draft', content: '# Keep this draft', isDirty: true, lastModified: new Date(0) }
  useAppStore.setState({ currentDocument: owner, documents: [owner] })
  render(<MenuBar />)
  expect(invoke).not.toHaveBeenCalledWith('preview_setup_status')
  const help = screen.getByRole('button', { name: 'Help', exact: true })
  help.focus()
  fireEvent.click(help)
  const entry = screen.getByRole('button', { name: 'Preview Setup…' })
  entry.focus()
  fireEvent.click(entry)
  const dialog = await screen.findByRole('dialog', { name: 'Preview Setup' })
  expect(await within(dialog).findByText('Debian 13')).toBeVisible()
  expect(within(dialog).getByText('GNOME Files (Nautilus), Dolphin')).toBeVisible()
  expect(within(dialog).getByText(`MarkWriter-${buildVersion}-debian-13-x64-sushi-preview.zip`)).toBeVisible()
  expect(within(dialog).getByText(/debian-13-x64-dolphin-preview\.deb/)).toBeVisible()
  expect(within(dialog).getByRole('textbox', { name: 'Sample Markdown' })).toHaveValue(previewTestFile)
  expect(within(dialog).getByText('46.0-2')).toBeVisible()
  expect(invoke).not.toHaveBeenCalledWith('open_update_link', expect.anything())
  fireEvent.click(within(dialog).getByRole('button', { name: 'Open companion downloads' }))
  expect(invoke).toHaveBeenCalledWith('open_update_link', {
    version: buildVersion, url: `https://github.com/rheiger/markWriter/releases/tag/v${buildVersion}`,
  })
  const recheck = within(dialog).getByRole('button', { name: 'Recheck setup' })
  const sample = within(dialog).getByRole('textbox', { name: 'Sample Markdown' })
  sample.focus()
  fireEvent.keyDown(sample, { key: 'Tab' })
  expect(recheck).toHaveFocus()
  fireEvent.keyDown(recheck, { key: 'Tab', shiftKey: true })
  expect(sample).toHaveFocus()
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog', { name: 'Preview Setup' })).toBeNull()
  expect(help).toHaveFocus()
  expect(useAppStore.getState().currentDocument).toBe(owner)
})

it.each([
  { native: true, agent: 'Windows', help: 'Help' },
  { native: false, agent: 'Linux x86_64', help: 'Help' },
  { native: true, agent: 'Macintosh', help: null },
])('guards setup to the native Linux menu ($native, $agent)', async ({ native, agent, help }) => {
  vi.mocked(isTauri).mockReturnValue(native)
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: `Mozilla/5.0 (${agent})` })
  render(<MenuBar />)
  if (help) fireEvent.click(screen.getByRole('button', { name: help, exact: true }))
  expect(screen.queryByRole('button', { name: 'Preview Setup…' })).toBeNull()
  await act(async () => {})
  expect(invoke).not.toHaveBeenCalledWith('preview_setup_status')
  expect(invoke).not.toHaveBeenCalledWith('preview_setup_diagnostics')
})

it('shows an unsupported machine and useful offline instructions when no managers are detected', async () => {
  status = {
    ...cleanStatus, distribution: 'Red Hat Enterprise Linux', distributionVersion: '10',
    architecture: 'aarch64', desktop: [], fileManagers: [], target: null,
    sushiRequiredVersion: null, sushiPackage: 'unknown', sushiViewer: 'unknown', dolphinPackage: 'unknown',
  }
  render(<PreviewSetup {...props} />)
  expect(await screen.findByText('Red Hat Enterprise Linux 10')).toBeVisible()
  expect(screen.getByText('None detected')).toBeVisible()
  expect(screen.getByText(/no matching Linux preview add-on/)).toBeVisible()
  expect(screen.getByText('sha256sum --ignore-missing -c SHA256SUMS')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Sample Markdown' })).toHaveAttribute('readonly')
})

it('offers recheck after a probe failure with a usable offline test file', async () => {
  failProbe = true
  render(<PreviewSetup {...props} />)
  expect(await screen.findByText(/Could not check this system/)).toBeVisible()
  expect(screen.queryByText(/synthetic-user/)).toBeNull()
  expect(screen.getByRole('textbox', { name: 'Sample Markdown' })).toBeVisible()
  failProbe = false
  fireEvent.click(screen.getByRole('button', { name: 'Recheck setup' }))
  expect(await screen.findByText('Debian 13')).toBeVisible()
})

it('retains an existing failure on reopen, copies a fixed-field log and offers a keyboard fallback', async () => {
  diagnostics = { ...noFailures, failures: { sushi: failure, dolphin: null } }
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('clipboard is denied'))
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const first = render(<PreviewSetup {...props} open={false} />)
  expect(await screen.findByText(/Preview setup needs attention for GNOME Files/)).toBeVisible()
  expect(invoke).not.toHaveBeenCalledWith('preview_setup_status')
  first.unmount()

  render(<PreviewSetup {...props} />)
  const log = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'GNOME Files / Sushi diagnostic log' })
  expect(log).toHaveAttribute('readonly')
  log.focus()
  expect(log.selectionStart).toBe(0)
  expect(log.selectionEnd).toBe(log.value.length)
  expect(log.value.length).toBeLessThan(1024)
  expect(log.value).toMatch(/Step: Enable viewer\nReason: A viewer already exists or has been modified.*\nExit status: 1/)
  expect(log.value).not.toContain(failure.id)
  expect(screen.queryByRole('button', { name: /confirm test passed/i })).toBeNull()
  const copy = screen.getByRole('button', { name: 'Copy log for GNOME Files / Sushi' })
  fireEvent.click(copy)
  expect(await screen.findByText('Diagnostic copied.')).toBeVisible()
  expect(writeText).toHaveBeenLastCalledWith(log.value)
  fireEvent.click(copy)
  expect(await screen.findByRole('alert')).toHaveTextContent('press Ctrl+C')
  expect(log).toBeVisible()
})

it('rechecks, requires a successful test confirmation, and clears only that companion warning', async () => {
  diagnostics = { ...noFailures, failures: { sushi: failure, dolphin: { ...failure, id: '00000000-0000-0000-0000-000000000002' } } }
  render(<PreviewSetup {...props} />)
  expect(await screen.findByText('Matching user viewer is absent.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Confirm test passed for GNOME Files / Sushi' })).toBeNull()
  status = { ...status, sushiViewer: 'matching' }
  fireEvent.click(screen.getByRole('button', { name: 'Recheck setup' }))
  const confirm = await screen.findByRole('button', { name: 'Confirm test passed for GNOME Files / Sushi' })
  expect(screen.getByRole('heading', { name: 'GNOME Files / Sushi setup failed' })).toBeVisible()
  fireEvent.click(confirm)
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'GNOME Files / Sushi setup failed' })).toBeNull())
  expect(invoke).toHaveBeenCalledWith('preview_setup_confirm_test', { addon: 'sushi', failureId: failure.id })
  expect(screen.getByRole('heading', { name: 'Dolphin thumbnails setup failed' })).toBeVisible()
  expect(screen.getByText('Preview setup needs attention for Dolphin thumbnails.')).toBeVisible()
})

it('refreshes the launch warning on an optional installation failure reported by another window', async () => {
  render(<PreviewSetup {...props} open={false} />)
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('preview_setup_diagnostics'))
  expect(screen.queryByRole('button', { name: 'Open Preview Setup' })).toBeNull()
  diagnostics = { ...noFailures, failures: { sushi: failure, dolphin: null } }
  act(() => diagnosticsChanged?.())
  expect(await screen.findByRole('button', { name: 'Open Preview Setup' })).toBeVisible()
})

it('finds Linux setup and removal in bundled searchable Help', () => {
  render(<HelpDialog onClose={vi.fn()} />)
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search help' }), { target: { value: 'Dolphin Sushi' } })
  expect(screen.getByRole('heading', { name: 'Linux file manager previews' })).toBeVisible()
  expect(screen.getByText(/sh \.\/install\.sh disable/)).toBeVisible()
  expect(screen.getByText(/remove only markwriter-dolphin-preview/)).toBeVisible()
})
