import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_EMERGENCY_ASSETS,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  WARSAW_MCZK_INSTANCE,
} from '../../../contracts/index.ts'
import type {
  AdministrativeInstance,
  DependencyRule,
  EmergencyAsset,
  InfrastructureNode,
  InterventionPlan,
  OperationalStatus,
  ReconciledNodeState,
} from '../../../contracts/index.ts'
import {
  MAX_EXHAUSTIVE_COMBINATIONS,
  canAssetServeNode,
  cascadeDamage,
  computeOptimalIntervention,
  forecastFailMinutes,
} from '../solver.ts'

/* ============================================================================
 * Fixtures
 * ========================================================================== */

type StateOverride = Partial<Pick<ReconciledNodeState, 'effectiveStatus' | 'overriddenBufferMinutes' | 'dispute'>>
type States = Record<string, ReconciledNodeState>

function statesFor(instance: AdministrativeInstance, overrides: Record<string, StateOverride> = {}): States {
  const out: States = {}
  for (const node of instance.nodes) {
    out[node.id] = {
      nodeId: node.id,
      nodeNumericId: node.numericId,
      effectiveStatus: node.defaultStatus,
      overriddenBufferMinutes: null,
      activeRequests: [],
      dispatchedAssetIds: [],
      latestHeadHash: 0,
      dispute: null,
      ...overrides[node.id],
    }
  }
  return out
}

const W = WARSAW_MCZK_INSTANCE
const GPZ_DOWN: StateOverride = { effectiveStatus: 'DOWN', overriddenBufferMinutes: 0 }

/** Act I: only GPZ Praga-Północ reported DOWN (pump still on its 18 min UPS). */
const PRE_CONFLICT = statesFor(W, { 'gpz-praga-polnoc': GPZ_DOWN })

