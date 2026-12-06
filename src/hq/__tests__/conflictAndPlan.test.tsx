import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

// DOM globals first: Testing Library registers hooks on import (see src/__tests__/shell.test.tsx).
GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const { BreakerSyncProvider } = await import('../../sync/BreakerSyncProvider.tsx')
const { createBreakerSync } = await import('../../sync/createBreakerSync.ts')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { ConflictDrawer } = await import('../ConflictDrawer.tsx')
const { InterventionPlan } = await import('../InterventionPlan.tsx')
const { NodeInspector } = await import('../NodeInspector.tsx')
const { useBreakerSync } = await import('../../sync/useBreakerSync.ts')

// The render container, not the global `document`: other test files re-register the DOM globals.
let root: HTMLElement
afterEach(() => rtl.cleanup())
afterAll(async () => {
  await GlobalRegistrator.unregister()
})
beforeEach(() => useUiStore.getState().resetUi())

function renderStep(step: number, ui: import('react').ReactNode) {
  const implementation = createBreakerSync({ protocol: 'http:', hostname: 'localhost', pathname: '/hq', search: `?step=${step}` })
  // Records what the hook says after each render, so a test can assert on the log and the plan state.
  const seen: { current: ReturnType<typeof useBreakerSync> | null } = { current: null }
  function Probe() {
    seen.current = useBreakerSync()
    return null
  }
  const view = rtl.render(
    <BreakerSyncProvider implementation={implementation}>
      <Probe />
      {ui}
    </BreakerSyncProvider>,
  )
  root = view.container
  return seen
}

