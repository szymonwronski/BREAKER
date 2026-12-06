import { describe, expect, test } from 'bun:test'
import { WARSAW_MCZK_INSTANCE, type InfrastructureNode } from '../../../../contracts/index.ts'
import { deriveBreakerState } from '../../../sync/breakerCore.ts'
import { demoScenario, type DemoStep } from '../../../sync/demoScenario.ts'
import { SCHEMATIC_PLACEMENTS, hasSchematicLayout, layoutFor } from '../layout.ts'
import { assetShortLabel, buildMapModel, dormantPairs, formatPercent, reportsLabel, type MapModel } from '../mapModel.ts'
import {
  bracketPath,
  octilinearRoute,
  pathData,
  pointAlong,
  routeLength,
  severedEdge,
  trimRoute,
} from '../octilinear.ts'
import { DISTRICT_PATHS, HALO_PATH, PLATE_HEIGHT, PLATE_LABELS, PLATE_WIDTH, RIVER_SCANLINES, ZONE_PATH } from '../plate.ts'

const I = WARSAW_MCZK_INSTANCE

/** The model exactly as WarsawMap builds it at demo step `step` (UI store values from the scenario). */
function modelAt(
  step: DemoStep,
  ui: { scrubberMinute?: number; isHoveringIntervention?: boolean; isPlanOpen?: boolean; selectedNodeId?: string | null } = {},
): MapModel {
  const scenario = demoScenario(step, 'HQ')
  const merged = { scrubberMinute: 0, isHoveringIntervention: false, isPlanOpen: false, selectedNodeId: null, ...scenario.ui, ...ui }
  const derived = deriveBreakerState({ instance: I, events: scenario.events, scrubberMinute: merged.scrubberMinute })
  return buildMapModel({ instance: I, ...derived, ...merged })
}

const node = (m: MapModel, id: string) => m.nodes.find((n) => n.id === id)!
const edge = (m: MapModel, from: string, to: string) => m.edges.find((e) => e.from === from && e.to === to)

describe('octilinear routing reproduces the hq-1 edges', () => {
  const gpz = { x: 560, y: 300 }
  const pump = { x: 480, y: 400 }
  const lte = { x: 760, y: 470 }

  test('steeper than 45°: straight leg first, then the diagonal', () => {
    const route = octilinearRoute(gpz, pump)
    expect(route).toEqual([gpz, { x: 560, y: 320 }, pump])
    expect(pathData(trimRoute(route, 20, 20))).toBe('M560 320 L494.14 385.86')
  })

  test('flatter than 45°: diagonal first, then the straight leg (GPZ → LTE)', () => {
    expect(pathData(trimRoute(octilinearRoute(gpz, lte), 20, 20))).toBe('M574.14 314.14 L730 470 L740 470')
  })

  test('every segment is horizontal, vertical or at 45°', () => {
    for (const [a, b] of [
      [gpz, pump],
      [gpz, lte],
      [pump, { x: 380, y: 640 }],
      [{ x: 0, y: 0 }, { x: 0, y: 50 }],
      [{ x: 0, y: 0 }, { x: -30, y: 30 }],
    ] as const) {
      const route = octilinearRoute(a, b)
      for (let i = 1; i < route.length; i++) {
        const dx = Math.abs(route[i]!.x - route[i - 1]!.x)
        const dy = Math.abs(route[i]!.y - route[i - 1]!.y)
        expect(dx === 0 || dy === 0 || Math.abs(dx - dy) < 1e-9).toBe(true)
      }
    }
  })

  test('severed edge: line stops 29 px early, two cut bars across it (hq-3)', () => {
    const cut = severedEdge(octilinearRoute(gpz, pump), 20, 20)!
    expect(cut.d).toBe('M560 320 L514.65 365.35')
    expect(cut.bars).toBe('M520.31 371.01L508.99 359.69M513.23 378.08L501.92 366.77')
  })

  test('trimming more than the route leaves nothing', () => {
    expect(trimRoute([{ x: 0, y: 0 }, { x: 30, y: 0 }], 20, 20)).toEqual([])
    expect(severedEdge([{ x: 0, y: 0 }, { x: 30, y: 0 }], 20, 20)).toBeNull()
  })

  test('pointAlong / routeLength', () => {
    const route = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]
    expect(routeLength(route)).toBe(20)
    expect(pointAlong(route, 15)).toEqual({ point: { x: 10, y: 5 }, dir: { x: 0, y: 1 } })
    expect(pointAlong(route, 99).point).toEqual({ x: 10, y: 10 })
  })

  test('brackets match hq-0 (selection) and hq-3 (target)', () => {
    expect(bracketPath({ x: 548, y: 520 }, 46, 10)).toBe(
      'M502 484L502 474L512 474M502 556L502 566L512 566M594 484L594 474L584 474M594 556L594 566L584 566',
    )
    expect(bracketPath({ x: 480, y: 400 }, 26, 8)).toBe(
      'M454 382L454 374L462 374M454 418L454 426L462 426M506 382L506 374L498 374M506 418L506 426L498 426',
    )
  })
})

