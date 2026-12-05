import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

// DOM globals must exist before React / Testing Library load (AGENTS.md §8).
GlobalRegistrator.register({ url: 'http://localhost/hq' })
const rtl = await import('@testing-library/react')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { createBreakerSync } = await import('../../sync/createBreakerSync.ts')
const { BreakerSyncProvider } = await import('../../sync/BreakerSyncProvider.tsx')
const { HQPage, railViewOf } = await import('../HQPage.tsx')

const { act, fireEvent, waitFor } = rtl

afterEach(() => {
  rtl.cleanup()
  useUiStore.getState().setPlaying60x(false)
  useUiStore.getState().resetUi()
})

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

/** `/hq?step=n`: the demo state after click n, in memory, with the UI store set the same way the app does. */
function renderStep(step: number | null) {
  const search = step === null ? '?mem=1' : `?step=${step}`
  const implementation = createBreakerSync({ protocol: 'http:', hostname: 'localhost', pathname: '/hq', search })
  return rtl.render(
    <BreakerSyncProvider implementation={implementation}>
      <HQPage />
    </BreakerSyncProvider>,
  )
}

const one = (component: string, root: ParentNode = document) => {
  const found = root.querySelectorAll<HTMLElement>(`[data-component="${component}"]`)
  expect(found.length).toBe(1)
  return found[0]!
}
const all = (component: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(`[data-component="${component}"]`)]
// Not RTL's `screen`: it keeps the document of its first import, and other test files re-register happy-dom.
const route = () => {
  const found = document.querySelector<HTMLElement>('[data-testid="route-hq"]')
  expect(found).not.toBeNull()
  return found!
}
const rail = () => one('Rail')
const pendingIds = () => all('QueueRow', rail()).filter((r) => r.dataset.state !== 'failed').map((r) => r.dataset.nodeId)
const failedIds = () => all('QueueRow', rail()).filter((r) => r.dataset.state === 'failed').map((r) => r.dataset.nodeId)

describe('rail view', () => {
  test('overlays win over the inspector, the inspector over the queue', () => {
    const base = { activeDrawer: 'NONE', isHoveringIntervention: false, selectedNodeId: null, queueLength: 0 }
    expect(railViewOf(base)).toBe('nominal')
    expect(railViewOf({ ...base, queueLength: 3 })).toBe('queue')
    expect(railViewOf({ ...base, queueLength: 3, selectedNodeId: 'x' })).toBe('inspector')
    expect(railViewOf({ ...base, selectedNodeId: 'x', isHoveringIntervention: true })).toBe('plan')
    expect(railViewOf({ ...base, isHoveringIntervention: true, activeDrawer: 'CONFLICT' })).toBe('conflict')
    expect(railViewOf({ ...base, activeDrawer: 'AIRGAP_IN', queueLength: 1 })).toBe('queue')
  })
})

