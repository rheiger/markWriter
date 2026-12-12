import { useEffect, useId, useRef, useState } from 'react'
import { addonNames, describeFailure, previewSetup, type InstallReply, type InstallRequest,
  type OfferChoice, type PackageResult, type PreviewAction, type PreviewAddon, type PreviewDiagnostics, type PreviewSetupStatus } from '../lib/previewSetup'

export function PreviewOffer({ open, hidden, onOpen }: { open: boolean, hidden: boolean, onOpen: () => void }) {
  const [offer, setOffer] = useState<PreviewAddon[]>([])
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    void previewSetup.offer().then(addons => { if (active && addons?.length) setOffer(addons) }).catch(() => {})
    return () => { active = false }
  }, [])

  const decide = async (choice: OfferChoice) => {
    setSaving(true)
    setError(false)
    try {
      await previewSetup.decide(choice)
      setOffer([])
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }
  // Opening Help directly also counts as reviewing the offer. No action runs on launch.
  useEffect(() => {
    if (open && offer.length && !saving && !error) void decide('reviewed')
  }, [open, offer.length, saving, error])

  if (open || hidden || !offer.length) return null
  return <div className="recovery-notice preview-setup-notice">
    <span role="status">Optional file previews are available for {offer.map(addon => addonNames[addon]).join(' and ')}.</span>
    <button type="button" onClick={onOpen} disabled={saving}>Review preview setup</button>
    <button type="button" onClick={() => void decide('skipVersion')} disabled={saving}>Skip this version</button>
    <button type="button" onClick={() => void decide('never')} disabled={saving}>Don’t ask again</button>
    {error && <span role="alert">Could not save this choice. Retry or use Help → Preview Setup… later.</span>}
  </div>
}

const actionLabels = {
  enableSushi: 'Install bundled Files viewer…',
  installSushi: 'Open Sushi package handler…',
  installDolphin: 'Download and open Dolphin package…',
}

const packageResults: Record<PackageResult, string> = {
  cancelled: 'I cancelled the package prompt',
  permissionDenied: 'Permission was denied',
  packageManagerBusy: 'Package manager was busy',
  dependencyUnavailable: 'A dependency was unavailable',
  networkUnavailable: 'Network was unavailable',
  operationFailed: 'Another error occurred',
}

function PackageFeedback({ addon, submit, busy }: {
  addon: PreviewAddon, submit: (value: PackageResult) => void, busy: boolean,
}) {
  const select = `preview-package-result-${useId().replaceAll(':', '')}`
  const [result, setResult] = useState<PackageResult | ''>('')
  return <div role="group" aria-label={`${addonNames[addon]} package result`}>
    <p role="status">Sent the {addonNames[addon]} request to the system handler. Installation is unconfirmed. After installing, choose Recheck setup.
      {addon === 'sushi' && ' Then install the bundled viewer if the Sushi build matches.'}
      {addon === 'dolphin' && ' Enable MarkWriter Markdown in Dolphin’s preview settings.'}</p>
    <p>If no installer opens, use the manual instructions below. MarkWriter cannot see the external prompt.</p>
    <div className="preview-setup-diagnostic-actions">
      <label htmlFor={select}>If the package prompt failed or was cancelled</label>
      <select id={select} value={result} disabled={busy} onChange={event => setResult(event.target.value as PackageResult)}>
        <option value="">Select what happened</option>
        {(Object.keys(packageResults) as PackageResult[]).map(key => <option key={key} value={key}>{packageResults[key]}</option>)}
      </select>
      <button type="button" disabled={busy || !result} onClick={() => { if (result) submit(result) }}>Record result locally</button>
    </div>
  </div>
}

const addons = ['sushi', 'dolphin'] as const