/** Act II: Patrol #103 (BACKUP 40) vs Basement #102 (DOWN 0) — Safety-First keeps the worst leaf. */
const ACT3_DISPUTED = statesFor(W, {
  'gpz-praga-polnoc': GPZ_DOWN,
  'pompownia-praga': {
    effectiveStatus: 'DOWN',
    overriddenBufferMinutes: 0,
    dispute: {
      nodeId: 'pompownia-praga',
      nodeNumericId: 2,
      competingEvents: [DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
      pessimisticStatus: 'DOWN',
      pessimisticBufferMinutes: 0,
      optimisticStatus: 'BACKUP',
      optimisticBufferMinutes: 40,
      downstreamRiskDeltaMinutes: 40,
    },
  },
})

/** After Click 6: dispatcher confirms crew #102 (DOWN, 0 min). */
const ACT3_RESOLVED = statesFor(W, {
  'gpz-praga-polnoc': GPZ_DOWN,
  'pompownia-praga': { effectiveStatus: 'DOWN', overriddenBufferMinutes: 0 },
})

/** What naive Last-Write-Wins would believe (Patrol #103's skewed-clock report). */
const NAIVE_LWW = statesFor(W, {
  'gpz-praga-polnoc': GPZ_DOWN,
  'pompownia-praga': { effectiveStatus: 'BACKUP', overriddenBufferMinutes: 40 },
})

function node(
  id: string,
  dependencies: DependencyRule[] = [],
  extra: Partial<InfrastructureNode> = {},
): InfrastructureNode {
  return {
    id,
    numericId: 1,
    name: id.toUpperCase(),
    shortLabel: id,
    zone: 'PRAGA_POLNOC',
    type: 'SHELTER',
    silhouette: 'OCTAGON',
    lat: 52.25,
    lng: 21.03,
    peopleAffected: 1000,
    criticalityWeight: 50,
    canReceiveMobileGenerator: false,
    canReceiveWaterTanker: false,
    defaultStatus: 'UP',
    dependencies,
    ...extra,
  }
}

function rule(
  resource: DependencyRule['resource'],
  gate: DependencyRule['gate'],
  inputNodeIds: string[],
  localBufferMinutes: number,
): DependencyRule {
  return {
    ruleId: `r-${resource}-${inputNodeIds.join('-')}`,
    resource,
    gate,
    inputNodeIds,
    localBufferMinutes,
    provenance: 'OSM_ZONAL_MODEL',
  }
}

function gpz(id = 'gpz', extra: Partial<InfrastructureNode> = {}): InfrastructureNode {
  return node(id, [], { type: 'SUBSTATION_GPZ', silhouette: 'HEXAGON', criticalityWeight: 95, ...extra })
}

function instanceOf(nodes: InfrastructureNode[]): AdministrativeInstance {
  return { ...W, instanceId: 'test', nodes }
}

function generator(id: string, etaMinutes: number, extra: Partial<EmergencyAsset> = {}): EmergencyAsset {
  return {
    id,
    numericAssetId: 9,
    name: id,
    kind: 'MOBILE_GENERATOR',
    providesResource: 'POWER',
    addedBufferMinutes: 360,
    etaMinutes,
    assignedToNodeId: null,
    ...extra,
  }
}

const GEN_1 = DEFAULT_EMERGENCY_ASSETS[0]!
const GEN_2 = DEFAULT_EMERGENCY_ASSETS[1]!
const TANKER = DEFAULT_EMERGENCY_ASSETS[2]!

function peopleAtRisk(instance: AdministrativeInstance, fails: Record<string, number | null>): number {
  return instance.nodes.reduce((sum, n) => sum + ((fails[n.id] ?? null) !== null ? n.peopleAffected : 0), 0)
}

function placementSummary(plan: InterventionPlan) {
  return plan.placements.map((p) => [p.assetId, p.targetNodeId, p.arrivalMarginMinutes])
}

/** Every recommendation must be physically possible, ETA-feasible, and self-consistent. */
function expectPlanInvariants(
  instance: AdministrativeInstance,
  states: States,
  assets: readonly EmergencyAsset[],
  plan: InterventionPlan,
  horizon = 240,
) {
  const nodes = new Map(instance.nodes.map((n) => [n.id, n]))
  const assetById = new Map(assets.map((a) => [a.id, a]))
  const committed = assets
    .filter((a) => a.assignedToNodeId !== null)
    .map((a) => ({
      assetId: a.id,
      assetName: a.name,
      targetNodeId: a.assignedToNodeId!,
      targetNodeName: '',
      providesResource: a.providesResource,
      addedBufferMinutes: a.addedBufferMinutes,
      etaMinutes: a.etaMinutes,
      arrivalMarginMinutes: 0,
    }))
  const baseline = forecastFailMinutes(instance, states, committed, horizon)
  const usedAssets = new Set<string>()
  const slots = new Set<string>()

  for (const p of plan.placements) {
    const asset = assetById.get(p.assetId)
    const target = nodes.get(p.targetNodeId)
    expect(asset).toBeDefined()
    expect(target).toBeDefined()
    if (!asset || !target) return
    expect(asset.assignedToNodeId).toBeNull()
    expect(usedAssets.has(asset.id)).toBe(false)
    usedAssets.add(asset.id)
    const slot = `${p.targetNodeId}:${p.providesResource}`
    expect(slots.has(slot)).toBe(false)
    slots.add(slot)

    expect(canAssetServeNode(asset, target)).toBe(true)
    if (asset.kind === 'MOBILE_GENERATOR') {
      expect(target.type).not.toBe('SUBSTATION_GPZ')
      expect(target.canReceiveMobileGenerator).toBe(true)
    }
    if (asset.providesResource === 'WATER') expect(target.canReceiveWaterTanker).toBe(true)
    expect(Number.isFinite(p.arrivalMarginMinutes)).toBe(true)
    expect(p.arrivalMarginMinutes).toBeGreaterThanOrEqual(0)
    // Pruning rule: only nodes threatened within the horizon are ever targeted.
    expect(baseline[p.targetNodeId]).not.toBeNull()
    expect([p.etaMinutes, p.addedBufferMinutes, p.providesResource, p.assetName]).toEqual([
      asset.etaMinutes,
      asset.addedBufferMinutes,
      asset.providesResource,
      asset.name,
    ])
    expect(p.targetNodeName).toBe(target.name)
  }

  const after = forecastFailMinutes(instance, states, [...committed, ...plan.placements], horizon)
  expect(plan.cascadeReductionPercent).toBeGreaterThanOrEqual(0)
  expect(plan.cascadeReductionPercent).toBeLessThanOrEqual(100)
  expect(plan.baselinePeopleAtRisk).toBe(peopleAtRisk(instance, baseline))
  expect(plan.postInterventionPeopleAtRisk).toBe(peopleAtRisk(instance, after))
  expect(plan.postInterventionPeopleAtRisk).toBeLessThanOrEqual(plan.baselinePeopleAtRisk)
  expect(plan.peopleSaved).toBe(plan.baselinePeopleAtRisk - plan.postInterventionPeopleAtRisk)
  expect(new Set(plan.savedNodeIds).size).toBe(plan.savedNodeIds.length)
  for (const id of plan.savedNodeIds) {
    expect(baseline[id]).not.toBeNull()
    expect(after[id]).toBeNull()
  }
  if (plan.newCommsBlackoutMinute !== null) {
    expect(plan.baselineCommsBlackoutMinute).not.toBeNull()
    expect(plan.newCommsBlackoutMinute).toBeGreaterThanOrEqual(plan.baselineCommsBlackoutMinute!)
  }
  for (const value of [
    plan.baselinePeopleAtRisk,
    plan.postInterventionPeopleAtRisk,
    plan.peopleSaved,
    plan.criticalFacilitiesSaved,
    plan.cascadeReductionPercent,
    plan.candidateCombinationsEvaluated,
    plan.solverComputeTimeMs,
  ]) {
    expect(Number.isFinite(value)).toBe(true)
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

function mulberry32(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* ============================================================================
 * Fail-time model (shared with the cascade engine)
 * ========================================================================== */

describe('forecastFailMinutes — SPEC §1.1 fail-time model', () => {
  test('AC-02: GPZ Praga DOWN at T=0 produces the Warsaw cascade timers', () => {
    const fails = forecastFailMinutes(W, PRE_CONFLICT, [])
    expect(fails).toMatchObject({
      'gpz-praga-polnoc': 0,
      'pompownia-praga': 18,
      'schron-osir-targowek': 55,
      'szpital-praski-dializy': 65,
      'lte-praga-centralna': 82,
      'przychodnia-jagiellonska': 93,
      'schron-sp50-praga': 108,
      'szpital-kopernika': 113,
      'wezel-cieplny-praga': 130,
      'agregat-szpital-praski': 240,
      // Dual-fed from GPZ Żerań (OR gate) and the left bank stay up.
      'pompownia-targowek': null,
      'szpital-brodnowski': null,
      'stacja-filtrow-mpwik': null,
      'szpital-banacha': null,
    })
  })

  test('AC-05: Safety-First dispute moves Szpital Praski to T+47m, naive LWW would say T+87m', () => {
    expect(forecastFailMinutes(W, ACT3_DISPUTED, [])['szpital-praski-dializy']).toBe(47)
    expect(forecastFailMinutes(W, NAIVE_LWW, [])['szpital-praski-dializy']).toBe(87)
  })

  test('nominal city: nothing fails within the horizon', () => {
    const fails = forecastFailMinutes(W, statesFor(W), [])
    expect(Object.values(fails).every((minute) => minute === null)).toBe(true)
  })

  test('BACKUP/CRITICAL with a reported buffer fails by that buffer even if the model sees no outage', () => {
    const instance = instanceOf([gpz(), node('a', [rule('POWER', 'OR', ['gpz'], 90)]), node('b', [rule('POWER', 'OR', ['gpz'], 90)]), node('c', [rule('POWER', 'OR', ['gpz'], 90)])])
    const fails = forecastFailMinutes(
      instance,
      statesFor(instance, {
        a: { effectiveStatus: 'BACKUP', overriddenBufferMinutes: 40 },
        b: { effectiveStatus: 'CRITICAL', overriddenBufferMinutes: 5 },
        c: { effectiveStatus: 'UP', overriddenBufferMinutes: 10 },
      }),
      [],
    )
    expect(fails).toEqual({ gpz: null, a: 40, b: 5, c: null })
  })

  test('reported buffer overrides the clause buffer once upstream fails', () => {
    const instance = instanceOf([gpz(), node('a', [rule('POWER', 'OR', ['gpz'], 90)]), node('b', [rule('WATER', 'AND', ['a'], 30)])])
    const fails = forecastFailMinutes(
      instance,
      statesFor(instance, { gpz: GPZ_DOWN, a: { effectiveStatus: 'BACKUP', overriddenBufferMinutes: 12 } }),
      [],
    )
    expect(fails.a).toBe(12)
    expect(fails.b).toBe(42)
  })

  test('an UP report carries no buffer: UP / 0m ("Sprawny") and UP / 360m keep the catalog buffers', () => {
    const instance = instanceOf([gpz(), node('a', [rule('POWER', 'OR', ['gpz'], 18)]), node('b', [rule('POWER', 'OR', ['gpz'], 18)])])
    const fails = forecastFailMinutes(
      instance,
      statesFor(instance, {
        gpz: GPZ_DOWN,
        a: { effectiveStatus: 'UP', overriddenBufferMinutes: 0 },
        b: { effectiveStatus: 'UP', overriddenBufferMinutes: 360 },
      }),
      [],
    )
    expect(fails.a).toBe(18)
    expect(fails.b).toBe(18)
  })

  test('OR waits for the last input, AND trips on the first', () => {
    const instance = instanceOf([
      gpz('g1'),
      gpz('g2'),
      node('or', [rule('POWER', 'OR', ['g1', 'g2'], 10)]),
      node('and', [rule('POWER', 'AND', ['g1', 'g2'], 10)]),
    ])
    const fails = forecastFailMinutes(instance, statesFor(instance, { g1: GPZ_DOWN }), [])
    expect(fails.or).toBeNull()
    expect(fails.and).toBe(10)
  })

  test('dangling input ids never fail; empty-input clauses impose nothing', () => {
    const instance = instanceOf([
      gpz(),
      node('or-ghost', [rule('POWER', 'OR', ['gpz', 'ghost'], 10)]),
      node('and-ghost', [rule('POWER', 'AND', ['gpz', 'ghost'], 10)]),
      node('empty', [rule('POWER', 'OR', [], 5)]),
    ])
    const fails = forecastFailMinutes(instance, statesFor(instance, { gpz: GPZ_DOWN }), [])
    expect(fails).toEqual({ gpz: 0, 'or-ghost': null, 'and-ghost': 10, empty: null })
  })

  test('dependency cycles terminate at the right fixed point', () => {
    const instance = instanceOf([
      gpz(),
      node('a', [rule('POWER', 'OR', ['gpz'], 10), rule('WATER', 'AND', ['b'], 20)]),
      node('b', [rule('POWER', 'OR', ['gpz'], 30), rule('WATER', 'AND', ['a'], 20)]),
    ])
    expect(forecastFailMinutes(instance, statesFor(instance, { gpz: GPZ_DOWN }), [])).toEqual({ gpz: 0, a: 10, b: 30 })
  })

  test('malformed input never throws: duplicate node ids, unknown states, NaN buffers', () => {
    const instance = instanceOf([
      gpz(),
      node('a', [rule('POWER', 'OR', ['gpz'], Number.NaN)]),
      node('a', [rule('POWER', 'OR', ['gpz'], 500)]),
    ])
    const states = { ...statesFor(instance, { gpz: GPZ_DOWN }), ghost: statesFor(W)['gpz-praga-polnoc']! }
    expect(forecastFailMinutes(instance, states, [])).toEqual({ gpz: 0, a: 0 })
  })

  test('restored node: bridged dependents survive, short-buffer dependents still fail', () => {
    const instance = instanceOf([
      gpz(),
      node('pump', [rule('POWER', 'OR', ['gpz'], 0)], { type: 'WATER_PUMP', canReceiveMobileGenerator: true }),
      node('hospital', [rule('WATER', 'AND', ['pump'], 30)], { type: 'MEDICAL' }),
      node('dorm', [rule('WATER', 'AND', ['pump'], 5)]),
    ])
    const states = statesFor(instance, { gpz: GPZ_DOWN, pump: GPZ_DOWN })
    const placement = {
      assetId: 'g',
      assetName: 'g',
      targetNodeId: 'pump',
      targetNodeName: 'PUMP',
      providesResource: 'POWER' as const,
      addedBufferMinutes: 360,
      etaMinutes: 14,
      arrivalMarginMinutes: 16,
    }
    expect(forecastFailMinutes(instance, states, [placement])).toEqual({ gpz: 0, pump: null, hospital: null, dorm: 5 })
    // No buffer refill after the 14 min gap: 14 + 360 = 374 -> hospital runs dry at 374 + 30 - 14.
    expect(forecastFailMinutes(instance, states, [placement], 400)).toEqual({ gpz: 0, pump: 374, hospital: 390, dorm: 5 })
  })

  test('placements on unknown nodes or without a matching clause are ignored', () => {
    const base = forecastFailMinutes(W, ACT3_RESOLVED, [])
    const ignored = forecastFailMinutes(W, ACT3_RESOLVED, [
      { assetId: 'x', assetName: 'x', targetNodeId: 'ghost', targetNodeName: '', providesResource: 'POWER', addedBufferMinutes: 360, etaMinutes: 1, arrivalMarginMinutes: 0 },
      { assetId: 'y', assetName: 'y', targetNodeId: 'gpz-praga-polnoc', targetNodeName: '', providesResource: 'POWER', addedBufferMinutes: 360, etaMinutes: 1, arrivalMarginMinutes: 0 },
      { assetId: 'z', assetName: 'z', targetNodeId: 'lte-praga-centralna', targetNodeName: '', providesResource: 'WATER', addedBufferMinutes: 360, etaMinutes: 1, arrivalMarginMinutes: 0 },
    ])
    expect(ignored).toEqual(base)
  })

  test('invalid horizon is rejected', () => {
    for (const horizon of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      expect(() => forecastFailMinutes(W, PRE_CONFLICT, [], horizon)).toThrow(RangeError)
      expect(() => computeOptimalIntervention(W, PRE_CONFLICT, DEFAULT_EMERGENCY_ASSETS, horizon)).toThrow(RangeError)
      expect(() => cascadeDamage(W, {}, horizon)).toThrow(RangeError)
    }
  })
})

/* ============================================================================
 * AC-08 — the demo plan
 * ========================================================================== */

describe('computeOptimalIntervention — AC-08 BREAK CASCADE on the Warsaw demo', () => {
  test('Act III (Safety-First dispute): Agregat #1 -> Pompownia Praga, Agregat #2 -> LTE Praga', () => {
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS, 240)
    // Pump is already DOWN: #1 restores it at T+14 before the hospital tank runs dry at T+47 (+33).
    expect(placementSummary(plan)).toEqual([
      ['gen-mobilny-1', 'pompownia-praga', 33],
      ['gen-mobilny-2', 'lte-praga-centralna', 63],
    ])
    expect(plan.placements.map((p) => p.etaMinutes)).toEqual([14, 19])
    // The tanker adds nothing once the pump runs again, so it stays in reserve (2 x 28 B dispatch).
    expect(plan.placements.some((p) => p.assetId === TANKER.id)).toBe(false)
    expect(plan.savedNodeIds).toEqual([
      'pompownia-praga',
      'szpital-praski-dializy',
      'lte-praga-centralna',
      'szpital-kopernika',
    ])
    expect(plan.baselinePeopleAtRisk).toBe(154_450)
    expect(plan.postInterventionPeopleAtRisk).toBe(71_750)
    expect(plan.peopleSaved).toBe(82_700) // 38 400 water + 42 000 LTE + 1 450 + 850 patients
    expect(plan.criticalFacilitiesSaved).toBe(2) // Szpital Praski + Szpital Dziecięcy Kopernika
    expect(plan.baselineCommsBlackoutMinute).toBe(82)
    expect(plan.newCommsBlackoutMinute).toBeNull()
    // SPEC §1.2 preventable damage (GPZ at T=0 excluded): 89 618.8 -> 37 041.0.
    expect(plan.cascadeReductionPercent).toBe(58.7)
    // (8 + 1) * (8 + 1) * (5 + 1) assignments, minus 48 with both generators on one node, minus "send nothing".
    expect(plan.candidateCombinationsEvaluated).toBe(437)
    expectPlanInvariants(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS, plan)
  })

  test('resolved conflict (crew #102 confirmed) gives the same plan', () => {
    const disputed = computeOptimalIntervention(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS)
    const resolved = computeOptimalIntervention(W, ACT3_RESOLVED, DEFAULT_EMERGENCY_ASSETS)
    expect({ ...resolved, solverComputeTimeMs: 0 }).toEqual({ ...disputed, solverComputeTimeMs: 0 })
  })

  test('Act I (pump still on UPS): #1 reaches the pump on time (T+14 vs T+18)', () => {
    const plan = computeOptimalIntervention(W, PRE_CONFLICT, DEFAULT_EMERGENCY_ASSETS)
    expect(placementSummary(plan)).toEqual([
      ['gen-mobilny-1', 'pompownia-praga', 4],
      ['gen-mobilny-2', 'lte-praga-centralna', 63],
    ])
    expect(plan.savedNodeIds).toEqual([
      'pompownia-praga',
      'szpital-praski-dializy',
      'lte-praga-centralna',
      'szpital-kopernika',
    ])
    expectPlanInvariants(W, PRE_CONFLICT, DEFAULT_EMERGENCY_ASSETS, plan)
  })

  test('the faster generator goes to the tighter deadline regardless of fleet order', () => {
    const reversed = [TANKER, GEN_2, GEN_1]
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, reversed)
    expect(placementSummary(plan)).toEqual([
      ['gen-mobilny-1', 'pompownia-praga', 33],
      ['gen-mobilny-2', 'lte-praga-centralna', 63],
    ])
  })

  test('the plan forecast matches the cyan counterfactual: POZ / SP 50 still lose POWER later', () => {
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS)
    expect(forecastFailMinutes(W, ACT3_DISPUTED, plan.placements)).toMatchObject({
      'pompownia-praga': null,
      'szpital-praski-dializy': null,
      'lte-praga-centralna': null,
      'szpital-kopernika': null,
      'przychodnia-jagiellonska': 95,
      'schron-sp50-praga': 120,
      'schron-osir-targowek': 55,
    })
  })
})

/* ============================================================================
 * AC-07 — physical realism guard
 * ========================================================================== */

describe('AC-07 physical realism guard', () => {
  const byId = (id: string) => W.nodes.find((n) => n.id === id)!

  test('canAssetServeNode', () => {
    expect(canAssetServeNode(GEN_1, byId('gpz-praga-polnoc'))).toBe(false)
    expect(canAssetServeNode(GEN_1, byId('agregat-szpital-praski'))).toBe(false)
    expect(canAssetServeNode(GEN_1, byId('pompownia-praga'))).toBe(true)
    expect(canAssetServeNode(TANKER, byId('pompownia-praga'))).toBe(false)
    expect(canAssetServeNode(TANKER, byId('szpital-praski-dializy'))).toBe(true)
    const crew = generator('crew', 5, { kind: 'SWITCHING_CREW', providesResource: 'COMMS' })
    expect(canAssetServeNode(crew, byId('lte-praga-centralna'))).toBe(false)
    const mislabeled = { ...byId('gpz-praga-polnoc'), canReceiveMobileGenerator: true }
    expect(canAssetServeNode(GEN_1, mislabeled)).toBe(false)
  })

  test('no generator on any GPZ in the demo scenarios', () => {
    for (const states of [PRE_CONFLICT, ACT3_DISPUTED, ACT3_RESOLVED, NAIVE_LWW]) {
      const plan = computeOptimalIntervention(W, states, DEFAULT_EMERGENCY_ASSETS)
      for (const p of plan.placements) expect(byId(p.targetNodeId).type).not.toBe('SUBSTATION_GPZ')
      expectPlanInvariants(W, states, DEFAULT_EMERGENCY_ASSETS, plan)
    }
  })

  test('a mislabeled imported GPZ is still refused even when it would be the best target', () => {
    // GPZ Praga now fed from GPZ Żerań and flagged generator-capable: a generator there would
    // save the whole right bank — but a trailer cannot drive a 110 kV bus.
    const nodes = W.nodes.map((n) =>
      n.id === 'gpz-praga-polnoc'
        ? { ...n, canReceiveMobileGenerator: true, dependencies: [rule('POWER', 'OR', ['gpz-zeran'], 30)] }
        : n,
    )
    const instance = instanceOf(nodes)
    const states = statesFor(instance, { 'gpz-zeran': GPZ_DOWN })
    expect(forecastFailMinutes(instance, states, [])['gpz-praga-polnoc']).toBe(30)
    const plan = computeOptimalIntervention(instance, states, DEFAULT_EMERGENCY_ASSETS)
    expect(plan.placements.length).toBeGreaterThan(0)
    expect(plan.placements.map((p) => p.targetNodeId)).not.toContain('gpz-praga-polnoc')
    expect(plan.placements.map((p) => p.targetNodeId)).not.toContain('gpz-zeran')
    expectPlanInvariants(instance, states, DEFAULT_EMERGENCY_ASSETS, plan)
  })

  test('seeded fuzz: 200 random storms keep every invariant', () => {
    const random = mulberry32(2026)
    const statuses: OperationalStatus[] = ['DOWN', 'BACKUP', 'CRITICAL']
    for (let run = 0; run < 200; run++) {
      const overrides: Record<string, StateOverride> = {}
      const hits = 1 + Math.floor(random() * 4)
      for (let h = 0; h < hits; h++) {
        const target = W.nodes[Math.floor(random() * W.nodes.length)]!
        const status = statuses[Math.floor(random() * statuses.length)]!
        overrides[target.id] = {
          effectiveStatus: status,
          overriddenBufferMinutes: status === 'DOWN' ? 0 : random() < 0.2 ? null : Math.floor(random() * 150),
        }
      }
      const states = statesFor(W, overrides)
      const plan = computeOptimalIntervention(W, states, DEFAULT_EMERGENCY_ASSETS)
      expectPlanInvariants(W, states, DEFAULT_EMERGENCY_ASSETS, plan)
      expect(plan.solverComputeTimeMs).toBeLessThan(20)
    }
  })
})

/* ============================================================================
 * Pruning, optimality and the ETA guard
 * ========================================================================== */

/**
 * Independent oracle: unpruned search over EVERY guard-compatible node (threatened or not),
 * applying the SPEC §1.2 ETA rule directly, scored with forecastFailMinutes + cascadeDamage.
 */
function bruteForceBestDamage(instance: AdministrativeInstance, states: States, assets: readonly EmergencyAsset[]) {
  const baseline = forecastFailMinutes(instance, states, [])
  const failOf = (id: string) => baseline[id] ?? Number.POSITIVE_INFINITY
  const bufferOf = (n: InfrastructureNode, r: DependencyRule) => states[n.id]?.overriddenBufferMinutes ?? r.localBufferMinutes
  const options = assets.map((asset) =>
    instance.nodes.filter((n) => {
      if (!canAssetServeNode(asset, n) || !n.dependencies.some((d) => d.resource === asset.providesResource)) return false
      const fail = failOf(n.id)
      if (fail >= asset.etaMinutes) return true
      return instance.nodes.some(
        (d) =>
          baseline[d.id] !== null &&
          d.dependencies.some((r) => r.inputNodeIds.includes(n.id) && fail + bufferOf(d, r) >= asset.etaMinutes),
      )
    }),
  )
  let best = cascadeDamage(instance, baseline)
  let evaluated = 0
  const chosen: { asset: EmergencyAsset; target: InfrastructureNode }[] = []
  const walk = (k: number) => {
    if (k === assets.length) {
      evaluated++
      const placements = chosen.map(({ asset, target }) => ({
        assetId: asset.id,
        assetName: asset.name,
        targetNodeId: target.id,
        targetNodeName: target.name,
        providesResource: asset.providesResource,
        addedBufferMinutes: asset.addedBufferMinutes,
        etaMinutes: asset.etaMinutes,
        arrivalMarginMinutes: 0,
      }))
      best = Math.min(best, cascadeDamage(instance, forecastFailMinutes(instance, states, placements)))
      return
    }
    walk(k + 1)
    const asset = assets[k]!
    for (const target of options[k]!) {
      if (chosen.some((c) => c.target.id === target.id && c.asset.providesResource === asset.providesResource)) continue
      chosen.push({ asset, target })
      walk(k + 1)
      chosen.pop()
    }
  }
  walk(0)
  return { best, evaluated }
}

describe('pruned search is lossless and ETA-guarded', () => {
  const ZERAN_TOO = statesFor(W, { 'gpz-praga-polnoc': GPZ_DOWN, 'gpz-zeran': GPZ_DOWN })

  for (const [label, states] of [
    ['Act III', ACT3_DISPUTED],
    ['Act I', PRE_CONFLICT],
    ['Q&A: Żerań fails too', ZERAN_TOO],
  ] as const) {
    test(`${label}: matches an unpruned brute force over all compatible nodes`, () => {
      const plan = computeOptimalIntervention(W, states, DEFAULT_EMERGENCY_ASSETS)
      const oracle = bruteForceBestDamage(W, states, DEFAULT_EMERGENCY_ASSETS)
      const planDamage = cascadeDamage(W, forecastFailMinutes(W, states, plan.placements))
      expect(planDamage).toBeCloseTo(oracle.best, 6)
      expect(plan.candidateCombinationsEvaluated).toBeLessThan(oracle.evaluated)
      expectPlanInvariants(W, states, DEFAULT_EMERGENCY_ASSETS, plan)
    })
  }

  test('an asset that cannot reach a dependent-less node in time is never placed', () => {
    const build = (buffer: number) =>
      instanceOf([gpz(), node('shelter', [rule('POWER', 'OR', ['gpz'], buffer)], { canReceiveMobileGenerator: true })])
    const late = build(10)
    const latePlan = computeOptimalIntervention(late, statesFor(late, { gpz: GPZ_DOWN }), [generator('g', 14)])
    expect(latePlan.placements).toEqual([])
    expect(latePlan.candidateCombinationsEvaluated).toBe(0)
    expect(latePlan.savedNodeIds).toEqual([])

    const onTime = build(20)
    const onTimePlan = computeOptimalIntervention(onTime, statesFor(onTime, { gpz: GPZ_DOWN }), [generator('g', 14)])
    expect(placementSummary(onTimePlan)).toEqual([['g', 'shelter', 6]])
    expect(onTimePlan.savedNodeIds).toEqual(['shelter'])
    expect(onTimePlan.cascadeReductionPercent).toBe(100)
  })

  test('restoring a dead pump is allowed only while a dependent is still on its buffer', () => {
    const build = (hospitalBuffer: number) =>
      instanceOf([
        gpz(),
        node('pump', [rule('POWER', 'OR', ['gpz'], 0)], { type: 'WATER_PUMP', canReceiveMobileGenerator: true }),
        node('hospital', [rule('WATER', 'AND', ['pump'], hospitalBuffer)], { type: 'MEDICAL' }),
      ])
    const tooSlow = build(10)
    expect(
      computeOptimalIntervention(tooSlow, statesFor(tooSlow, { gpz: GPZ_DOWN, pump: GPZ_DOWN }), [generator('g', 14)])
        .placements,
    ).toEqual([])

    const bridged = build(30)
    const plan = computeOptimalIntervention(bridged, statesFor(bridged, { gpz: GPZ_DOWN, pump: GPZ_DOWN }), [
      generator('g', 14),
    ])
    expect(placementSummary(plan)).toEqual([['g', 'pump', 16]]) // hospital runs dry at T+30
    expect(plan.savedNodeIds).toEqual(['pump', 'hospital'])
    expect(plan.criticalFacilitiesSaved).toBe(1)
  })

  test('a generator and a tanker can share a node that needs both resources', () => {
    const instance = instanceOf([
      gpz(),
      node('pump', [rule('POWER', 'OR', ['gpz'], 0)], { type: 'WATER_PUMP' }),
      node('shelter', [rule('POWER', 'OR', ['gpz'], 50), rule('WATER', 'AND', ['pump'], 60)], {
        canReceiveMobileGenerator: true,
        canReceiveWaterTanker: true,
      }),
    ])
    const states = statesFor(instance, { gpz: GPZ_DOWN })
    const plan = computeOptimalIntervention(instance, states, [generator('g', 10), TANKER])
    // Neither alone saves the shelter (power dies at T+50, water at T+60); together they do.
    // Same deadline (T+50), so placements fall back to asset-id order.
    expect(placementSummary(plan)).toEqual([
      [TANKER.id, 'shelter', 28],
      ['g', 'shelter', 40],
    ])
    expect(plan.savedNodeIds).toEqual(['shelter'])
    expectPlanInvariants(instance, states, [generator('g', 10), TANKER], plan)
  })
})

/* ============================================================================
 * Fleet edge cases
 * ========================================================================== */

describe('fleet and state edge cases', () => {
  test('nominal city: empty plan, nothing evaluated', () => {
    for (const states of [statesFor(W), {}]) {
      const plan = computeOptimalIntervention(W, states, DEFAULT_EMERGENCY_ASSETS)
      expect({ ...plan, solverComputeTimeMs: 0 }).toEqual({
        placements: [],
        baselinePeopleAtRisk: 0,
        postInterventionPeopleAtRisk: 0,
        peopleSaved: 0,
        criticalFacilitiesSaved: 0,
        cascadeReductionPercent: 0,
        savedNodeIds: [],
        baselineCommsBlackoutMinute: null,
        newCommsBlackoutMinute: null,
        candidateCombinationsEvaluated: 0,
        solverComputeTimeMs: 0,
      })
    }
  })

  test('no assets: the plan is the baseline', () => {
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, [])
    expect(plan.placements).toEqual([])
    expect(plan.baselinePeopleAtRisk).toBe(154_450)
    expect(plan.postInterventionPeopleAtRisk).toBe(154_450)
    expect(plan.peopleSaved).toBe(0)
    expect(plan.cascadeReductionPercent).toBe(0)
    expect([plan.baselineCommsBlackoutMinute, plan.newCommsBlackoutMinute]).toEqual([82, 82])
  })

  test('invalid and duplicate assets are ignored', () => {
    const fleet = [
      GEN_1,
      { ...GEN_1, etaMinutes: 0 }, // duplicate id: first one wins
      generator('nan-eta', Number.NaN),
      generator('negative-eta', -5),
      generator('no-fuel', 1, { addedBufferMinutes: 0 }),
      generator('inf-fuel', 1, { addedBufferMinutes: Number.POSITIVE_INFINITY }),
    ]
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, fleet)
    expect(placementSummary(plan)).toEqual([['gen-mobilny-1', 'pompownia-praga', 33]])
  })

  test('a committed generator counts in the baseline and is never re-planned', () => {
    const fleet = [{ ...GEN_1, assignedToNodeId: 'pompownia-praga' }, GEN_2, TANKER]
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, fleet)
    expect(placementSummary(plan)).toEqual([['gen-mobilny-2', 'lte-praga-centralna', 63]])
    expect(plan.baselinePeopleAtRisk).toBe(113_750) // pump, Szpital Praski and Kopernika already covered
    expect(plan.savedNodeIds).toEqual(['lte-praga-centralna'])
    expectPlanInvariants(W, ACT3_DISPUTED, fleet, plan)
  })

  test('a commitment to an impossible target is ignored and that asset stays committed', () => {
    const fleet = [{ ...GEN_1, assignedToNodeId: 'gpz-praga-polnoc' }, GEN_2, TANKER]
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, fleet)
    expect(placementSummary(plan)).toEqual([['gen-mobilny-2', 'pompownia-praga', 28]])
    expect(plan.baselinePeopleAtRisk).toBe(154_450)
  })

  test('horizon 0 produces finite numbers and no impossible rescues', () => {
    const plan = computeOptimalIntervention(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS, 0)
    expect(plan.placements).toEqual([])
    expect(plan.baselinePeopleAtRisk).toBe(48_000 + 38_400)
    expect(plan.cascadeReductionPercent).toBe(0)
    expectPlanInvariants(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS, plan, 0)
  })

  test('cyclic dependencies: two generators break a mutual water loop', () => {
    const instance = instanceOf([
      gpz(),
      node('a', [rule('POWER', 'OR', ['gpz'], 10), rule('WATER', 'AND', ['b'], 20)], { canReceiveMobileGenerator: true }),
      node('b', [rule('POWER', 'OR', ['gpz'], 30), rule('WATER', 'AND', ['a'], 20)], { canReceiveMobileGenerator: true }),
    ])
    const states = statesFor(instance, { gpz: GPZ_DOWN })
    const fleet = [generator('g1', 5), generator('g2', 5)]
    const plan = computeOptimalIntervention(instance, states, fleet)
    expect(plan.placements.map((p) => p.targetNodeId).sort()).toEqual(['a', 'b'])
    expect(plan.savedNodeIds).toEqual(['a', 'b'])
    expectPlanInvariants(instance, states, fleet, plan)
  })
})

