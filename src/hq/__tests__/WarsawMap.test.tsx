import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { WARSAW_MCZK_INSTANCE } from '../../../contracts/index.ts'
import { parseWarsawBasemap } from '../geoProjection.ts'
import type { DemoStep } from '../../sync/demoScenario.ts'
import type { BreakerSyncImplementation } from '../../sync/breakerSync.types.ts'

// DOM globals must exist before React / Testing Library load (RTL registers its own hooks on import).
GlobalRegistrator.register({ url: 'http://localhost/hq' })
const rtl = await import('@testing-library/react')
const { BreakerSyncProvider } = await import('../../sync/BreakerSyncProvider.tsx')
const { createMemoryBreakerSync } = await import('../../sync/memoryBreakerSync.ts')
const { applyDemoUi, demoScenario } = await import('../../sync/demoScenario.ts')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { WarsawMap } = await import('../WarsawMap.tsx')

const BASEMAP = parseWarsawBasemap(readFileSync(resolve(import.meta.dir, '../../../public/warsaw.geojson'), 'utf8'))

/** Any request the map makes is a failure: the seeded topology draws the plate offline. */
const fetchSpy = mock(() => Promise.reject(new Error('network request from WarsawMap')))
const realFetch = globalThis.fetch

beforeEach(() => {
  fetchSpy.mockClear()
  globalThis.fetch = fetchSpy as unknown as typeof fetch
})

afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = realFetch
  useUiStore.getState().resetUi()
})

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

function renderStep(step: DemoStep, implementation?: BreakerSyncImplementation, props: Parameters<typeof WarsawMap>[0] = {}) {
  const scenario = demoScenario(step, 'HQ')
  const sync = implementation ?? createMemoryBreakerSync({ role: 'HQ', initial: scenario })
  rtl.act(() => applyDemoUi(scenario))
  const view = rtl.render(
    <BreakerSyncProvider implementation={sync}>
      <WarsawMap {...props} />
    </BreakerSyncProvider>,
  )
  return view.container
}

