/**
 * BREAKER — The single fail-time model shared by the cascade engine (`cascade.ts`, the map, queue
 * and scrubber) and the BREAK CASCADE solver (`solver.ts`, the plan). Both consumers compile the
 * topology once and evaluate it here, so the plan's "saved" list and the map can never disagree.
 *
 * Fail-time model (docs/SPEC.md §1.1):
 *  - OR clause: supply is lost when the LAST input fails; AND clause: when the FIRST fails.
 *    The clause fails at that minute + its buffer. A node fails at its earliest clause.
 *  - Buffer: a field-reported buffer (`overriddenBufferMinutes`) replaces the catalog buffer of every
 *    clause, but only while the node is reported non-`UP`. An `UP` report carries no buffer (the
 *    field UI sends `UP / 0m` for "Sprawny"), so it must never zero the catalog buffers.
 *  - `DOWN` fails at 0. `BACKUP` / `CRITICAL` with a reported buffer b fails by b at the latest.
 *  - Unknown input ids never fail. A clause without known inputs never fails, and neither does an
 *    OR clause fed by a node we cannot see.
 *
 * Placement model (asset providing resource R, ETA e, +a minutes) on node N:
 *  - Acts only if N has a clause for R. N's status cap (DOWN / reported buffer) is attributed
 *    to the earliest asset placed on N.
 *  - On time (the item would fail at t >= e): it now fails at t + a.
 *  - Late (t < e, e.g. N is already DOWN): N is out during [t, e), then restored until
 *    min(e + a, its other clauses). If another clause kills N before e, N stays down.
 *  - A dependent with buffer b bridges that outage gap g = e − t iff g <= b. Its buffer is not
 *    refilled (pessimistic), so the input then counts as failing at (after − g). An unbridged
 *    gap counts as a permanent failure at t.
 *  - A node is lost iff its final failure minute <= horizon, so a restored target is saved.
 *
 * Dependency cycles are rejected by the topology import (`validateAdministrativeInstance`); on a
 * cyclic graph the evaluator still terminates (bounded fixed-point passes from "never fails").
 */

import type {
  AdministrativeInstance,
  InfrastructureNode,
  InterventionPlacement,
  ReconciledNodeState,
  ResourceKind,
} from '../../contracts/index.ts'

export type StateMap = Readonly<Record<string, ReconciledNodeState>>

export const INF = Number.POSITIVE_INFINITY

/* ============================================================================
 * Compiled topology
 * ========================================================================== */

export interface Clause {
  readonly resource: ResourceKind
  readonly isOr: boolean
  /** Model indexes of the known inputs, in topology order. */
  readonly inputs: readonly number[]
  readonly buffer: number
}

export interface Dependent {
  readonly index: number
  readonly buffer: number
}

export interface CompiledNode {
  readonly node: InfrastructureNode
  /** Clauses that can fail (inert ones dropped). */
  readonly clauses: readonly Clause[]
  /** Every resource the node declares a dependency on (decides whether a placement acts). */
  readonly resources: ReadonlySet<ResourceKind>
  /** 0 when DOWN, the reported buffer when BACKUP/CRITICAL, otherwise Infinity. */
  readonly statusCap: number
  readonly dependents: readonly Dependent[]
  /** Solver objective inputs (`criticalityWeight · 100`, `peopleAffected`), sanitized. */
  readonly weight: number
  readonly people: number
}

export interface FailModel {
  readonly nodes: readonly CompiledNode[]
  readonly indexById: ReadonlyMap<string, number>
  /** Topological order (inputs first); cycle members appended in node order. */
  readonly order: readonly number[]
  readonly cyclic: boolean
}

export interface Placement {
  readonly resource: ResourceKind
  readonly eta: number
  readonly added: number
}

/** Per node: first outage minute, restoration minute (Infinity = permanent), failure after restoration. */
export interface Profiles {
  readonly outStart: Float64Array
  readonly restoreAt: Float64Array
  readonly after: Float64Array
}