/* ============================================================================
 * Performance budget (AC-08: < 20 ms; T03: < 5 ms on Warsaw)
 * ========================================================================== */

describe('performance', () => {
  test('Warsaw Act III solves in < 5 ms', () => {
    for (let i = 0; i < 20; i++) computeOptimalIntervention(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS)
    const wall: number[] = []
    const reported: number[] = []
    for (let i = 0; i < 50; i++) {
      const t0 = performance.now()
      const plan = computeOptimalIntervention(W, ACT3_DISPUTED, DEFAULT_EMERGENCY_ASSETS)
      wall.push(performance.now() - t0)
      reported.push(plan.solverComputeTimeMs)
    }
    expect(median(wall)).toBeLessThan(5)
    expect(median(reported)).toBeLessThan(5)
  })

  test('132-node metro graph (6 linked districts, spike scale) solves in < 20 ms', () => {
    const nodes: InfrastructureNode[] = []
    for (let copy = 0; copy < 6; copy++) {
      for (const n of W.nodes) {
        nodes.push({
          ...n,
          id: `${n.id}-c${copy}`,
          numericId: copy * 100 + n.numericId,
          dependencies: n.dependencies.map((d) => ({ ...d, inputNodeIds: d.inputNodeIds.map((id) => `${id}-c${copy}`) })),
        })
      }
    }
    const metro = instanceOf(nodes)
    const overrides: Record<string, StateOverride> = {}
    for (const copy of [0, 1]) {
      overrides[`gpz-praga-polnoc-c${copy}`] = GPZ_DOWN
      overrides[`pompownia-praga-c${copy}`] = { effectiveStatus: 'DOWN', overriddenBufferMinutes: 0 }
    }
    const states = statesFor(metro, overrides)
    for (let i = 0; i < 3; i++) computeOptimalIntervention(metro, states, DEFAULT_EMERGENCY_ASSETS)
    const wall: number[] = []
    let plan: InterventionPlan | null = null
    for (let i = 0; i < 9; i++) {
      const t0 = performance.now()
      plan = computeOptimalIntervention(metro, states, DEFAULT_EMERGENCY_ASSETS)
      wall.push(performance.now() - t0)
    }
    expect(median(wall)).toBeLessThan(20)
    expect(plan!.placements.map((p) => p.targetNodeId)).toEqual(['pompownia-praga-c0', 'pompownia-praga-c1'])
    expectPlanInvariants(metro, states, DEFAULT_EMERGENCY_ASSETS, plan!)
  })

  test('oversized search space falls back to greedy and stays fast', () => {
    const shelters = Array.from({ length: 60 }, (_, k) =>
      node(`s${k}`, [rule('POWER', 'OR', ['gpz'], 30 + k)], {
        canReceiveMobileGenerator: true,
        criticalityWeight: 10 + k,
        peopleAffected: 100,
      }),
    )
    const instance = instanceOf([gpz(), ...shelters])
    const states = statesFor(instance, { gpz: GPZ_DOWN })
    const fleet = [generator('g1', 10), generator('g2', 10), generator('g3', 10)]
    expect(61 ** 3).toBeGreaterThan(MAX_EXHAUSTIVE_COMBINATIONS)
    const t0 = performance.now()
    const plan = computeOptimalIntervention(instance, states, fleet)
    expect(performance.now() - t0).toBeLessThan(100)
    expect(placementSummary(plan)).toEqual([
      ['g3', 's57', 77],
      ['g2', 's58', 78],
      ['g1', 's59', 79],
    ])
    expect(plan.candidateCombinationsEvaluated).toBe(3 * 60 + 2 * 59 + 58)
    expectPlanInvariants(instance, states, fleet, plan)
  })
})
