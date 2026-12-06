/**
 * BREAKER — Pruned `BREAK CASCADE` Optimal Cut-Set Solver (T03)
 *
 * Pure and synchronous: given the Safety-First reconciled node states and the emergency
 * fleet, decide which asset goes to which node so that the criticality-weighted cascade
 * damage inside the horizon is as small as possible.
 *
 * The fail-time and placement model lives in `failModel.ts`, shared with the cascade engine, so the
 * plan and the map always forecast the same minutes.
 *
 * Placements only ever delay failures, so each candidate combination re-evaluates just the
 * baseline-threatened subgraph (lossless; acyclic graphs only).
 */

import type {
  AdministrativeInstance,
  EmergencyAsset,
  InfrastructureNode,
  InterventionPlacement,
  InterventionPlan,
  ResourceKind,
} from '../../contracts/index.ts'
import {
  INF,
  compileModel,
  copyProfiles,
  createProfiles,
  evaluateModel,
  finalFail,
  isUsableTiming,
  resetProfiles,
  runPasses,
  type CompiledNode,
  type Placement,
  type StateMap,
} from './failModel.ts'

const DAMAGE_EPSILON = 1e-6

/** Above this many assignments the exhaustive search falls back to greedy so the UI never janks. */
export const MAX_EXHAUSTIVE_COMBINATIONS = 50_000

/* ============================================================================
 * Physical realism guard (AC-07)
 * ========================================================================== */

/**
 * Whether an asset can physically be hooked up to a node. POWER needs
 * `canReceiveMobileGenerator`, WATER needs `canReceiveWaterTanker`, anything else is refused.
 * A `MOBILE_GENERATOR` is never placed on a 110 kV `SUBSTATION_GPZ`, even when an imported
 * topology sets the flag by mistake.
 */
export function canAssetServeNode(
  asset: Pick<EmergencyAsset, 'kind' | 'providesResource'>,
  node: InfrastructureNode,
): boolean {
  if (asset.kind === 'MOBILE_GENERATOR' && node.type === 'SUBSTATION_GPZ') return false
  switch (asset.providesResource) {
    case 'POWER':
      return node.canReceiveMobileGenerator === true
    case 'WATER':
      return node.canReceiveWaterTanker === true
    default:
      return false
  }
}

/* ============================================================================
 * Objective
 * ========================================================================== */

function nodeDamage(cn: CompiledNode, minute: number, horizon: number): number {
  const urgency = horizon > 0 ? 1 + (horizon - minute) / horizon : 2
  return cn.weight + cn.people * 0.1 * urgency
}

function assertHorizon(horizonMinutes: number): void {
  if (!Number.isFinite(horizonMinutes) || horizonMinutes < 0) {
    throw new RangeError(`horizonMinutes must be a finite number >= 0, got ${horizonMinutes}`)
  }
}

/**
 * Final failure minute of every node under the given placements (`null` = survives the
 * horizon). A node restored by a placement reports its failure after restoration.
 * Placements on unknown nodes, or on nodes without a clause for the provided resource, are ignored.
 */
export function forecastFailMinutes(
  instance: AdministrativeInstance,
  reconciledStates: StateMap,
  placements: readonly InterventionPlacement[],
  horizonMinutes = 240,
): Record<string, number | null> {
  assertHorizon(horizonMinutes)
  const { model, profiles } = evaluateModel(instance, reconciledStates, placements)
  const out: Record<string, number | null> = {}
  model.nodes.forEach((cn, index) => {
    const minute = finalFail(profiles, index, horizonMinutes)
    out[cn.node.id] = minute <= horizonMinutes ? minute : null
  })
  return out
}

/**
 * Criticality-weighted cascade damage of a forecast (the solver's objective):
 * `Σ_lost criticalityWeight·100 + peopleAffected·0.1·(1 + (H − t)/H)`.
 */