describe('plate and layout', () => {
  test('the plate is the design box with every layer present', () => {
    expect([PLATE_WIDTH, PLATE_HEIGHT]).toEqual([980, 796])
    expect(ZONE_PATH.startsWith('M')).toBe(true)
    expect(DISTRICT_PATHS).toHaveLength(3)
    expect(RIVER_SCANLINES.map((s) => s.fill)).toEqual(['#3552e8', '#2a43c4', '#5873ff'])
    expect(HALO_PATH.length).toBeGreaterThan(100)
    expect(PLATE_LABELS.map((l) => l.text)).toEqual(['Praga-Północ', 'Śródmieście', 'Targówek', "52°15'N", "21°02'E"])
  })

  test('all 22 seeded nodes have a schematic position inside the box, demo nodes at the README §7 references', () => {
    expect(hasSchematicLayout(I.nodes)).toBe(true)
    expect(Object.keys(SCHEMATIC_PLACEMENTS).sort()).toEqual(I.nodes.map((n) => n.id).sort())
    for (const p of Object.values(SCHEMATIC_PLACEMENTS)) {
      expect(p.x).toBeGreaterThan(0)
      expect(p.x).toBeLessThan(PLATE_WIDTH)
      expect(p.y).toBeGreaterThan(0)
      expect(p.y).toBeLessThan(PLATE_HEIGHT)
    }
    const at = (id: string) => [SCHEMATIC_PLACEMENTS[id]!.x, SCHEMATIC_PLACEMENTS[id]!.y]
    expect(at('gpz-praga-polnoc')).toEqual([560, 300])
    expect(at('pompownia-praga')).toEqual([480, 400])
    expect(at('szpital-praski-dializy')).toEqual([548, 520])
    expect(at('przychodnia-jagiellonska')).toEqual([640, 630])
    expect(at('schron-sp50-praga')).toEqual([700, 730])
    expect(at('lte-praga-centralna')).toEqual([760, 470])
    expect(at('schron-osir-targowek')).toEqual([740, 160])
    expect(at('szpital-kopernika')).toEqual([380, 640])
  })

  test('an imported topology falls back to real coordinates', () => {
    const imported: InfrastructureNode[] = I.nodes.slice(0, 3).map((n) => ({ ...n, id: `imp-${n.id}` }))
    const layout = layoutFor(imported)
    expect(layout.kind).toBe('geographic')
    expect(Object.keys(layout.placements)).toHaveLength(3)
    for (const p of Object.values(layout.placements)) {
      expect(p.x).toBeGreaterThanOrEqual(0)
      expect(p.x).toBeLessThanOrEqual(PLATE_WIDTH)
    }
    expect(hasSchematicLayout([])).toBe(false)
  })
})