describe('HQ·0 nominal and inspector (step 0)', () => {
  test('keeps the route test id and shows the selected hospital with its OR and AND gates', () => {
    renderStep(0)
    expect(route().dataset.state).toBe('inspector')
    expect(one('CommsHorizon').dataset.state).toBe('stable')
    expect(one('CommsHorizon').textContent).toBe('Łączność GSM: stabilna (22/22)')
    expect(one('LinkStatus').textContent).toContain('[ DELTA: 0 B ]')
    expect(all('ConflictPill')).toEqual([])
    one('ImportTopologyButton')

    const inspector = one('NodeInspector')
    expect(inspector.dataset.nodeId).toBe('szpital-praski-dializy')
    expect(inspector.textContent).toContain('Szpital Praski · węzeł #004')
    expect(all('DependencyGate', inspector).map((g) => g.dataset.state)).toEqual(['or', 'and'])
    expect(inspector.textContent).toContain('Agregat własny')
    expect(inspector.textContent).toContain('bufor: 240m')
    expect(inspector.textContent).toContain('Zbiornik wewn.')
    expect(inspector.textContent).toContain('bufor: 47m')
    expect(all('GateInput', inspector).every((g) => g.dataset.state === 'ok')).toBe(true)
    expect(one('SimulateNodeFailureButton').dataset.target).toBe('gpz-praga-polnoc')
    expect(one('ReserveReady').textContent).toContain('2× AGREGAT (250/160 kVA)')
    expect(one('ReserveReady').textContent).toContain('1× CYSTERNA (10 000 L)')
    expect(one('TimelineScrubber').textContent).toContain('Brak zdarzeń w oknie 4h')
    expect(all('FailureMarker')).toEqual([])
  })

  test('closing the inspector keeps the drill; firing it starts the cascade and the queue', async () => {
    renderStep(0)
    fireEvent.click(one('InspectorClose'))
    expect(all('NodeInspector')).toEqual([])
    expect(route().dataset.state).toBe('nominal')

    fireEvent.click(one('SimulateNodeFailureButton'))
    await waitFor(() => expect(route().dataset.state).toBe('queue'))
    expect(pendingIds()[0]).toBe('pompownia-praga')
    expect(one('CommsHorizon').dataset.state).toBe('warning')
    expect(all('ImportTopologyButton')).toEqual([])
  })
})

describe('HQ·1 active cascade (step 2)', () => {
  test('queue in failure order, roots in the failed strip, GSM horizon in the top bar', () => {
    renderStep(2)
    expect(pendingIds()).toEqual([
      'pompownia-praga',
      'schron-osir-targowek',
      'szpital-praski-dializy',
      'lte-praga-centralna',
      'przychodnia-jagiellonska',
      'schron-sp50-praga',
      'szpital-kopernika',
      'wezel-cieplny-praga',
    ])
    expect(failedIds()).toEqual(['gpz-praga-polnoc'])
    expect(one('CriticalQueue').textContent).toContain('Kolejka krytyczna')
    expect(one('CriticalQueue').textContent).toContain('[ T0 18:00 · 8 ZAGROŻONYCH ]')

    const first = all('QueueRow', rail())[0]!
    expect(first.textContent).toContain('Pompownia Praga')
    expect(first.textContent).toContain('Brak zasilania · 38 400 os.')
    expect(one('Countdown', first).textContent).toBe('T+18m')
    expect(one('Runway', first).querySelectorAll('[data-on]').length).toBe(2)
    // No field report has diverged from the catalog yet.
    expect(all('DriftBadge')).toEqual([])

    expect(one('CommsHorizon').textContent).toBe('Zanik GSM · T+82m')
    expect(one('LinkStatus').textContent).toContain('[ DELTA: 28 B ]')
    expect(one('SimulateInterventionButton').textContent).toContain('[ 2 AGREGATY ]')
    expect(one('TimelineScrubber').querySelectorAll('[data-blackout]').length).toBe(16)
    expect(all('FailureMarker').map((m) => Number(m.dataset.minute))).toEqual([18, 55, 65, 82])
  })

  test('a queue row opens the inspector; closing it returns to the queue', () => {
    renderStep(2)
    fireEvent.click(all('QueueRow', rail()).find((r) => r.dataset.nodeId === 'szpital-praski-dializy')!)
    expect(rail().dataset.state).toBe('inspector')
    const inspector = one('NodeInspector')
    one('HospitalDualRing', inspector)
    const pump = all('GateInput', inspector).find((g) => g.textContent?.includes('Pompownia'))!
    expect(pump.dataset.state).toBe('buffer')

    fireEvent.click(one('InspectorClose'))
    expect(rail().dataset.state).toBe('queue')
  })

  test('Symuluj interwencję opens the plan preview in the rail and turns the GSM horizon cyan', () => {
    renderStep(2)
    fireEvent.click(one('SimulateInterventionButton'))
    expect(useUiStore.getState().isHoveringIntervention).toBe(true)
    expect(rail().dataset.state).toBe('plan')
    one('InterventionPlan')
    expect(one('CommsHorizon').dataset.state).toBe('rescued')
    expect(one('CommsHorizon').textContent).toBe('Podgląd // GSM utrzymane (>6h)')
  })
})