export function cascadeDamage(
  instance: AdministrativeInstance,
  failMinutes: Readonly<Record<string, number | null>>,
  horizonMinutes = 240,
): number {
  assertHorizon(horizonMinutes)
  const model = compileModel(instance, {})
  let damage = 0
  for (const cn of model.nodes) {
    const minute = failMinutes[cn.node.id]
    if (minute !== null && minute !== undefined && minute <= horizonMinutes) {
      damage += nodeDamage(cn, minute, horizonMinutes)
    }
  }
  return damage
}

/* ============================================================================
 * BREAK CASCADE search
 * ========================================================================== */

interface Candidate {
  readonly target: number
  readonly placement: Placement
  readonly margin: number
  /** Minutes the target is out before the asset restores it (0 when on time). */
  readonly interruption: number
  /** Minute by which the asset must arrive (margin + eta). */
  readonly deadline: number
}

interface Score {
  readonly damage: number
  readonly count: number
  readonly interruption: number
  readonly minMargin: number
}

/** Lower damage, then fewer placements, then less interruption, then the widest arrival margin. */
function isBetter(a: Score, b: Score): boolean {
  if (a.damage < b.damage - DAMAGE_EPSILON) return true
  if (a.damage > b.damage + DAMAGE_EPSILON) return false
  if (a.count !== b.count) return a.count < b.count
  if (a.interruption !== b.interruption) return a.interruption < b.interruption
  return a.minMargin > b.minMargin
}

function slotKey(target: number, resource: ResourceKind): string {
  return `${target}:${resource}`
}

/**
 * Computes the `BREAK CASCADE` plan: the assignment of available assets that minimizes
 * cascade damage within `horizonMinutes`.
 *
 * - Assets with `assignedToNodeId` set are already committed: they count in the baseline and
 *   are never re-planned.
 * - Candidates are pruned to physically compatible (AC-07), threatened
 *   (`failsAtMinute <= horizon`) nodes the asset can reach in time: before the node fails, or
 *   before a threatened direct dependent's buffer runs dry (restoring a pump or tower).
 * - The search is exhaustive (optimal) up to `MAX_EXHAUSTIVE_COMBINATIONS`, greedy beyond.
 */