export function PreviewInstall({ status, diagnostics, checking, busy, setBusy, recheck }: {
  diagnostics: PreviewDiagnostics | null
  status: PreviewSetupStatus | null
  checking: boolean
  busy: boolean
  setBusy: (busy: boolean) => void
  recheck: () => Promise<void>
}) {
  const actions = status?.actions ?? []
  const [reply, setReply] = useState<(InstallReply & { addon: PreviewAddon }) | null>(null)
  const [handoffs, setHandoffs] = useState<Partial<Record<PreviewAddon, string>>>({})
  useEffect(() => {
    // A later removal must not bring back a prompt that already completed.
    setHandoffs(previous => {
      const next = { ...previous }
      if (status?.sushiPackage === 'installed') delete next.sushi
      if (status?.dolphinPackage === 'installed') delete next.dolphin
      return next
    })
  }, [status?.sushiPackage, status?.dolphinPackage])
  const [action, setAction] = useState<PreviewAction | null>(null)
  const [error, setError] = useState(false)
  const [cancelError, setCancelError] = useState(false)
  const pending = useRef(false)
  const run = async (addon: PreviewAddon, request: InstallRequest) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(false)
    setCancelError(false)
    setReply(null)
    setAction(request.kind === 'install' ? request.action : null)
    try {
      const result = await previewSetup.install(request)
      setReply({ ...result, addon })
      const { outcome } = result
      if (outcome.kind === 'handoff') {
        setHandoffs(previous => ({ ...previous, [addon]: outcome.token }))
      } else if (request.kind === 'packageResult' || outcome.kind === 'verified') {
        setHandoffs(previous => ({ ...previous, [addon]: undefined }))
      }
      await recheck()
    } catch {
      setError(true)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const cancel = async () => {
    if (!await previewSetup.cancelDownload().catch(() => false)) setCancelError(true)
  }
  const outcome = reply?.outcome
  const failed = reply?.outcome.kind === 'failed' && !reply.storageUnavailable && diagnostics?.failures[reply.addon]
  const showFeedback = addons.some(addon => handoffs[addon])
  const verified = outcome?.kind === 'verified' && status?.sushiViewer === 'matching' && status.sushiPackage === 'installed'
  if (!actions.length && !error && !busy && !reply?.storageUnavailable && !showFeedback && !verified &&
    !failed && outcome?.kind !== 'cancelled') return null
  return <section className="preview-setup-section" aria-label="Optional installation">
    <h3>Optional installation</h3>
    {actions.includes('enableSushi') && <p>Install the bundled viewer offline for this account only. Existing or modified viewers are preserved.</p>}
    {actions.includes('installSushi') && <p>Ask the system package handler for <code>gnome-sushi</code>. Check the required version below before approving.</p>}
    {actions.includes('installDolphin') && <p>Download the matching Dolphin DEB and checksums from GitHub. Save the verified package in this profile and open it with the system handler.</p>}
    {actions.some(value => value !== 'enableSushi') && <p>Review any system-wide package changes and dependencies in your installer. MarkWriter never asks for a password.</p>}
    <div className="preview-setup-diagnostic-actions">
      {actions.map(value => <button type="button" key={value} disabled={busy || checking}
        onClick={() => void run(value === 'installDolphin' ? 'dolphin' : 'sushi', { kind: 'install', action: value })}>{actionLabels[value]}</button>)}
      {busy && action === 'installDolphin' && <button type="button" onClick={() => void cancel()}>Cancel download</button>}
    </div>
    {busy && <p role="status">Checking optional setup…</p>}
    {busy && cancelError && <p role="alert">No active download to cancel. Check the open prompt or wait for setup to finish.</p>}
    {error && <p role="alert">Could not complete setup. Check for a prompt in another window or use the manual instructions.</p>}
    {reply?.storageUnavailable && <p role="alert">Could not update the saved diagnostic.
      {outcome?.kind === 'failed' && ' ' + describeFailure(outcome).reason}</p>}
    {!busy && verified && <p role="status">Viewer files verified for this account. Sign out and back in, then test Space in Files.</p>}
    {!busy && outcome?.kind === 'cancelled' && <p role="status">Setup cancelled. Previous diagnostics are unchanged.</p>}
    {!busy && failed &&
      <p role="alert">Optional setup failed. {describeFailure(failed).reason} Recheck setup before retrying.</p>}
    {addons.map(addon => {
      const token = handoffs[addon]
      return token && <PackageFeedback key={token} addon={addon} busy={busy || checking}
        submit={result => void run(addon, { kind: 'packageResult', token, result })} />
    })}
  </section>
}