describe('timeline scrubber', () => {
  test('play 60× advances the scrubber, then Wróć do teraz returns to T+00m', async () => {
    renderStep(2)
    const play = one('PlayButton')
    expect(play.dataset.state).toBe('paused')
    fireEvent.click(play)
    expect(useUiStore.getState().isPlaying60x).toBe(true)
    expect(one('PlayButton').dataset.state).toBe('playing')

    await waitFor(() => expect(useUiStore.getState().scrubberMinute).toBeGreaterThanOrEqual(12), { timeout: 2000 })
    fireEvent.click(one('PlayButton'))
    expect(useUiStore.getState().isPlaying60x).toBe(false)

    const minute = useUiStore.getState().scrubberMinute
    expect(one('PlayheadThumb').dataset.state).toBe('scrubbed')
    expect(one('PlayheadThumb').textContent).toBe(`T+${String(minute).padStart(2, '0')}m`)
    expect(one('ScrubPreviewBanner').dataset.state).toBe(`t+${minute}`)

    fireEvent.click(one('ReturnToNowButton'))
    expect(useUiStore.getState().scrubberMinute).toBe(0)
    expect(all('ScrubPreviewBanner')).toEqual([])
    expect(one('PlayheadThumb').dataset.state).toBe('now')
  })

  test('keyboard: arrows step 10 min, Home and End jump to the ends', () => {
    renderStep(2)
    const slider = one('TimelineScrubber')
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(useUiStore.getState().scrubberMinute).toBe(10)
    expect(slider.getAttribute('aria-valuenow')).toBe('10')
    fireEvent.keyDown(slider, { key: 'End' })
    expect(useUiStore.getState().scrubberMinute).toBe(240)
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(useUiStore.getState().scrubberMinute).toBe(240)
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(useUiStore.getState().scrubberMinute).toBe(0)
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(useUiStore.getState().scrubberMinute).toBe(0)
  })

  test('HQ·5 at T+90m (step 3): preview banner, failed strip and remaining minutes', () => {
    renderStep(3)
    const banner = one('ScrubPreviewBanner')
    expect(banner.dataset.state).toBe('t+90')
    expect(banner.textContent).toContain('Podgląd symulacji: T+90m (19:30) — strefa Praga bez łączności GSM')
    expect(one('TimelineScrubber').dataset.state).toBe('scrubbed')

    const queue = one('CriticalQueue')
    expect(queue.textContent).toContain('Kolejka // podgląd T+90m')
    expect(queue.textContent).toContain('[ 5 PADŁO · 4 ZAGROŻONE ]')
    expect(failedIds()).toEqual(['gpz-praga-polnoc', 'pompownia-praga', 'schron-osir-targowek', 'szpital-praski-dializy', 'lte-praga-centralna'])
    const poz = all('QueueRow', rail()).find((r) => r.dataset.nodeId === 'przychodnia-jagiellonska')!
    expect(poz.textContent).toContain('Woda (brak ciśnienia) · za 3m')
    expect(poz.textContent).not.toContain('pacj.')
    expect(all('QueueRow', rail()).find((r) => r.dataset.nodeId === 'pompownia-praga')!.textContent).toContain('PADŁ T+18m')
  })
})