export function computeOptimalIntervention(
  instance: AdministrativeInstance,
  reconciledStates: StateMap,
  assets: readonly EmergencyAsset[],
  horizonMinutes = 240,
): InterventionPlan {
  const startedAt = performance.now()
  assertHorizon(horizonMinutes)
  const horizon = horizonMinutes
  const model = compileModel(instance, reconciledStates)
  const size = model.nodes.length

  // 1. Split the fleet into committed placements and available assets.
  const byNode: Placement[][] = model.nodes.map(() => [])
  const usedSlots = new Set<string>()
  const available: EmergencyAsset[] = []
  const seenAssetIds = new Set<string>()
  for (const asset of assets) {
    if (seenAssetIds.has(asset.id)) continue
    seenAssetIds.add(asset.id)
    if (!isUsableTiming(asset.etaMinutes, asset.addedBufferMinutes)) continue
    if (typeof asset.assignedToNodeId !== 'string') {
      available.push(asset)
      continue
    }
    const target = model.indexById.get(asset.assignedToNodeId)
    if (target === undefined) continue
    const cn = model.nodes[target]!
    if (!canAssetServeNode(asset, cn.node) || !cn.resources.has(asset.providesResource)) continue
    byNode[target]!.push({
      resource: asset.providesResource,
      eta: asset.etaMinutes,
      added: asset.addedBufferMinutes,
    })
    usedSlots.add(slotKey(target, asset.providesResource))
  }

  // 2. Baseline forecast (committed placements only).
  const base = createProfiles(size)
  runPasses(model, model.order, byNode, base)
  const baseFinal = new Float64Array(size)
  for (let index = 0; index < size; index++) baseFinal[index] = finalFail(base, index, horizon)

  // 3. Pruned candidates per available asset.
  const candidates: Candidate[][] = available.map((asset) => {
    const list: Candidate[] = []
    const eta = asset.etaMinutes
    const placement: Placement = { resource: asset.providesResource, eta, added: asset.addedBufferMinutes }
    for (let index = 0; index < size; index++) {
      const fail = baseFinal[index]!
      if (fail > horizon) continue
      const cn = model.nodes[index]!
      if (!canAssetServeNode(asset, cn.node) || !cn.resources.has(asset.providesResource)) continue
      if (fail >= eta) {
        list.push({ target: index, placement, margin: fail - eta, interruption: 0, deadline: fail })
        continue
      }
      // Too late for the node itself: worth it only if a threatened dependent is still on buffer.
      let deadline = INF
      for (const dependent of cn.dependents) {
        if (baseFinal[dependent.index]! > horizon) continue
        const runsDry = fail + dependent.buffer
        if (runsDry >= eta && runsDry < deadline) deadline = runsDry
      }
      if (deadline === INF) continue
      list.push({ target: index, placement, margin: deadline - eta, interruption: eta - fail, deadline })
    }
    return list
  })

  // 4. Search.
  const searchOrder = model.cyclic ? model.order : model.order.filter((index) => baseFinal[index]! <= horizon)
  const scratch = createProfiles(size)
  const picks: (Candidate | null)[] = available.map(() => null)

  const scorePicks = (damage: number): Score => {
    let count = 0
    let interruption = 0
    let minMargin = INF
    for (const pick of picks) {
      if (pick === null) continue
      count++
      interruption += pick.interruption
      if (pick.margin < minMargin) minMargin = pick.margin
    }
    return { damage, count, interruption, minMargin }
  }

  const evaluateDamage = (): number => {
    copyProfiles(base, scratch)
    if (model.cyclic) resetProfiles(scratch)
    runPasses(model, searchOrder, byNode, scratch)
    let damage = 0
    for (const index of searchOrder) {
      const minute = finalFail(scratch, index, horizon)
      if (minute <= horizon) damage += nodeDamage(model.nodes[index]!, minute, horizon)
    }
    return damage
  }

  const baselineScore = scorePicks(evaluateDamage())
  let best = baselineScore
  let bestPicks: (Candidate | null)[] = picks.slice()
  let evaluated = 0

  const place = (k: number, candidate: Candidate): void => {
    byNode[candidate.target]!.push(candidate.placement)
    usedSlots.add(slotKey(candidate.target, candidate.placement.resource))
    picks[k] = candidate
  }
  const unplace = (k: number, candidate: Candidate): void => {
    byNode[candidate.target]!.pop()
    usedSlots.delete(slotKey(candidate.target, candidate.placement.resource))
    picks[k] = null
  }

  let combinations = 1
  for (const list of candidates) combinations = Math.min(combinations * (list.length + 1), Number.MAX_SAFE_INTEGER)

  if (combinations <= MAX_EXHAUSTIVE_COMBINATIONS) {
    const search = (k: number): void => {
      if (k === available.length) {
        const score = scorePicks(INF)
        if (score.count === 0) return
        evaluated++
        const scored = { ...score, damage: evaluateDamage() }
        if (isBetter(scored, best)) {
          best = scored
          bestPicks = picks.slice()
        }
        return
      }
      search(k + 1) // asset k stays in reserve
      for (const candidate of candidates[k]!) {
        if (usedSlots.has(slotKey(candidate.target, candidate.placement.resource))) continue
        place(k, candidate)
        search(k + 1)
        unplace(k, candidate)
      }
    }
    search(0)
  } else {
    // Greedy fallback: keep adding the single placement that lowers damage the most.
    for (;;) {
      let step: { k: number; candidate: Candidate; score: Score } | null = null
      for (let k = 0; k < available.length; k++) {
        if (picks[k] !== null) continue
        for (const candidate of candidates[k]!) {
          if (usedSlots.has(slotKey(candidate.target, candidate.placement.resource))) continue
          place(k, candidate)
          evaluated++
          const score = scorePicks(evaluateDamage())
          unplace(k, candidate)
          if (score.damage < best.damage - DAMAGE_EPSILON && (step === null || isBetter(score, step.score))) {
            step = { k, candidate, score }
          }
        }
      }
      if (step === null) break
      place(step.k, step.candidate)
      best = step.score
      bestPicks = picks.slice()
    }
    picks.forEach((pick, k) => {
      if (pick !== null) unplace(k, pick)
    })
  }

  // 5. Full forecast of the chosen plan and the reported numbers.
  const chosen: { asset: EmergencyAsset; candidate: Candidate }[] = []
  bestPicks.forEach((candidate, k) => {
    if (candidate === null) return
    chosen.push({ asset: available[k]!, candidate })
    byNode[candidate.target]!.push(candidate.placement)
  })
  const plan = createProfiles(size)
  runPasses(model, model.order, byNode, plan)

  let baselinePeopleAtRisk = 0
  let postInterventionPeopleAtRisk = 0
  let peopleSaved = 0
  let criticalFacilitiesSaved = 0
  let preventableBefore = 0
  let preventableAfter = 0
  let baselineComms = INF
  let newComms = INF
  const saved: number[] = []

  model.nodes.forEach((cn, index) => {
    const before = baseFinal[index]!
    const afterPlan = finalFail(plan, index, horizon)
    const lostBefore = before <= horizon
    const lostAfter = afterPlan <= horizon
    if (lostBefore) baselinePeopleAtRisk += cn.people
    if (lostAfter) postInterventionPeopleAtRisk += cn.people
    if (cn.node.type === 'TELECOM_LTE') {
      if (lostBefore) baselineComms = Math.min(baselineComms, before)
      if (lostAfter) newComms = Math.min(newComms, afterPlan)
    }
    if (!lostBefore) return
    if (!lostAfter) {
      saved.push(index)
      peopleSaved += cn.people
      if (cn.node.type === 'MEDICAL' || cn.node.type === 'SHELTER') criticalFacilitiesSaved++
    }
    // SPEC §1.2: an unrestorable root that is already down (110 kV GPZ at T=0) is not preventable.
    const restorable =
      cn.node.type !== 'SUBSTATION_GPZ' && (cn.node.canReceiveMobileGenerator || cn.node.canReceiveWaterTanker)
    if (before > 0 || restorable) {
      preventableBefore += nodeDamage(cn, before, horizon)
      if (lostAfter) preventableAfter += nodeDamage(cn, afterPlan, horizon)
    }
  })

  saved.sort((a, b) => baseFinal[a]! - baseFinal[b]! || a - b)
  const reduction =
    preventableBefore > 0 ? ((preventableBefore - preventableAfter) / preventableBefore) * 100 : 0

  const placements: InterventionPlacement[] = chosen
    .sort(
      (a, b) =>
        a.candidate.deadline - b.candidate.deadline || (a.asset.id < b.asset.id ? -1 : a.asset.id > b.asset.id ? 1 : 0),
    )
    .map(({ asset, candidate }) => ({
      assetId: asset.id,
      assetName: asset.name,
      targetNodeId: model.nodes[candidate.target]!.node.id,
      targetNodeName: model.nodes[candidate.target]!.node.name,
      providesResource: asset.providesResource,
      addedBufferMinutes: asset.addedBufferMinutes,
      etaMinutes: asset.etaMinutes,
      arrivalMarginMinutes: candidate.margin,
    }))

  return {
    placements,
    baselinePeopleAtRisk,
    postInterventionPeopleAtRisk,
    peopleSaved,
    criticalFacilitiesSaved,
    cascadeReductionPercent: Math.round(Math.min(100, Math.max(0, reduction)) * 10) / 10,
    savedNodeIds: saved.map((index) => model.nodes[index]!.node.id),
    baselineCommsBlackoutMinute: baselineComms === INF ? null : baselineComms,
    newCommsBlackoutMinute: newComms === INF ? null : newComms,
    candidateCombinationsEvaluated: evaluated,
    solverComputeTimeMs: performance.now() - startedAt,
  }
}
