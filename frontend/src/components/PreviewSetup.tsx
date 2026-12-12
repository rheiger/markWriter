import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { addonNames, canConfirmPreview, describeFailure, diagnosticLog, previewSetup,
  type PreviewAddon, type PreviewDiagnostics, type PreviewFailure, type PreviewSetupStatus } from '../lib/previewSetup'
import { Modal } from './Modal'
import { PreviewInstall, PreviewOffer } from './PreviewInstall'
import { PreviewSetupInstructions } from './PreviewSetupInstructions'
import './PreviewSetup.css'

type SetupProps = {
  open: boolean
  onOpen: () => void
  onClose: () => void
  fallbackFocus?: () => void
  version: string
}

const addons = ['sushi', 'dolphin'] as const
const diagnosticsUnavailable: PreviewDiagnostics = {
  failures: { sushi: null, dolphin: null },
  storageUnavailable: true,
}

function FailureNotice({ addon, failure, ready, refresh }: {
  addon: PreviewAddon
  failure: PreviewFailure
  ready: boolean
  refresh: () => Promise<void>
}) {
  const heading = `preview-failure-${useId().replaceAll(':', '')}`
  const logId = `preview-log-${useId().replaceAll(':', '')}`
  const [copyStatus, setCopyStatus] = useState<'copied' | 'failed' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState(false)
  const { step, reason, exitStatus } = describeFailure(failure)
  const log = diagnosticLog(addon, failure)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(log)
      setCopyStatus('copied')
    } catch {
      setCopyStatus('failed')
    }
  }
  const confirm = async () => {
    setConfirming(true)
    setConfirmError(false)
    try {
      await previewSetup.confirmTest(addon, failure.id)
      await refresh()
    } catch {
      setConfirmError(true)
    } finally {
      setConfirming(false)
    }
  }

  return <section className="preview-setup-failure" aria-labelledby={heading}>
    <h3 id={heading}>{addonNames[addon]} setup failed</h3>
    <dl className="preview-setup-fields">
      <dt>Step</dt><dd>{step}</dd>
      <dt>Reason</dt><dd>{reason}</dd>
      <dt>Exit status</dt><dd>{exitStatus}</dd>
    </dl>
    <p>Address the failure, follow the setup steps below and choose Recheck setup.</p>
    <label htmlFor={logId}>{addonNames[addon]} diagnostic log</label>
    <textarea id={logId} rows={5} readOnly value={log} spellCheck={false} onFocus={event => event.currentTarget.select()} />
    <div className="preview-setup-diagnostic-actions">
      <button type="button" onClick={() => void copy()} aria-label={`Copy log for ${addonNames[addon]}`}>Copy log</button>
      {ready && <button type="button" disabled={confirming} onClick={() => void confirm()}
        aria-label={`Confirm test passed for ${addonNames[addon]}`}>Confirm test passed</button>}
    </div>
    {copyStatus === 'copied' && <p role="status">Diagnostic copied.</p>}
    {copyStatus === 'failed' && <p role="alert">Could not copy the diagnostic. Select the log and press Ctrl+C to copy it manually.</p>}
    {confirmError && <p role="alert">Could not record a successful test. Recheck setup and try again.</p>}
  </section>
}