export function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function optionalMinutes(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function compileModel(instance: AdministrativeInstance, states: StateMap): FailModel {
  const indexById = new Map<string, number>()
  const nodes: InfrastructureNode[] = []
  for (const node of instance.nodes) {
    if (indexById.has(node.id)) continue // malformed duplicate id: first one wins
    indexById.set(node.id, nodes.length)
    nodes.push(node)
  }

  const dependents: Dependent[][] = nodes.map(() => [])
  const successors: number[][] = nodes.map(() => [])
  const indegree = new Array<number>(nodes.length).fill(0)

  const compiled = nodes.map((node, index): CompiledNode => {
    const state = states[node.id]
    const status = state?.effectiveStatus ?? node.defaultStatus
    // An UP report carries no buffer: it must not zero the catalog buffers (UP / 0m = "Sprawny").
    const reported = status === 'UP' ? null : optionalMinutes(state?.overriddenBufferMinutes)
    const statusCap =
      status === 'DOWN' ? 0 : (status === 'BACKUP' || status === 'CRITICAL') && reported !== null ? reported : INF

    const clauses: Clause[] = []
    const resources = new Set<ResourceKind>()
    for (const dep of node.dependencies) {
      resources.add(dep.resource)
      const isOr = dep.gate === 'OR'
      const buffer = reported ?? nonNegative(dep.localBufferMinutes)
      const inputs: number[] = []
      let hasUnknownInput = false
      for (const id of dep.inputNodeIds) {
        const input = indexById.get(id)
        if (input === undefined) hasUnknownInput = true
        else inputs.push(input)
      }
      // An OR fed by a node we cannot see, or a clause with no known inputs, never fails.
      if (inputs.length === 0 || (isOr && hasUnknownInput)) continue
      clauses.push({ resource: dep.resource, isOr, inputs, buffer })
      for (const input of inputs) {
        dependents[input]!.push({ index, buffer })
        successors[input]!.push(index)
        indegree[index] = indegree[index]! + 1
      }
    }

    return {
      node,
      clauses,
      resources,
      statusCap,
      dependents: dependents[index]!,
      weight: nonNegative(node.criticalityWeight) * 100,
      people: nonNegative(node.peopleAffected),
    }
  })

  const order: number[] = []
  const queue: number[] = []
  indegree.forEach((degree, index) => {
    if (degree === 0) queue.push(index)
  })
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]!
    order.push(index)
    for (const next of successors[index]!) {
      const remaining = indegree[next]! - 1
      indegree[next] = remaining
      if (remaining === 0) queue.push(next)
    }
  }
  const cyclic = order.length < nodes.length
  if (cyclic) {
    const placed = new Set(order)
    for (let index = 0; index < nodes.length; index++) if (!placed.has(index)) order.push(index)
  }

  return { nodes: compiled, indexById, order, cyclic }
}

/* ============================================================================
 * Placements
 * ========================================================================== */

export function isUsableTiming(eta: number, added: number): boolean {
  return Number.isFinite(eta) && eta >= 0 && Number.isFinite(added) && added > 0
}

/**
 * Per-node placement lists (earliest ETA first). Placements on unknown nodes, on nodes without a
 * clause for the provided resource, or with unusable timing are ignored.
 */
export function placementsByNode(
  model: FailModel,
  placements: readonly InterventionPlacement[] | undefined,
): Placement[][] {
  const byNode: Placement[][] = model.nodes.map(() => [])
  for (const placement of placements ?? []) {
    const index = model.indexById.get(placement.targetNodeId)
    if (index === undefined) continue
    if (!model.nodes[index]!.resources.has(placement.providesResource)) continue
    if (!isUsableTiming(placement.etaMinutes, placement.addedBufferMinutes)) continue
    byNode[index]!.push({
      resource: placement.providesResource,
      eta: placement.etaMinutes,
      added: placement.addedBufferMinutes,
    })
  }
  for (const list of byNode) list.sort((a, b) => a.eta - b.eta)
  return byNode
}

