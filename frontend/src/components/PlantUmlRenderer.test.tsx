import { act, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { plantumlRenderer } from '../lib/plantumlRenderer'
import { PlantUmlRenderer } from './PlantUmlRenderer'

it('cancels stale owners and shows failed input as literal source', async () => {
  let resolveOld!: (svg: string) => void
  const signals: (AbortSignal | undefined)[] = []
  const spy = vi.spyOn(plantumlRenderer, 'render')
    .mockImplementationOnce((_chart, _owner, signal) => { signals.push(signal); return new Promise(resolve => { resolveOld = resolve }) })
    .mockRejectedValueOnce(new Error('Unsupported syntax'))
  try {
    const view = render(<PlantUmlRenderer chart="old" owner="A:1" />)
    expect(view.container.querySelector('pre')?.textContent).toBe('old')
    view.rerender(<PlantUmlRenderer chart="<script>source</script>" owner="B:2" />)
    expect(signals[0]?.aborted).toBe(true)
    await act(async () => resolveOld('<svg><text>stale</text></svg>'))
    expect(view.container.textContent).not.toContain('stale')
    expect(view.container.querySelector('script')).toBeNull()
    expect(view.container.querySelector('pre')?.textContent).toBe('<script>source</script>')
    expect(view.container.querySelector('[role=status]')?.textContent).toContain('Unsupported syntax')
  } finally { spy.mockRestore() }
})

it('keeps a revised component diagram when an earlier render finishes late', async () => {
  const original = '@startuml\ncomponent Client\ncomponent Gateway\nClient --> Gateway: Calls\n@enduml'
  const revised = original.replace('Client --> Gateway: Calls', 'Gateway --> Client: Replies')
  let finishOriginal!: (svg: string) => void
  const spy = vi.spyOn(plantumlRenderer, 'render')
    .mockImplementationOnce(() => new Promise(resolve => { finishOriginal = resolve }))
    .mockResolvedValueOnce('<svg><text>Replies</text></svg>')
  try {
    const view = render(<PlantUmlRenderer chart={original} owner="component-tab:1" />)
    const previousSignal = spy.mock.calls[0][2]
    await act(async () => view.rerender(<PlantUmlRenderer chart={revised} owner="component-tab:2" />))
    expect(previousSignal?.aborted).toBe(true)
    expect(spy).toHaveBeenLastCalledWith(revised, 'component-tab:2', expect.any(AbortSignal))
    expect(view.container.querySelector('svg text')?.textContent).toBe('Replies')
    await act(async () => finishOriginal('<svg><text>Calls</text></svg>'))
    expect(view.container.querySelector('svg text')?.textContent).toBe('Replies')
  } finally { spy.mockRestore() }
})