describe('copy helpers', () => {
  test('KPI percent, Polish report plurals, asset short labels', () => {
    expect(formatPercent(58.71)).toBe('58.7%')
    expect(formatPercent(86)).toBe('86%')
    expect([1, 2, 4, 5, 12, 22].map(reportsLabel)).toEqual(['1 raport', '2 raporty', '4 raporty', '5 raportów', '12 raportów', '22 raporty'])
    expect(assetShortLabel('Agregat Mobilny #1 (250 kVA · PSP)')).toBe('agregat #1')
    expect(assetShortLabel('Cysterna Wody Pitnej #1 (10 000 L · MPWiK)')).toBe('cysterna #1')
    expect(assetShortLabel('Brygada')).toBe('brygada')
  })
})

describe('dormant web (hq-0)', () => {
  test('transitive reduction: no redundant feeds, no generator links', () => {
    const keys = [...dormantPairs(I.nodes).keys()]
    expect(keys).toContain('gpz-praga-polnoc>pompownia-praga')
    expect(keys).toContain('pompownia-praga>szpital-praski-dializy')
    expect(keys).toContain('gpz-praga-polnoc>lte-praga-centralna')
    // Szpital Praski already depends on GPZ through the pump.
    expect(keys).not.toContain('gpz-praga-polnoc>szpital-praski-dializy')
    expect(keys.some((k) => k.includes('agregat'))).toBe(false)
  })

  test('a dependency cycle keeps both feeds into the node behind it', () => {
    const [a, b, n] = I.nodes.filter((x) => x.type !== 'BACKUP_SOURCE').slice(0, 3).map((x) => ({ ...x, dependencies: [] as InfrastructureNode['dependencies'] }))
    const dep = (on: string) => ({ ...I.nodes.find((x) => x.dependencies.length > 0)!.dependencies[0]!, inputNodeIds: [on] })
    const nodes: InfrastructureNode[] = [
      { ...a!, dependencies: [dep(b!.id)] },
      { ...b!, dependencies: [dep(a!.id)] },
      { ...n!, dependencies: [dep(a!.id), dep(b!.id)] },
    ]
    const keys = [...dormantPairs(nodes).keys()]
    expect(keys).toContain(`${a!.id}>${n!.id}`)
    expect(keys).toContain(`${b!.id}>${n!.id}`)
  })
})

