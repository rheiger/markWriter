import { useEffect, useRef } from 'react'
import { plantumlRenderer } from '../lib/plantumlRenderer'
import { showFenceSourceFallback } from '../lib/fenceFallback'

export function PlantUmlRenderer({ chart, owner, active = true, budgetError }: { chart: string; owner: string; active?: boolean; budgetError?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef({ chart, owner, active, budgetError }); latest.current = { chart, owner, active, budgetError }
  useEffect(() => {
    const container = ref.current
    if (!container || !active) return
    const abort = new AbortController()
    const valid = () => !abort.signal.aborted && container.isConnected && latest.current.active && latest.current.chart === chart && latest.current.owner === owner && latest.current.budgetError === budgetError
    const showSource = (message: string) => showFenceSourceFallback(container, message, chart)
    if (budgetError) { showSource(budgetError); return () => abort.abort() }
    showSource('Rendering PlantUML…')
    plantumlRenderer.render(chart, owner, abort.signal).then(svg => { if (valid()) container.innerHTML = svg }).catch(error => {
      if (!valid()) return
      showSource(`PlantUML unavailable: ${error instanceof Error ? error.message : 'rendering failed'}`)
    })
    return () => abort.abort()
  }, [chart, owner, active, budgetError])
  return <div ref={ref} className="plantuml-diagram" aria-label="PlantUML diagram" />
}