function placementFor(placed: readonly Placement[], resource: ResourceKind): Placement | undefined {
  for (const placement of placed) if (placement.resource === resource) return placement
  return undefined
}

function earliestPlacement(placed: readonly Placement[]): Placement | undefined {
  let earliest: Placement | undefined
  for (const placement of placed) if (earliest === undefined || placement.eta < earliest.eta) earliest = placement
  return earliest
}

/* ============================================================================
 * Evaluation
 * ========================================================================== */

export function createProfiles(size: number): Profiles {
  return {
    outStart: new Float64Array(size).fill(INF),
    restoreAt: new Float64Array(size).fill(INF),
    after: new Float64Array(size).fill(INF),
  }
}

export function copyProfiles(from: Profiles, to: Profiles): void {
  to.outStart.set(from.outStart)
  to.restoreAt.set(from.restoreAt)
  to.after.set(from.after)
}

export function resetProfiles(profiles: Profiles): void {
  profiles.outStart.fill(INF)
  profiles.restoreAt.fill(INF)
  profiles.after.fill(INF)
}

/** Accumulator for one node's failure items (reused to keep the solver's search loop allocation-free). */
const acc = { permanent: INF, gapStart: INF, gapEnd: -INF, post: INF }

function addItem(minute: number, placement: Placement | undefined): void {
  if (minute === INF) return
  if (placement === undefined) {
    if (minute < acc.permanent) acc.permanent = minute
    return
  }
  if (minute >= placement.eta) {
    const extended = minute + placement.added
    if (extended < acc.permanent) acc.permanent = extended
    return
  }
  // Late: out from `minute` until the asset arrives, then running on the asset.
  if (minute < acc.gapStart) acc.gapStart = minute
  if (placement.eta > acc.gapEnd) acc.gapEnd = placement.eta
  const exhausted = placement.eta + placement.added
  if (exhausted < acc.post) acc.post = exhausted
}

/** When input `input` stops feeding a clause with buffer `buffer` (bridged outage gaps shift it). */
function effectiveInputFail(profiles: Profiles, input: number, buffer: number): number {
  const start = profiles.outStart[input]!
  const restored = profiles.restoreAt[input]!
  if (restored === INF) return start
  const gap = restored - start
  return gap <= buffer ? profiles.after[input]! - gap : start
}

/** OR: the last input; AND: the first. Returns the minute and the input that sets it (first on ties). */
function clauseUpstream(
  clause: Clause,
  profiles: Profiles,
  raw: boolean,
): { readonly minute: number; readonly input: number } {
  let minute = clause.isOr ? -INF : INF
  let chosen = clause.inputs[0]!
  for (const input of clause.inputs) {
    const effective = raw ? profiles.outStart[input]! : effectiveInputFail(profiles, input, clause.buffer)
    if (clause.isOr ? effective > minute : effective < minute) {
      minute = effective
      chosen = input
    }
  }
  return { minute, input: chosen }
}

/** Recomputes node `index` from its inputs; returns whether its profile changed. */
export function evaluateNode(model: FailModel, index: number, placed: readonly Placement[], profiles: Profiles): boolean {
  const cn = model.nodes[index]!
  const { outStart, restoreAt, after } = profiles
  acc.permanent = INF
  acc.gapStart = INF
  acc.gapEnd = -INF
  acc.post = INF

  addItem(cn.statusCap, earliestPlacement(placed))
  for (const clause of cn.clauses) {
    let upstream = clause.isOr ? -INF : INF
    for (const input of clause.inputs) {
      const effective = effectiveInputFail(profiles, input, clause.buffer)
      upstream = clause.isOr ? Math.max(upstream, effective) : Math.min(upstream, effective)
    }
    if (upstream === INF) continue
    addItem(upstream + clause.buffer, placementFor(placed, clause.resource))
  }

  let start: number
  let restored = INF
  let afterRestore = INF
  if (acc.gapStart === INF) {
    start = acc.permanent
  } else {
    const tail = Math.min(acc.permanent, acc.post)
    if (tail <= acc.gapEnd) {
      start = Math.min(acc.gapStart, acc.permanent)
    } else {
      start = acc.gapStart
      restored = acc.gapEnd
      afterRestore = tail
    }
  }

  const changed = start !== outStart[index] || restored !== restoreAt[index] || afterRestore !== after[index]
  outStart[index] = start
  restoreAt[index] = restored
  after[index] = afterRestore
  return changed
}