describe('map model across the DEMO.md steps', () => {
  test('step 0: nominal, Szpital Praski selected, quiet web', () => {
    const m = modelAt(0, { selectedNodeId: 'szpital-praski-dializy' })
    expect(m.state).toBe('nominal')
    expect(m.nodes).toHaveLength(22)
    expect(m.nodes.every((n) => n.state === 'nominal')).toBe(true)
    expect(m.nodes.filter((n) => n.kind === null)).toHaveLength(4)
    expect(m.edges.every((e) => e.state === 'dormant')).toBe(true)
    expect(m.halos).toEqual([])
    const szpital = node(m, 'szpital-praski-dializy')
    expect(szpital.selected).toBe(true)
    expect(szpital.ring).toEqual({ innerMinutes: 240, outerMinutes: 240, variant: 'nominal' })
    expect(szpital.tag).toMatchObject({ variant: 'selected', name: 'Szpital Praski', line: { text: '#004 · w normie' } })
    expect(node(m, 'gpz-praga-polnoc').tag).toMatchObject({ countdown: null, name: 'GPZ Praga-Północ' })
    expect(node(m, 'gpz-zeran').tag).toBeNull()
  })

  test('step 2: cascade from GPZ Praga with the hq-1 countdowns', () => {
    const m = modelAt(2)
    expect(m.state).toBe('cascade')
    expect(node(m, 'gpz-praga-polnoc').state).toBe('down')
    expect(m.halos).toEqual([SCHEMATIC_PLACEMENTS['gpz-praga-polnoc']!])
    const countdown = (id: string) => node(m, id).tag?.countdown?.text
    expect(['gpz-praga-polnoc', 'pompownia-praga', 'schron-osir-targowek', 'szpital-praski-dializy', 'lte-praga-centralna', 'schron-sp50-praga', 'szpital-kopernika'].map(countdown)).toEqual(
      ['T+0', 'T+18m', 'T+55m', 'T+65m', 'T+82m', 'T+108m', 'T+113m'],
    )
    expect(node(m, 'gpz-praga-polnoc').tag?.line?.text).toBe('awaria · 110 kV')
    expect(node(m, 'szpital-praski-dializy').tag?.line?.text).toBe('prąd ok · brak wody')
    expect(node(m, 'lte-praga-centralna').tag?.line?.text).toBe('zanik GSM')
    expect(node(m, 'szpital-praski-dializy').ring).toEqual({ innerMinutes: 240, outerMinutes: 65, variant: 'alert' })
    for (const id of ['pompownia-praga', 'szpital-praski-dializy', 'lte-praga-centralna', 'szpital-kopernika']) {
      expect(node(m, id).state).toBe('buffer')
    }
    expect(edge(m, 'gpz-praga-polnoc', 'pompownia-praga')?.state).toBe('active')
    expect(edge(m, 'gpz-praga-polnoc', 'lte-praga-centralna')?.state).toBe('active')
    expect(edge(m, 'pompownia-praga', 'szpital-praski-dializy')?.state).toBe('downstream')
    expect(m.edges.every((e) => e.state === 'active' || e.state === 'downstream')).toBe(true)
    // Generators have no tag of their own.
    expect(node(m, 'agregat-szpital-praski').tag).toBeNull()
  })

  test('step 3: scrubbed to T+90, hatch over Praga, fallen vs counting down', () => {
    const m = modelAt(3)
    expect(m.state).toBe('scrubbed')
    expect(m.blackoutHatch).toBe(true)
    expect(node(m, 'pompownia-praga')).toMatchObject({ state: 'down', tag: { countdown: { text: 'AWARIA', tone: 'alert' }, line: { text: 'od 18:18' } } })
    expect(node(m, 'szpital-praski-dializy').tag).toMatchObject({ countdown: { text: 'AWARIA', tone: 'alert' }, line: { text: 'od 19:05 · brak wody' } })
    expect(node(m, 'lte-praga-centralna').tag).toMatchObject({ countdown: { text: 'AWARIA', tone: 'alert' }, line: { text: 'od 19:22 · zanik GSM' } })
    expect(node(m, 'schron-sp50-praga').tag?.countdown?.text).toBe('za 18m')
    expect(node(m, 'szpital-kopernika').tag?.countdown?.text).toBe('za 23m')
    expect(node(m, 'gpz-praga-polnoc').tag).toMatchObject({ countdown: { text: 'AWARIA', tone: 'alert' }, line: { text: 'od 18:00' } })
    expect(node(m, 'szpital-praski-dializy').ring).toEqual({ innerMinutes: 150, outerMinutes: 0, variant: 'alert' })
  })

  test('step 6: conflict on the pump, Szpital Praski T+47 vs static plan 65', () => {
    const m = modelAt(6)
    expect(m.state).toBe('conflict')
    expect(node(m, 'pompownia-praga')).toMatchObject({
      state: 'conflict',
      tag: { countdown: { text: '0 | 40m', tone: 'text' }, line: { text: '2 raporty' } },
    })
    expect(node(m, 'szpital-praski-dializy').tag).toMatchObject({
      countdown: { text: 'T+47m' },
      line: { text: 'plan stat. ', struck: '65m' },
    })
    // Full strength only out of the failed source with the halo; the disputed pump's feeds are downstream.
    for (const e of m.edges) expect(e.state).toBe(e.from === 'gpz-praga-polnoc' ? 'active' : 'downstream')
  })

  test('step 7: hovering the plan previews the rescue (hq-3)', () => {
    const m = modelAt(7)
    expect(m.state).toBe('preview')
    expect(m.reductionKpi).toBe('58.7%')
    expect(m.haloOpacity).toBe(0.4)
    expect(node(m, 'gpz-praga-polnoc')).toMatchObject({ dimmed: true, tag: { countdown: { faded: true }, line: { text: 'blokada agregatu' } } })
    expect(node(m, 'pompownia-praga')).toMatchObject({ state: 'rescued', target: true, tag: { countdown: { text: 'ETA 14m', tone: 'rescue' }, line: { text: 'agregat #1' } } })
    expect(node(m, 'lte-praga-centralna')).toMatchObject({ target: true, tag: { countdown: { text: 'ETA 19m' }, line: { text: 'agregat #2' } } })
    expect(node(m, 'szpital-praski-dializy')).toMatchObject({
      state: 'rescued',
      ring: { outerMinutes: 240, variant: 'rescue' },
      tag: { countdown: { text: '6h+', tone: 'rescue' }, line: { text: 'prąd ok · woda ok' } },
    })
    // N4: merely delayed nodes keep a countdown with their new time.
    expect(node(m, 'przychodnia-jagiellonska')).toMatchObject({ state: 'rescued', tag: { countdown: { text: 'T+95m' } } })
    // Saved secondary node: name only.
    expect(node(m, 'szpital-kopernika').tag).toMatchObject({ countdown: null, name: 'Szpital Kopernika' })
    expect(node(m, 'schron-osir-targowek').tag?.line?.text).toBe('brak rezerwy')
    expect(edge(m, 'gpz-praga-polnoc', 'pompownia-praga')).toMatchObject({ state: 'severed' })
    expect(edge(m, 'gpz-praga-polnoc', 'pompownia-praga')?.bars).toBeTruthy()
    expect(edge(m, 'gpz-praga-polnoc', 'lte-praga-centralna')?.state).toBe('severed')
    expect(edge(m, 'pompownia-praga', 'szpital-praski-dializy')?.state).toBe('rescue')
    expect(edge(m, 'pompownia-praga', 'szpital-kopernika')?.state).toBe('rescue')
    expect(edge(m, 'gpz-praga-polnoc', 'schron-osir-targowek')?.state).toBe('active')
    // Only the rescue path is drawn into a saved or delayed node.
    expect(edge(m, 'gpz-praga-polnoc', 'przychodnia-jagiellonska')).toBeUndefined()
  })

  test('step 7 without the hover or open plan: the plain step-6 forecast, no targets', () => {
    const m = modelAt(7, { isHoveringIntervention: false, isPlanOpen: false })
    expect(m.reductionKpi).toBeNull()
    expect(m.nodes.some((n) => n.target)).toBe(false)
    expect(node(m, 'pompownia-praga').state).toBe('down')
  })

  test('step 8: dispatched assets keep their brackets and rescue paths without the hover', () => {
    const m = modelAt(8, { isHoveringIntervention: false, isPlanOpen: false })
    expect(m.state).toBe('dispatched')
    expect(m.reductionKpi).toBeNull()
    expect(node(m, 'pompownia-praga').target).toBe(true)
    expect(node(m, 'szpital-praski-dializy').state).toBe('rescued')
    expect(edge(m, 'gpz-praga-polnoc', 'pompownia-praga')?.state).toBe('severed')
    expect(edge(m, 'pompownia-praga', 'szpital-praski-dializy')?.state).toBe('rescue')
  })

  test('step 9: delayed nodes that fall by T+240 show their own threat edge, not a rescue arrow', () => {
    const m = modelAt(9)
    expect(m.state).toBe('scrubbed')
    for (const id of ['przychodnia-jagiellonska', 'schron-sp50-praga']) {
      const fallen = node(m, id)
      expect(fallen.state).toBe('down')
      expect(fallen.tag?.countdown).toEqual({ text: 'AWARIA', tone: 'alert', faded: false })
      expect(fallen.tag?.line?.text).toMatch(/^od \d\d:\d\d$/)
      expect(edge(m, 'gpz-praga-polnoc', id)?.state).toBe('active')
      expect(edge(m, 'pompownia-praga', id)).toBeUndefined()
    }
    // The saved ones keep their rescue path to the end.
    expect(node(m, 'szpital-praski-dializy').state).toBe('rescued')
    expect(edge(m, 'pompownia-praga', 'szpital-praski-dializy')?.state).toBe('rescue')
  })
})
