import { useEffect, useRef, useState } from 'react'
import type { AvailableUpdate, UpdateCheckResult } from '../lib/useUpdateChecks'
import type { UpdateChoiceAction } from '../lib/preferences'
import { Modal } from './Modal'

type State = { kind: 'checking' } | UpdateCheckResult | { kind: 'error' }

function retryMessage(state: State) {
  switch (state.kind) {
    case 'networkUnavailable': return 'Could not reach the release service. Check your connection and try again.'
    case 'rateLimited': return 'Could not check for updates. GitHub is limiting requests. Wait before trying again.'
    case 'incomplete': return 'Could not check for updates. The release list was incomplete. Try again later.'
    case 'serviceUnavailable': return 'Could not check for updates. The release service is unavailable. Try again later.'
    case 'error': return 'Could not check for updates. Try again later.'
    default: return null
  }
}

export function UpdateDialog({ check, initialUpdate, onAvailable, onChoice, openLink, onClose, fallbackFocus }: {
  check: () => Promise<UpdateCheckResult>
  initialUpdate?: AvailableUpdate
  onAvailable?: (update: AvailableUpdate) => void
  onChoice?: (update: AvailableUpdate, action: UpdateChoiceAction) => Promise<void>
  openLink: (version: string, url: string) => Promise<void>
  onClose: () => void
  fallbackFocus?: () => void
}) {
  const [state, setState] = useState<State>(initialUpdate ?? { kind: 'checking' })
  const [attempt, setAttempt] = useState(0)
  const closeButton = useRef<HTMLButtonElement>(null)
  const failure = retryMessage(state)
  const [pending, setPending] = useState<'download' | 'choice' | null>(null)
  const operation = useRef<typeof pending>(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    if (initialUpdate) return
    let cancelled = false
    setState({ kind: 'checking' })
    void check().then(result => {
      if (cancelled) return
      setState(result)
      if (result.kind === 'available') onAvailable?.(result)
    }).catch(() => {
      if (!cancelled) setState({ kind: 'error' })
    })
    return () => { cancelled = true }
  }, [attempt, check, initialUpdate, onAvailable])

  const retry = () => {
    // The retry button disappears during discovery. Keep focus inside the modal.
    closeButton.current?.focus()
    setState({ kind: 'checking' })
    setAttempt(value => value + 1)
  }

  const run = async (kind: NonNullable<typeof pending>, action: () => Promise<void>) => {
    if (operation.current) return
    operation.current = kind
    setPending(kind)
    setActionError('')
    try {
      await action()
      if (kind === 'choice') onClose()
    } catch {
      setActionError(kind === 'choice'
        ? 'Could not save your update choice. Try again.'
        : 'Could not open the browser. Try again.')
    } finally {
      operation.current = null
      setPending(null)
    }
  }
  const handOff = (update: AvailableUpdate) => run('download', () =>
    openLink(update.version, update.installer.kind === 'available' ? update.installer.url : update.releasePageUrl))
  const close = () => { if (operation.current !== 'choice') onClose() }

  return <Modal title="Check for Updates" onClose={close} fallbackFocus={fallbackFocus}>
    <div role="status" aria-live="polite">
      {state.kind === 'checking' && <p>Checking for updates…</p>}
      {state.kind === 'current' && <p>{`Version ${state.version} is up to date.`}</p>}
      {state.kind === 'available' && <>
        <p>{`Version ${state.version} is available (installed: ${state.currentVersion}).`}</p>
        {state.installer.kind === 'unavailable' && <p>{state.installer.reason === 'unsupportedPlatform'
          ? 'Installer matching is unavailable for this platform.'
          : 'This release has no matching installer for this platform.'}</p>}
      </>}
      {failure && <p>{failure}</p>}
      {state.kind === 'unsupported' && <p>Updates are unavailable: {state.reason}</p>}
    </div>
    {actionError && <p role="alert">{actionError}</p>}
    <div className="dialog-actions update-dialog-actions">
      <button ref={closeButton} type="button" disabled={pending === 'choice'} onClick={close}>Close</button>
      {failure && <button type="button" onClick={retry}>Retry</button>}
      {state.kind === 'available' && onChoice && <>
        <button type="button" disabled={pending !== null} onClick={() => void run('choice', () => onChoice(state, 'skip'))}>
          Skip This Release
        </button>
        <button type="button" disabled={pending !== null} onClick={() => void run('choice', () => onChoice(state, 'remind'))}>
          Remind Me Later
        </button>
      </>}
    </div>
    {state.kind === 'available' && <div className="dialog-actions">
      <button type="button" disabled={pending !== null} onClick={() => void handOff(state)}>
        {state.installer.kind === 'available' ? 'Open installer download' : 'Open release page'}
      </button>
    </div>}
  </Modal>
}