export function runPasses(
  model: FailModel,
  order: readonly number[],
  placements: readonly (readonly Placement[])[],
  profiles: Profiles,
): void {
  // Topological order makes one pass exact on a DAG; cycles iterate to a fixed point (bounded).
  const maxPasses = model.cyclic ? order.length + 1 : 1
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false
    for (const index of order) {
      if (evaluateNode(model, index, placements[index]!, profiles)) changed = true
    }
    if (!changed) break
  }
}

/** The minute the node is finally lost: after its restoration if that happens within the horizon. */
export function finalFail(profiles: Profiles, index: number, horizon: number): number {
  const restored = profiles.restoreAt[index]!
  return restored === INF || restored > horizon ? profiles.outStart[index]! : profiles.after[index]!
}

/* ============================================================================
 * Attribution (cascade engine only; not on the solver's hot path)
 * ========================================================================== */

export interface NodeTrace {
  /** Earliest minute the node runs on its own buffer (0 for a reported non-UP status). */
  readonly degradesAt: number
  /** Resource whose clause sets the final failure (`null` when the reported status does). */
  readonly bottleneck: ResourceKind | null
  /** Model index of the input that sets that clause's supply loss (`null` for the status). */
  readonly triggerInput: number | null
}

/**
 * Which item sets node `index`'s final failure, from converged profiles. Ties go to the reported
 * status first, then to the first clause in topology order, so the attribution is deterministic.
 */
export function traceNode(
  model: FailModel,
  index: number,
  placed: readonly Placement[],
  profiles: Profiles,
  horizon: number,
): NodeTrace {
  const cn = model.nodes[index]!
  const target = profiles.outStart[index]! === INF ? INF : finalFail(profiles, index, horizon)
  const restoredInHorizon = profiles.restoreAt[index]! !== INF && profiles.restoreAt[index]! <= horizon

  // The minute an item contributes to the final failure: its end when the node was restored, its start otherwise.
  const contribution = (minute: number, placement: Placement | undefined): number => {
    if (minute === INF) return INF
    if (placement === undefined) return minute
    if (minute >= placement.eta) return minute + placement.added
    return restoredInHorizon ? placement.eta + placement.added : minute
  }

  // The smallest contribution is the final failure minute by construction (see `evaluateNode`).
  let degradesAt = cn.statusCap === INF ? INF : 0
  let best = contribution(cn.statusCap, earliestPlacement(placed))
  let bottleneck: ResourceKind | null = null
  let triggerInput: number | null = null
  for (const clause of cn.clauses) {
    const rawLoss = clauseUpstream(clause, profiles, true).minute
    if (rawLoss < degradesAt) degradesAt = rawLoss
    const upstream = clauseUpstream(clause, profiles, false)
    if (upstream.minute === INF) continue
    const value = contribution(upstream.minute + clause.buffer, placementFor(placed, clause.resource))
    if (value < best) {
      best = value
      bottleneck = clause.resource
      triggerInput = upstream.input
    }
  }
  if (best === INF || target === INF) return { degradesAt, bottleneck: null, triggerInput: null }
  return { degradesAt, bottleneck, triggerInput }
}

/** One full evaluation: compiled model, per-node placements and converged profiles. */
export function evaluateModel(
  instance: AdministrativeInstance,
  states: StateMap,
  placements: readonly InterventionPlacement[] | undefined,
): { readonly model: FailModel; readonly placed: Placement[][]; readonly profiles: Profiles } {
  const model = compileModel(instance, states)
  const placed = placementsByNode(model, placements)
  const profiles = createProfiles(model.nodes.length)
  runPasses(model, model.order, placed, profiles)
  return { model, placed, profiles }
}
