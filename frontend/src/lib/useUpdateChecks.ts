import { useCallback, useEffect, useRef, useState } from 'react'

import { useAppStore } from '../store/useAppStore'
import { scheduleUpdate, updateNow } from './updateClock'

export const updateInterval = 24 * 60 * 60 * 1000

export type AvailableUpdate = {
  kind: 'available'
  currentVersion: string
  version: string
  releasePageUrl: string
  installer:
    | { kind: 'available'; url: string }
    | { kind: 'unavailable'; reason: 'unsupportedPlatform' | 'missingInstaller' }
}

export type UpdateCheckResult =
  | AvailableUpdate
  | { kind: 'current'; version: string }
  | { kind: 'networkUnavailable' }
  | { kind: 'rateLimited' }
  | { kind: 'incomplete' }
  | { kind: 'serviceUnavailable' }
  | { kind: 'unsupported'; reason: string }

export type AutomaticUpdateCheck = {
  nextCheckAt: number
  completed: { scan: number; result: UpdateCheckResult } | null
}

type UpdateDiscovery = {
  manual: () => Promise<UpdateCheckResult>
  automatic: (reminder?: number) => Promise<AutomaticUpdateCheck>
  claimNotice: (scan: number, version: string) => Promise<boolean>
}

function eligible(version: string) {
  const { config, updateChoices } = useAppStore.getState()
  const choice = updateChoices[version]
  return config.automaticUpdateChecks && choice?.kind !== 'skip' &&
    (choice?.kind !== 'remind' || choice.until <= updateNow())
}

export function useUpdateChecks(enabled: boolean, discovery: UpdateDiscovery) {
  const [notice, setNotice] = useState<AvailableUpdate | null>(null)
  const seenManually = useRef(new Map<string, number>())

  const markSeen = useCallback((update: AvailableUpdate) => {
    seenManually.current.set(update.version, updateNow())
    setNotice(current => current?.version === update.version ? null : current)
  }, [])

  useEffect(() => {
    if (!enabled) {
      setNotice(null)
      return
    }
    let stopped = false
    let cancelTimer: (() => void) | undefined
    let nextRegularCheck = updateNow() + updateInterval
    let latestScan = 0

    const schedule = () => {
      cancelTimer?.()
      const now = updateNow()
      let next = nextRegularCheck
      for (const choice of Object.values(useAppStore.getState().updateChoices)) {
        if (choice.kind === 'remind' && choice.until > now) next = Math.min(next, choice.until)
      }
      cancelTimer = scheduleUpdate(refresh, next)
    }

    function refresh() {
      const now = updateNow()
      if (now >= nextRegularCheck) nextRegularCheck = now + updateInterval
      schedule()

      let reminder: number | undefined
      for (const choice of Object.values(useAppStore.getState().updateChoices)) {
        if (choice.kind === 'remind' && choice.until <= now) reminder = Math.max(reminder ?? 0, choice.until)
      }
      void discovery.automatic(reminder).then(async ({ completed, nextCheckAt }) => {
        if (stopped) return
        nextRegularCheck = nextCheckAt
        schedule()
        if (!completed || completed.scan < latestScan) return
        latestScan = completed.scan
        const update = completed.result
        if (update.kind === 'current') setNotice(null)
        if (update.kind !== 'available') return
        setNotice(current => current?.version === update.version ? update : null)
        const choice = useAppStore.getState().updateChoices[update.version]
        const until = choice?.kind === 'remind' ? choice.until : undefined
        const seen = () => {
          const seenAt = seenManually.current.get(update.version)
          return seenAt !== undefined && (until === undefined || seenAt >= until)
        }
        if (!eligible(update.version) || seen()) return
        if (await discovery.claimNotice(completed.scan, update.version) &&
          !stopped && completed.scan === latestScan && eligible(update.version) && !seen()) {
          setNotice(update)
        }
      }).catch(() => {
        // Background discovery leaves editing uninterrupted when the service is unavailable.
      })
    }

    const stopWatching = useAppStore.subscribe((state, prior) => {
      if (state.updateChoices !== prior.updateChoices) {
        setNotice(current => current && eligible(current.version) ? current : null)
        schedule()
      }
    })
    refresh()
    return () => {
      stopped = true
      stopWatching()
      cancelTimer?.()
    }
  }, [enabled, discovery])

  return { check: discovery.manual, notice, markSeen, dismissNotice: () => setNotice(null) }
}