function SetupDialog({ version, onClose, fallbackFocus, diagnostics, refresh }: Pick<SetupProps, 'version' | 'onClose' | 'fallbackFocus'> & {
  diagnostics: PreviewDiagnostics | null
  refresh: () => Promise<void>
}) {
  const [status, setStatus] = useState<PreviewSetupStatus | null>(null)
  const [probe, setProbe] = useState<'checking' | 'done' | 'failed'>('checking')
  const [releaseError, setReleaseError] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef({ sequence: 0 })
  const recheck = useRef<HTMLButtonElement>(null)

  const check = useCallback(async () => {
    const sequence = ++request.current.sequence
    setProbe('checking')
    try {
      const result = await previewSetup.status()
      if (sequence !== request.current.sequence) return
      setStatus(result)
      setProbe('done')
    } catch {
      if (sequence !== request.current.sequence) return
      setStatus(null)
      setProbe('failed')
    }
  }, [])

  useEffect(() => {
    const generation = request.current
    void check()
    return () => { generation.sequence++ }
  }, [check])

  return <Modal title="Preview Setup" onClose={() => { if (!busy) onClose() }} fallbackFocus={fallbackFocus}>
    <div className="preview-setup-content">
      <p>Set up optional previews in your file manager. These checks run locally.</p>
      {diagnostics?.storageUnavailable && <p role="alert">Saved preview setup diagnostics could not be read.</p>}
      {addons.map(addon => {
        const failure = diagnostics?.failures[addon]
        return failure && <FailureNotice key={failure.id} addon={addon} failure={failure}
          ready={!busy && probe === 'done' && canConfirmPreview(status, addon)} refresh={() => {
            recheck.current?.focus({ preventScroll: true })
            return refresh()
          }} />
      })}
      <div className="preview-setup-diagnostic-actions">
        <button ref={recheck} type="button" aria-disabled={busy || probe === 'checking'} onClick={() => {
          if (busy || probe === 'checking') return
          void check()
          void refresh()
        }}>Recheck setup</button>
        {status?.target && <button type="button" onClick={() => {
          setReleaseError(false)
          void previewSetup.openRelease(version).catch(() => setReleaseError(true))
        }}>Open companion downloads</button>}
        <button type="button" disabled={busy} onClick={onClose}>Close</button>
      </div>
      {releaseError && <p role="alert">Could not open the browser. Use the matching release under github.com/rheiger/markWriter/releases.</p>}
      {probe === 'checking' && <p role="status">Checking this system…</p>}
      {probe === 'failed' && <p role="alert">Could not check this system. Try again or open the Linux preview topic in the User Guide.</p>}
      <PreviewInstall status={status} diagnostics={diagnostics} checking={probe === 'checking'} busy={busy} setBusy={setBusy}
        recheck={async () => { await Promise.all([check(), refresh()]) }} />
      <PreviewSetupInstructions status={status} version={version} />
    </div>
  </Modal>
}

export function PreviewSetup({ open, onOpen, onClose, fallbackFocus, version }: SetupProps) {
  const [diagnostics, setDiagnostics] = useState<PreviewDiagnostics | null>(null)
  const request = useRef({ sequence: 0 })
  const refresh = useCallback(async () => {
    const sequence = ++request.current.sequence
    const current = await previewSetup.diagnostics().catch(() => diagnosticsUnavailable)
    if (sequence === request.current.sequence) setDiagnostics(current)
  }, [])

  useEffect(() => {
    const generation = request.current
    let cancelled = false
    let stopListening: (() => void) | undefined
    void previewSetup.listen(() => void refresh()).then(unlisten => {
      if (cancelled) { unlisten(); return }
      stopListening = unlisten
      void refresh()
    }).catch(() => { if (!cancelled) void refresh() })
    return () => {
      cancelled = true
      generation.sequence++
      stopListening?.()
    }
  }, [refresh])

  const failed = addons.filter(addon => diagnostics?.failures[addon]).map(addon => addonNames[addon])
  return <>
    <PreviewOffer open={open} hidden={!diagnostics || failed.length > 0 || diagnostics.storageUnavailable} onOpen={onOpen} />
    {(failed.length > 0 || diagnostics?.storageUnavailable) && <div className="recovery-notice preview-setup-notice">
      <span role="status">{failed.length > 0
        ? `Preview setup needs attention for ${failed.join(' and ')}.`
        : 'Saved preview setup diagnostics could not be read.'}</span>
      <button type="button" onClick={onOpen}>Open Preview Setup</button>
    </div>}
    {open && <SetupDialog version={version} onClose={onClose} fallbackFocus={fallbackFocus}
      diagnostics={diagnostics} refresh={refresh} />}
  </>
}