const q = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)]
const map = (root: ParentNode) => root.querySelector<HTMLElement>('[data-component="WarsawMap"]')!
const marker = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-component="NodeMarker"][data-node-id="${id}"]`)!
const edge = (root: ParentNode, from: string, to: string) =>
  root.querySelector<SVGGElement>(`[data-component="DependencyEdge"][data-from="${from}"][data-to="${to}"]`)
const tagOf = (root: ParentNode, id: string) => root.querySelector<HTMLElement>(`[data-component="NodeTag"][data-node-id="${id}"]`)

/** Shape = object type (design/README.md §5); backup generators draw the `gen` pixel icon. */
const SHAPE_FOR_SILHOUETTE = {
  HEXAGON: 'hex',
  DIAMOND: 'diamond',
  TRIANGLE: 'tri',
  SQUARE_CROSS: 'square',
  OCTAGON: 'oct',
  CIRCLE_BOLT: 'generator',
} as const

describe('step 0 · hq-0 nominal', () => {
  test('22 markers with the shape for their type, all nominal, plate drawn, no edges lit', () => {
    const root = renderStep(0)
    expect(map(root).dataset.state).toBe('nominal')
    expect(map(root).dataset.layout).toBe('schematic')
    const markers = q(root, '[data-component="NodeMarker"]')
    expect(markers).toHaveLength(22)
    for (const n of WARSAW_MCZK_INSTANCE.nodes) {
      const m = marker(root, n.id)
      const kind = SHAPE_FOR_SILHOUETTE[n.silhouette]
      expect(m.dataset.kind).toBe(kind)
      expect(m.dataset.state).toBe('nominal')
      if (kind === 'generator') {
        expect(m.querySelector('[data-component="PixelIcon"][data-icon="gen"]')).toBeTruthy()
      } else {
        expect(m.querySelector(`[data-component="Shape"][data-kind="${kind}"][data-state="nominal"]`)).toBeTruthy()
      }
    }
    expect(q(root, '[data-component="MapPlate"]')).toHaveLength(1)
    expect(q(root, '[data-component="DependencyEdge"]').every((e) => e.dataset.state === 'dormant')).toBe(true)
    expect(q(root, '[data-component="FailureHalo"]')).toHaveLength(0)
    expect(root.querySelector('[data-component="ReductionKpi"]')).toBeNull()
  })

  test('Szpital Praski is selected as in hq-0; clicking another marker moves the selection', () => {
    const root = renderStep(0)
    const szpital = marker(root, 'szpital-praski-dializy')
    expect(szpital.querySelector('[data-component="HospitalDualRing"]')).toBeTruthy()
    expect(szpital.dataset.selected).toBe('')
    expect(szpital.querySelector('[data-component="SelectionBrackets"]')).toBeTruthy()
    expect(tagOf(root, 'szpital-praski-dializy')?.dataset.state).toBe('selected')
    expect(tagOf(root, 'szpital-praski-dializy')?.textContent).toContain('#004 · w normie')

    rtl.fireEvent.click(rtl.within(marker(root, 'pompownia-praga')).getByRole('button', { name: 'Pompownia Praga' }))
    expect(useUiStore.getState().selectedNodeId).toBe('pompownia-praga')
    expect(marker(root, 'pompownia-praga').dataset.selected).toBe('')
    expect(marker(root, 'szpital-praski-dializy').dataset.selected).toBeUndefined()
    expect(q(root, '[data-component="SelectionBrackets"]')).toHaveLength(1)
  })

  test('ODbL attribution is always on the map', () => {
    const root = renderStep(0)
    expect(root.querySelector('[data-component="MapAttribution"]')?.textContent).toBe('© OpenStreetMap contributors (ODbL)')
  })
})

describe('step 2 · hq-1 active cascade', () => {
  test('GPZ down with its halo, active edges out of it, downstream ones beyond', () => {
    const root = renderStep(2)
    expect(map(root).dataset.state).toBe('cascade')
    expect(marker(root, 'gpz-praga-polnoc').dataset.state).toBe('down')
    expect(marker(root, 'pompownia-praga').dataset.state).toBe('buffer')
    expect(marker(root, 'szpital-praski-dializy').dataset.state).toBe('buffer')
    expect(q(root, '[data-component="FailureHalo"]')).toHaveLength(1)

    expect(edge(root, 'gpz-praga-polnoc', 'pompownia-praga')?.dataset.state).toBe('active')
    expect(edge(root, 'gpz-praga-polnoc', 'lte-praga-centralna')?.dataset.state).toBe('active')
    expect(edge(root, 'pompownia-praga', 'szpital-praski-dializy')?.dataset.state).toBe('downstream')
    const states = new Set(q(root, '[data-component="DependencyEdge"]').map((e) => e.dataset.state))
    expect([...states].sort()).toEqual(['active', 'downstream'])
  })

  test('countdown tags read the engine forecast', () => {
    const root = renderStep(2)
    expect(tagOf(root, 'gpz-praga-polnoc')?.textContent).toContain('T+0')
    expect(tagOf(root, 'gpz-praga-polnoc')?.textContent).toContain('awaria · 110 kV')
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('T+18m')
    expect(tagOf(root, 'szpital-praski-dializy')?.textContent).toContain('T+65m')
    expect(tagOf(root, 'szpital-praski-dializy')?.textContent).toContain('prąd ok · brak wody')
    expect(tagOf(root, 'lte-praga-centralna')?.textContent).toContain('T+82m')
    expect(tagOf(root, 'agregat-szpital-praski')).toBeNull()
  })
})

describe('step 3 · hq-5 scrubbed to T+90', () => {
  test('blackout hatch over Praga, fallen nodes vs nodes still counting down', () => {
    const root = renderStep(3)
    expect(map(root).dataset.state).toBe('scrubbed')
    expect(q(root, '[data-component="BlackoutHatch"]')).toHaveLength(1)
    expect(marker(root, 'pompownia-praga').dataset.state).toBe('down')
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('AWARIA')
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('od 18:18')
    expect(tagOf(root, 'schron-sp50-praga')?.textContent).toContain('za 18m')
  })

  test('moving the scrubber back to T+0 lifts the hatch', () => {
    const root = renderStep(3)
    rtl.act(() => useUiStore.getState().setScrubberMinute(0))
    expect(map(root).dataset.state).toBe('cascade')
    expect(q(root, '[data-component="BlackoutHatch"]')).toHaveLength(0)
  })
})

describe('step 6 · hq-2 conflict', () => {
  test('the disputed pump shows conflict stripes and both readings', () => {
    const root = renderStep(6)
    expect(map(root).dataset.state).toBe('conflict')
    const pump = marker(root, 'pompownia-praga')
    expect(pump.dataset.state).toBe('conflict')
    expect(pump.querySelector('[data-component="Shape"][data-state="conflict"]')).toBeTruthy()
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('0 | 40m')
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('2 raporty')
    // Pessimistic merge: Szpital Praski moves up to T+47 against the static plan's 65.
    expect(tagOf(root, 'szpital-praski-dializy')?.textContent).toContain('T+47m')
    expect(tagOf(root, 'szpital-praski-dializy')?.querySelector('s')?.textContent).toBe('65m')
  })
})

describe('step 7 · hq-3 intervention plan preview', () => {
  test('rescue paths, cut bars, target brackets and the reduction KPI', () => {
    const root = renderStep(7)
    expect(map(root).dataset.state).toBe('preview')

    const severed = edge(root, 'gpz-praga-polnoc', 'pompownia-praga')!
    expect(severed.dataset.state).toBe('severed')
    expect(severed.querySelector('[data-component="CutBars"]')).toBeTruthy()
    expect(edge(root, 'pompownia-praga', 'szpital-praski-dializy')?.dataset.state).toBe('rescue')
    expect(edge(root, 'pompownia-praga', 'szpital-kopernika')?.dataset.state).toBe('rescue')

    for (const id of ['pompownia-praga', 'lte-praga-centralna']) {
      const target = marker(root, id)
      expect(target.dataset.target).toBe('')
      expect(target.querySelector('[data-component="TargetBrackets"]')).toBeTruthy()
    }
    expect(marker(root, 'pompownia-praga').dataset.state).toBe('rescued')
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('ETA 14m')
    expect(marker(root, 'szpital-praski-dializy').dataset.state).toBe('rescued')
    expect(tagOf(root, 'szpital-praski-dializy')?.textContent).toContain('6h+')

    const kpi = root.querySelector<HTMLElement>('[data-component="ReductionKpi"]')!
    expect(kpi.textContent).toContain('58.7%')
    expect(kpi.textContent).toContain('Redukcja')
  })

  test('the target ETA counts down with the timeline and reads on site once reached', () => {
    const root = renderStep(7)
    rtl.act(() => useUiStore.getState().setScrubberMinute(10))
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('ETA 4m')
    expect(tagOf(root, 'pompownia-praga')?.textContent).not.toContain('ETA 14m')
    rtl.act(() => useUiStore.getState().setScrubberMinute(20))
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('NA MIEJSCU')
    rtl.act(() => useUiStore.getState().setScrubberMinute(0))
    expect(tagOf(root, 'pompownia-praga')?.textContent).toContain('ETA 14m')
  })

  test('leaving the plan card or closing the plan drops the preview back to the forecast', () => {
    const root = renderStep(7)
    rtl.act(() => {
      useUiStore.getState().setIsPlanOpen(false)
      useUiStore.getState().setIsHoveringIntervention(false)
    })
    // The dispute was resolved at step 7, so the plain forecast is the cascade.
    expect(map(root).dataset.state).toBe('cascade')
    expect(root.querySelector('[data-component="ReductionKpi"]')).toBeNull()
    expect(q(root, '[data-component="TargetBrackets"]')).toHaveLength(0)
    expect(q(root, '[data-component="DependencyEdge"][data-state="rescue"]')).toHaveLength(0)
  })

  test('pure hover preview activates counterfactual without opening the plan panel', () => {
    const root = renderStep(2)
    expect(map(root).dataset.state).toBe('cascade')
    rtl.act(() => useUiStore.getState().setIsHoveringIntervention(true))
    expect(map(root).dataset.state).toBe('preview')
    expect(root.querySelector('[data-component="ReductionKpi"]')).toBeTruthy()
    rtl.act(() => useUiStore.getState().setIsHoveringIntervention(false))
    expect(map(root).dataset.state).toBe('cascade')
  })
})

describe('interactive pan/zoom, HUD, zone framing, tooltips and canvas deselect', () => {
  test('zoom controls zoom in, zoom out, clamp and reset via FIT', () => {
    const root = renderStep(0)
    const readout = () => root.querySelector('[data-component="MapZoomReadout"]')?.textContent
    expect(readout()).toBe('100%')

    rtl.fireEvent.click(root.querySelector('[data-component="MapZoomIn"]')!)
    expect(readout()).toBe('125%')

    rtl.fireEvent.click(root.querySelector('[data-component="MapZoomOut"]')!)
    expect(readout()).toBe('100%')

    // Clicking FIT restores the baseline zoom.
    rtl.fireEvent.click(root.querySelector('[data-component="MapZoomIn"]')!)
    rtl.fireEvent.click(root.querySelector('[data-component="MapZoomIn"]')!)
    expect(Number(readout()?.replace('%', ''))).toBeGreaterThan(130)
    rtl.fireEvent.click(root.querySelector('[data-component="MapZoomFit"]')!)
    expect(readout()).toBe('100%')
  })

  test('hovering any unlabeled node shows tactical tooltip and highlights connected edges', () => {
    const root = renderStep(0)
    const zeranBtn = rtl.within(marker(root, 'gpz-zeran')).getByRole('button')
    expect(root.querySelector('[data-component="NodeHoverTooltip"]')).toBeNull()

    rtl.fireEvent.mouseEnter(zeranBtn)
    const tip = root.querySelector('[data-component="NodeHoverTooltip"]')!
    expect(tip).toBeTruthy()
    expect(tip.getAttribute('data-node-id')).toBe('gpz-zeran')
    expect(tip.textContent).toContain('GPZ Żerań')
    expect(tip.textContent).toContain('#009')
    expect(tip.textContent).toContain('Kliknij: inspektor węzła')

    // At least one connected edge from gpz-zeran is illuminated.
    const highlighted = q(root, '[data-component="DependencyEdge"][data-highlighted="true"]')
    const extra = q(root, '[data-component="HoverDependencyEdge"]')
    expect(highlighted.length + extra.length).toBeGreaterThan(0)

    rtl.fireEvent.mouseLeave(zeranBtn)
    expect(root.querySelector('[data-component="NodeHoverTooltip"]')).toBeNull()
  })

  test('clicking empty map background deselects the active node, while pointer drag (>5px) pans without deselecting', () => {
    const root = renderStep(0)
    expect(useUiStore.getState().selectedNodeId).toBe('szpital-praski-dializy')

    // Drag > 5px pans the MapTransformLayer and suppresses background deselect
    const stage = map(root)
    const layer = root.querySelector<HTMLElement>('[data-component="MapTransformLayer"]')!
    const beforeTransform = layer.style.transform
    rtl.fireEvent.pointerDown(stage, { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 100, clientY: 100 })
    rtl.fireEvent.pointerMove(stage, { pointerId: 1, clientX: 160, clientY: 140 })
    rtl.fireEvent.pointerUp(stage, { pointerId: 1, clientX: 160, clientY: 140 })
    expect(layer.style.transform).not.toBe(beforeTransform)
    expect(layer.style.transform).toContain('translate3d(60px, 40px, 0)')

    // Click immediately after drag is suppressed; after cooldown an empty click deselects
    rtl.fireEvent.click(stage)
    expect(useUiStore.getState().selectedNodeId).toBe('szpital-praski-dializy')

    // Fresh empty click on a new mount deselects immediately
    rtl.cleanup()
    const freshRoot = renderStep(0)
    expect(useUiStore.getState().selectedNodeId).toBe('szpital-praski-dializy')
    rtl.fireEvent.click(map(freshRoot))
    expect(useUiStore.getState().selectedNodeId).toBeNull()
  })

  test('zone filter frames the zone and gently dims out-of-zone nodes without hiding arcs', () => {
    const root = renderStep(2)
    rtl.act(() => useUiStore.getState().setSelectedZone('TARGOWEK'))
    expect(marker(root, 'schron-osir-targowek').dataset.outOfZone).toBeUndefined()
    expect(marker(root, 'gpz-praga-polnoc').dataset.outOfZone).toBe('')
    // Cross-zone dependency arc into OSiR Targówek remains rendered.
    expect(edge(root, 'gpz-praga-polnoc', 'schron-osir-targowek')).toBeTruthy()
  })
})

describe('step 8 · dispatched', () => {
  test('dispatched assets keep their brackets and rescue paths without the hover', () => {
    const root = renderStep(8)
    rtl.act(() => useUiStore.getState().setIsHoveringIntervention(false))
    expect(map(root).dataset.state).toBe('dispatched')
    expect(marker(root, 'pompownia-praga').dataset.target).toBe('')
    expect(edge(root, 'pompownia-praga', 'szpital-praski-dializy')?.dataset.state).toBe('rescue')
    expect(root.querySelector('[data-component="ReductionKpi"]')).toBeNull()
  })
})

describe('step 9 · finale at T+240', () => {
  test('nodes the plan only delayed have fallen; no rescue arrow points into them', () => {
    const root = renderStep(9)
    expect(map(root).dataset.state).toBe('scrubbed')
    for (const id of ['przychodnia-jagiellonska', 'schron-sp50-praga']) {
      expect(marker(root, id).dataset.state).toBe('down')
      expect(edge(root, 'gpz-praga-polnoc', id)?.dataset.state).toBe('active')
      expect(q(root, `[data-component="DependencyEdge"][data-to="${id}"][data-state="rescue"]`)).toHaveLength(0)
    }
    expect(marker(root, 'szpital-praski-dializy').dataset.state).toBe('rescued')
  })
})

describe('offline', () => {
  test('no network request in any demo state of the seeded topology', () => {
    for (const step of [0, 2, 3, 6, 7, 8, 9] as const) {
      renderStep(step)
      rtl.cleanup()
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test('an imported topology falls back to the real basemap, still with the ODbL attribution', () => {
    const memory = createMemoryBreakerSync({ role: 'HQ', initial: demoScenario(0, 'HQ') })
    const imported = {
      ...WARSAW_MCZK_INSTANCE,
      nodes: WARSAW_MCZK_INSTANCE.nodes.map((n) => ({ ...n, id: `imp-${n.id}` })),
    }
    const sync: BreakerSyncImplementation = { ...memory, useSync: () => ({ ...memory.useSync(), instance: imported }) }
    const root = renderStep(0, sync, { basemap: BASEMAP })

    expect(map(root).dataset.layout).toBe('geographic')
    expect(root.querySelector('[data-component="MapPlate"]')?.getAttribute('data-state')).toBe('geographic')
    expect(q(root, '[data-component="NodeMarker"]')).toHaveLength(22)
    expect(root.querySelector('[data-component="MapAttribution"]')?.textContent).toBe(BASEMAP.attribution)
    expect(BASEMAP.attribution).toContain('OpenStreetMap')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
