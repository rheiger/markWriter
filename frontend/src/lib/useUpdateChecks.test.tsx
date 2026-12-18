import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useUpdateChecks, type AvailableUpdate, type UpdateCheckResult } from './useUpdateChecks'
import { useAppStore } from '../store/useAppStore'
import { defaultConfig } from './preferences'

const day = 24 * 60 * 60 * 1000
const available = (version: string): AvailableUpdate => ({
  kind: 'available',
  currentVersion: '2.12.2',
  version,
  releasePageUrl: 'https://github.com/rheiger/markWriter/releases/tag/v' + version,
  installer: { kind: 'unavailable', reason: 'missingInstaller' },
})

function discovered(result: UpdateCheckResult, scan = 1, nextCheckAt = Date.now() + day) {
  return { nextCheckAt, completed: { result, scan } }
}

function coordinator() {
  return {
    automatic: vi.fn(async (_reminder?: number) => discovered(available('2.13.1'))),
    manual: vi.fn(async (): Promise<UpdateCheckResult> => ({ kind: 'current', version: '2.12.2' })),
    claimNotice: vi.fn(async (_scan: number, _version: string) => true),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  useAppStore.setState({ updateChoices: {}, config: defaultConfig })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('polls at the shared deadline and leaves a declined notice dismissed', async () => {
  const native = coordinator()
  const alreadyScheduled = Date.now() + day / 2
  native.automatic.mockResolvedValueOnce(discovered(available('2.13.1'), 1, alreadyScheduled))
  native.claimNotice.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const { result } = renderHook(() => useUpdateChecks(true, native))
  await act(async () => {})
  expect(result.current.notice?.version).toBe('2.13.1')
  act(() => result.current.dismissNotice())
  await act(async () => vi.advanceTimersByTimeAsync(day / 2 - 1))
  expect(native.automatic).toHaveBeenCalledOnce()
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(native.automatic).toHaveBeenCalledTimes(2)
  expect(result.current.notice).toBeNull()
})

it('refreshes the installer action in an existing same-version notice', async () => {
  const native = coordinator()
  native.claimNotice.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  const { result } = renderHook(() => useUpdateChecks(true, native))
  await act(async () => {})
  expect(result.current.notice?.installer.kind).toBe('unavailable')
  const installer = { kind: 'available', url: 'https://github.com/rheiger/markWriter/releases/download/v2.13.1/MarkWriter-2.13.1-ubuntu-26.04-x64.deb' } as const
  native.automatic.mockResolvedValueOnce(discovered({ ...available('2.13.1'), installer }, 2))
  await act(async () => vi.advanceTimersByTimeAsync(day))
  expect(result.current.notice?.installer).toEqual(installer)
})

it('keeps manual checks available during opt-out and ignores a late result', async () => {
  const native = coordinator()
  const pending = Promise.withResolvers<ReturnType<typeof discovered>>()
  native.automatic.mockReturnValueOnce(pending.promise)
  const { result, rerender } = renderHook(enabled => useUpdateChecks(enabled, native), { initialProps: false })
  await act(async () => vi.advanceTimersByTimeAsync(day))
  expect(native.automatic).not.toHaveBeenCalled()
  rerender(true)
  expect(native.automatic).toHaveBeenCalledOnce()
  rerender(false)
  await act(async () => pending.resolve(discovered(available('2.13.1'))))
  expect(native.claimNotice).not.toHaveBeenCalled()
  expect(result.current.notice).toBeNull()
  await expect(result.current.check()).resolves.toEqual({ kind: 'current', version: '2.12.2' })
  await act(async () => vi.advanceTimersByTimeAsync(day))
  expect(native.automatic).toHaveBeenCalledOnce()
})

it('suppresses a saved skip while allowing manual discovery and later eligible releases', async () => {
  useAppStore.setState({ updateChoices: { '2.13.1': { kind: 'skip' } } })
  const native = coordinator()
  native.manual.mockResolvedValueOnce(available('2.13.1'))
  const { result } = renderHook(() => useUpdateChecks(true, native))
  await act(async () => {})
  expect(native.claimNotice).not.toHaveBeenCalled()
  expect(result.current.notice).toBeNull()
  await expect(result.current.check()).resolves.toEqual(available('2.13.1'))
  native.automatic.mockResolvedValueOnce(discovered(available('2.13.2'), 2))
  await act(async () => vi.advanceTimersByTimeAsync(day))
  expect(result.current.notice?.version).toBe('2.13.2')
})

it('clears the notice when another window saves a reminder and polls when it is due', async () => {
  const native = coordinator()
  const { result } = renderHook(() => useUpdateChecks(true, native))
  await act(async () => {})
  expect(result.current.notice?.version).toBe('2.13.1')
  const until = Date.now() + day / 2
  act(() => useAppStore.setState({ updateChoices: { '2.13.1': { kind: 'remind', until } } }))
  expect(result.current.notice).toBeNull()
  await act(async () => vi.advanceTimersByTimeAsync(day / 2 - 1))
  expect(native.automatic).toHaveBeenCalledOnce()
  native.automatic.mockResolvedValueOnce(discovered(available('2.13.1'), 2))
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(native.automatic).toHaveBeenLastCalledWith(until)
  expect(native.claimNotice).toHaveBeenLastCalledWith(2, '2.13.1')
  expect(result.current.notice?.version).toBe('2.13.1')
})

it.each(['networkUnavailable', 'rateLimited', 'incomplete', 'serviceUnavailable'] as const)(
  'keeps automatic %s quiet and preserves fresh manual checks and the next scheduled check', async kind => {
    const native = coordinator()
    const nextCheckAt = Date.now() + day
    native.automatic.mockResolvedValueOnce(discovered({ kind }, 1, nextCheckAt))
    const { result } = renderHook(() => useUpdateChecks(true, native))
    await act(async () => vi.advanceTimersByTimeAsync(day / 2))
    expect(result.current.notice).toBeNull()
    await result.current.check()
    await result.current.check()
    expect(native.manual).toHaveBeenCalledTimes(2)
    expect(native.automatic).toHaveBeenCalledOnce()
    await act(async () => vi.advanceTimersByTimeAsync(day / 2))
    expect(native.automatic).toHaveBeenCalledTimes(2)
    expect(result.current.notice?.version).toBe('2.13.1')
  },
)