describe('HQ·2 conflict and drift (step 6)', () => {
  test('the static plan badge shows the drift of the field reports', () => {
    renderStep(6)
    act(() => useUiStore.getState().setActiveDrawer('NONE'))
    const hospital = all('QueueRow', rail()).find((r) => r.dataset.nodeId === 'szpital-praski-dializy')!
    const drift = one('DriftBadge', hospital)
    expect(drift.dataset.state).toBe('earlier')
    expect(drift.textContent).toBe('Plan stat.: 65m (-18m)')
    expect(drift.querySelector('s')?.textContent).toBe('65m')
    expect(one('Countdown', hospital).textContent).toBe('T+47m')
    // The pump itself is reported down now (T+0) instead of T+18m.
    expect(failedIds()).toContain('pompownia-praga')
  })

  test('the conflict pill opens the conflict drawer in the rail', () => {
    renderStep(6)
    expect(rail().dataset.state).toBe('conflict')
    act(() => useUiStore.getState().setActiveDrawer('NONE'))
    expect(rail().dataset.state).toBe('queue')

    const pill = one('ConflictPill')
    expect(pill.textContent).toBe('[ 1 KONFLIKT CRDT ]')
    fireEvent.click(pill)
    expect(useUiStore.getState().activeDrawer).toBe('CONFLICT')
    expect(rail().dataset.state).toBe('conflict')
    expect(one('ConflictPill').dataset.state).toBe('open')
    one('ConflictInspector', rail())
  })
})

describe('HQ·5 dispatched (step 8)', () => {
  test('dispatched assets show en route, the plan is spent and GSM holds', () => {
    renderStep(8)
    const badges = all('DispatchedBadge')
    expect(badges.map((b) => b.textContent)).toEqual(['[ AGREGAT #1 W DRODZE · ETA 14m ]', '[ AGREGAT #2 W DRODZE · ETA 19m ]'])
    expect(badges.every((b) => b.dataset.state === 'en-route')).toBe(true)
    expect(all('SimulateInterventionButton')).toEqual([])
    expect(one('NoFurtherActions').textContent).toBe('Brak dalszych działań — zasoby zadysponowane')
    expect(one('CommsHorizon').dataset.state).toBe('rescued')
    expect(one('CommsHorizon').textContent).toBe('GSM utrzymane (>6h)')
    expect(one('LinkStatus').textContent).toContain('[ DELTA: 56 B ]')
    expect(all('QueueRow', rail()).find((r) => r.dataset.nodeId === 'schron-sp50-praga')!.dataset.state).toBe('rescued')
    // Rescued nodes fail later than the static plan; that is not drift.
    expect(all('DriftBadge')).toEqual([])
  })
})

describe('top bar actions', () => {
  test('Odbierz QR / radio opens the air-gap modal, which closes back to the rail', () => {
    renderStep(2)
    fireEvent.click(one('AirGapIngestButton'))
    expect(useUiStore.getState().activeDrawer).toBe('AIRGAP_IN')
    one('AirGapIngestModal')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(useUiStore.getState().activeDrawer).toBe('NONE')
    expect(all('AirGapIngestModal')).toEqual([])
  })

  test('Import JSON opens the topology import while nominal', () => {
    renderStep(null)
    fireEvent.click(one('ImportTopologyButton'))
    expect(useUiStore.getState().activeDrawer).toBe('TOPOLOGY_IMPORT')
    one('TopologyImportModal')
  })

  test('Tryb lokalny toggles simulated offline', async () => {
    renderStep(null)
    fireEvent.click(one('LinkStatus'))
    await waitFor(() => expect(one('LinkStatus').dataset.state).toBe('offline'))
    expect(one('LinkStatus').textContent).toContain('Offline · 0 × 28 B')
    fireEvent.click(one('LinkStatus'))
    await waitFor(() => expect(one('LinkStatus').dataset.state).toBe('local'))
  })

  test('the zone switcher cycles through the zones', () => {
    renderStep(null)
    const zone = () => one('ZoneSwitcher')
    expect(zone().dataset.zone).toBe('ALL')
    fireEvent.click(zone())
    expect(useUiStore.getState().selectedZone).toBe('PRAGA_POLNOC')
    expect(zone().textContent).toContain('MCZK Warszawa /Praga-Północ')
  })

  test('no emoji anywhere in the cockpit', () => {
    for (const step of [0, 2, 3, 6, 7, 8]) {
      renderStep(step)
      // Exclude © (U+00A9 in the required ODbL OpenStreetMap attribution), which Unicode puts in Extended_Pictographic.
      expect(/\p{Extended_Pictographic}/u.test((route().textContent ?? '').replace(/©/g, ''))).toBe(false)
      rtl.cleanup()
    }
  })
})

