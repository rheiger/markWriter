import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { useRef, useState } from 'react'
import './Workspace.css'

type TransferProgress =
  | { kind: 'checking' }
  | { kind: 'downloading'; received: number; total: number | null }
  | { kind: 'finishing' }

type DownloadResult =
  | { kind: 'saved'; destination: string }
  | { kind: 'cancelled' }

type DownloadStatus = TransferProgress | DownloadResult
  | { kind: 'choosing' | 'cancelling' }
  | { kind: 'error'; message: string }

export function useSampleDownload() {
  const active = useRef<string | null>(null)
  const cancelling = useRef(false)
  const [status, setStatus] = useState<DownloadStatus | null>(null)

  async function start() {
    if (active.current) return
    if (!isTauri()) {
      setStatus({ kind: 'error', message: 'Open the desktop app to download sample files.' })
      return
    }
    const id = crypto.randomUUID()
    active.current = id
    cancelling.current = false
    setStatus({ kind: 'choosing' })
    const progress = new Channel<TransferProgress>()
    progress.onmessage = value => {
      if (active.current === id && (!cancelling.current || value.kind === 'finishing')) setStatus(value)
    }
    try {
      setStatus(await invoke<DownloadResult>('download_sample_files', { id, progress }))
    } catch (error) {
      setStatus({ kind: 'error', message: String(error) })
    } finally {
      active.current = null
    }
  }

  async function cancel() {
    const id = active.current
    if (!id || cancelling.current) return
    cancelling.current = true
    setStatus({ kind: 'cancelling' })
    const accepted = await invoke<boolean>('cancel_sample_download', { id }).catch(() => false)
    if (!accepted && active.current === id) setStatus({ kind: 'finishing' })
  }

  return { status, start, cancel, dismiss: () => setStatus(null) }
}

export function SampleDownloadPanel({ status, cancel, dismiss }: {
  status: DownloadStatus
  cancel: () => void
  dismiss: () => void
}) {
  const messages = {
    choosing: 'Choose where to save the sample ZIP.',
    checking: 'Checking the sample download on GitHub…',
    downloading: 'Downloading sample files…',
    finishing: 'Saving the verified sample ZIP…',
    cancelling: 'Cancelling the sample download…',
    cancelled: 'Sample download cancelled.',
  }
  const pending = status.kind === 'checking' || status.kind === 'downloading'
  const done = status.kind === 'cancelled' || status.kind === 'saved' || status.kind === 'error'
  return <section className="sample-download" aria-label="Sample download">
    {status.kind === 'error' ? <span role="alert">{status.message}</span>
      : <span role="status">{status.kind === 'saved' ? <>Sample ZIP saved to <strong>{status.destination}</strong></>
        : messages[status.kind]}</span>}
    {status.kind === 'downloading' && <progress aria-label="Sample download progress"
      value={status.total == null ? undefined : status.received} max={status.total ?? undefined} />}
    {pending && <button type="button" onClick={cancel}>Cancel Download</button>}
    {done && <button type="button" onClick={dismiss}>Dismiss</button>}
  </section>
}