describe('ConflictDrawer (HQ · 2)', () => {
  test('shows both leaves, the pessimistic one active, 28x28 crew avatars, and the safety-first rule', () => {
    renderStep(6, <ConflictDrawer />)
    const inspector = root.querySelector('[data-component="ConflictInspector"]')!
    expect(inspector.getAttribute('data-state')).toBe('open')
    expect(root.querySelectorAll('[role="radio"]').length).toBe(2)
    expect(root.querySelector('[data-component="StatusOption"]')?.textContent).toContain('Awaria · 0m')
    expect(inspector.textContent).toContain('Reguła: safety-first (wariant pesymistyczny)')
    expect(inspector.textContent).toContain('Pesymistyczny')
    expect(inspector.textContent).toContain('Optymistyczny')
    const avatars = [...root.querySelectorAll<HTMLImageElement>('[data-component="CrewAvatar"]')]
    expect(avatars.length).toBe(2)
    expect(avatars.every((img) => img.width === 28 && img.height === 28 && Boolean(img.getAttribute('src')))).toBe(true)
  })

  test('the countdown block is the hospital the dispute moves: T+47m pessimistic, T+87m optimistic', () => {
    renderStep(6, <ConflictDrawer />)
    const text = root.querySelector('[data-component="ConflictInspector"]')!.textContent!
    expect(text).toContain('Szpital Praski')
    expect(text).toContain('T+47m')
    expect(text).toContain('T+87m')
    expect(text).toContain('65m')
  })

  test('identical leaves collapse into one card and resolve points at the first leaf', async () => {
    const { encodeEventToBytes, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT: basement } = await import('../../../contracts/index.ts')
    const seen = renderStep(6, <ConflictDrawer />)
    // Crew #104 reports exactly what #102 did, in parallel (same parent): two leaves, one distinct state.
    const twin = encodeEventToBytes({
      protocolVersion: 1,
      eventType: basement.eventType,
      nodeNumericId: basement.nodeNumericId,
      status: basement.status,
      requestedResource: basement.requestedResource,
      bufferMinutes: basement.bufferMinutes,
      hlc: { ...basement.hlc, actorId: 104 },
      parentHash: 0,
      payloadMeta: 0,
    }).event
    await rtl.act(async () => {
      await seen.current!.actions.ingestEvents([twin])
    })
    expect(seen.current!.conflicts[0]!.competingEvents.length).toBe(3)
    expect(root.querySelectorAll('[role="radio"]').length).toBe(2)
    expect(root.querySelector('[data-component="StatusOption"]')!.textContent).toContain('Brygada #102 + Brygada #104')
    const before = seen.current!.events.length
    await rtl.act(async () => {
      rtl.fireEvent.click(root.querySelector('[data-component="ResolveConflictButton"]')!)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    const resolves = seen.current!.events.slice(before).filter((e) => e.eventType === 'CONFLICT_RESOLVE')
    expect(resolves.length).toBeGreaterThan(0)
    expect(seen.current!.conflicts.length).toBe(0)
  })

  test('selecting the other branch moves the selection', () => {
    renderStep(6, <ConflictDrawer />)
    rtl.fireEvent.click(root.querySelector('[data-component="ConflictBranchCard"]')!)
    expect(root.querySelector('[data-component="StatusOption"]')?.textContent).toContain('Na zapasie · 40m')
  })

  test('resolve click emits exactly one resolve and closes the drawer', async () => {
    const seen = renderStep(6, <ConflictDrawer />)
    useUiStore.getState().setActiveDrawer('CONFLICT')
    const before = seen.current!.events.length
    expect(seen.current!.conflicts.length).toBe(1)
    rtl.fireEvent.click(root.querySelector('[data-component="ResolveConflictButton"]')!)
    await rtl.waitFor(() => expect(seen.current!.conflicts.length).toBe(0))
    const added = seen.current!.events.slice(before)
    expect(added.map((e) => e.eventType)).toEqual(['CONFLICT_RESOLVE'])
    expect(useUiStore.getState().activeDrawer).toBe('NONE')
  })

  test('renders an empty shell when nothing is disputed', () => {
    renderStep(2, <ConflictDrawer />)
    expect(root.querySelector('[data-component="ConflictInspector"]')?.getAttribute('data-state')).toBe('empty')
  })
})

describe('Several needs per facility at HQ', () => {
  /** Crew #104's parallel report on the pump (same parent as #102's): down, needs a generator AND water. */
  async function parallelMultiNeed() {
    const { encodeEventToBytes, encodeRequestSet, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT: basement } = await import(
      '../../../contracts/index.ts'
    )
    return encodeEventToBytes({
      protocolVersion: 1,
      eventType: 'RESOURCE_REQUEST',
      nodeNumericId: basement.nodeNumericId,
      status: 'DOWN',
      bufferMinutes: 0,
      ...encodeRequestSet(['MOBILE_GENERATOR', 'WATER_TANKER']),
      hlc: { ...basement.hlc, actorId: 104 },
      parentHash: 0,
    }).event
  }

  test('a conflict branch shows one [ REQ ] tag per need', async () => {
    const seen = renderStep(6, <ConflictDrawer />)
    const leaf = await parallelMultiNeed()
    await rtl.act(async () => {
      await seen.current!.actions.ingestEvents([leaf])
    })
    const cards = [...root.querySelectorAll('[data-component="ConflictBranchCard"], [data-component="StatusOption"]')]
    const multi = cards.find((card) => card.textContent?.includes('Brygada #104'))!
    expect(multi).toBeTruthy()
    expect(multi.textContent).toContain('[ REQ: AGREGAT ]')
    expect(multi.textContent).toContain('[ REQ: CYSTERNA ]')
  })

  test('NodeInspector lists every need with the crews that asked for it', async () => {
    const seen = renderStep(6, <NodeInspector nodeId="pompownia-praga" />)
    const leaf = await parallelMultiNeed()
    await rtl.act(async () => {
      await seen.current!.actions.ingestEvents([leaf])
    })
    const requests = root.querySelector('[data-component="ActiveRequests"]')!
    expect(requests.getAttribute('data-state')).toBe('2')
    expect(requests.textContent).toContain('Zapotrzebowanie')
    expect(requests.textContent).toContain('[ REQ: AGREGAT · #102 + #104 ]')
    expect(requests.textContent).toContain('[ REQ: CYSTERNA · #104 ]')
  })

  test('no requests, no block', () => {
    renderStep(2, <NodeInspector nodeId="pompownia-praga" />)
    expect(root.querySelector('[data-component="ActiveRequests"]')).toBeNull()
  })
})

describe('InterventionPlan (HQ · 3)', () => {
  test('back button, close button, and Escape close isPlanOpen cleanly', () => {
    renderStep(7, <InterventionPlan />)
    expect(useUiStore.getState().isPlanOpen).toBe(true)
    rtl.fireEvent.click(root.querySelector('[data-component="PlanBackButton"]')!)
    expect(useUiStore.getState().isPlanOpen).toBe(false)

    rtl.act(() => useUiStore.getState().setIsPlanOpen(true))
    rtl.fireEvent.click(root.querySelector('[data-component="PlanCloseButton"]')!)
    expect(useUiStore.getState().isPlanOpen).toBe(false)

    rtl.act(() => useUiStore.getState().setIsPlanOpen(true))
    rtl.fireEvent.keyDown(window, { key: 'Escape' })
    expect(useUiStore.getState().isPlanOpen).toBe(false)
  })

  test('lists one row per placement with ETA, limit and margin', () => {
    const seen = renderStep(7, <InterventionPlan />)
    const rows = root.querySelectorAll('[data-component="AssignmentRow"]')
    expect(rows.length).toBe(seen.current!.optimalPlan.placements.length)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows[0]!.textContent).toMatch(/ETA \d+m · LIMIT \d+m · MARŻA \+\d+m/)

    // ETA and limit count down with the timeline; the margin stays.
    const first = seen.current!.optimalPlan.placements[0]!
    const limit = first.etaMinutes + first.arrivalMarginMinutes
    const marginText = `MARŻA +${first.arrivalMarginMinutes}m`
    rtl.act(() => useUiStore.getState().setScrubberMinute(first.etaMinutes - 4))
    expect(rows[0]!.textContent).toContain(`ETA 4m · LIMIT ${limit - first.etaMinutes + 4}m · ${marginText}`)
    rtl.act(() => useUiStore.getState().setScrubberMinute(first.etaMinutes))
    expect(rows[0]!.textContent).toContain(`NA MIEJSCU · LIMIT ${first.arrivalMarginMinutes}m · ${marginText}`)
    rtl.act(() => useUiStore.getState().setScrubberMinute(0))
    expect(root.querySelector('[data-component="DispatchButton"]')?.textContent).toContain(`[ ${rows.length * 28} B ]`)
  })

  test('dispatch changes the plan state, locks dispatch button, and offers ReturnToMonitoringButton', async () => {
    const seen = renderStep(7, <InterventionPlan />)
    expect(root.querySelector('[data-component="InterventionPlan"]')?.getAttribute('data-state')).toBe('preview')
    expect(seen.current!.dispatchedPlacements.length).toBe(0)
    rtl.fireEvent.click(root.querySelector('[data-component="DispatchButton"]')!)
    await rtl.waitFor(() =>
      expect(root.querySelector('[data-component="InterventionPlan"]')?.getAttribute('data-state')).toBe('dispatched'),
    )
    expect(seen.current!.dispatchedPlacements.length).toBeGreaterThan(0)
    const button = root.querySelector('[data-component="DispatchButton"]') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    const text = root.querySelector('[data-component="InterventionPlan"]')!.textContent!
    expect(text).toContain('Utrzymane')
    expect(text).toMatch(/\[ \d+\.\d\d ms \]/)

    const returnBtn = root.querySelector('[data-component="ReturnToMonitoringButton"]')!
    expect(returnBtn.textContent).toContain('WRÓĆ DO MONITORINGU')
    rtl.fireEvent.click(returnBtn)
    expect(useUiStore.getState().isPlanOpen).toBe(false)
  })
})

describe('InterventionPlan out-of-reach list', () => {
  test('lists facilities the plan cannot save, never the root GPZ fault', () => {
    renderStep(7, <InterventionPlan />)
    const text = root.querySelector('[data-component="InterventionPlan"]')!.textContent!
    expect(text).toContain('Poza zasięgiem rezerwy')
    expect(text).toContain('Hala Ewakuacyjna OSiR Targówek')
    expect(text).not.toContain('GPZ Praga-Północ')
  })
})
