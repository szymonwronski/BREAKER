/**
 * BREAKER — Pure logic shared by every `BreakerSync` implementation: engine derivation and the
 * builders for locally created events. No storage, no transport, no React.
 */

import {
  DEFAULT_EMERGENCY_ASSETS,
  type AdministrativeInstance,
  type BreakerEvent,
  type DisputedNodeState,
  type EmergencyAsset,
  type HybridLogicalClock,
  type InfrastructureNode,
  type InterventionPlacement,
  type InterventionPlan,
  type ReconciledNodeState,
  type ZoneId,
} from '../../contracts/index.ts'
import { simulateCascade } from '../engine/cascade.ts'
import { computeOptimalIntervention } from '../engine/solver.ts'
import type { DerivedBreakerState, ReportNodeStatusParams, RequestResourceParams } from './breakerSync.types.ts'
import {
  createConflictResolveEvent,
  createFieldEvent,
  decodeDispatchMeta,
  encodeDispatchMeta,
  reconcileEventLog,
  type EncodedEvent,
} from './crdt.ts'
import { validateAdministrativeInstance, type TopologyParseResult } from './db.ts'

export const DEFAULT_HORIZON_MINUTES = 240
export const HQ_ACTOR_ID = 900
export const RADIO_OPERATOR_ACTOR_ID = 999

type StateMap = Readonly<Record<string, ReconciledNodeState>>

/* ============================================================================
 * Derivation
 * ========================================================================== */

function compareHlc(a: HybridLogicalClock, b: HybridLogicalClock): number {
  return a.wallTimeMs - b.wallTimeMs || a.logicalCounter - b.logicalCounter || a.actorId - b.actorId
}

interface DispatchedEntry {
  readonly placement: InterventionPlacement
  readonly dispatchHlc: HybridLogicalClock | null
}

function buildDispatchedEntries(
  instance: AdministrativeInstance,
  events: readonly BreakerEvent[],
  reconciledStates: StateMap,
  assets: readonly EmergencyAsset[] = DEFAULT_EMERGENCY_ASSETS,
): readonly DispatchedEntry[] {
  const assetById = new Map(assets.map((a) => [a.id, a]))

  // Map "(nodeNumericId):(numericAssetId)" -> latest decoded ETA + HLC of DISPATCH_INTERVENTION
  const latestByKey = new Map<string, { etaMinutes: number; hlc: HybridLogicalClock }>()
  for (const ev of events) {
    if (ev.eventType !== 'DISPATCH_INTERVENTION') continue
    const { numericAssetId, etaMinutes } = decodeDispatchMeta(ev.payloadMeta)
    const key = `${ev.nodeNumericId}:${numericAssetId}`
    const prev = latestByKey.get(key)
    if (!prev || compareHlc(ev.hlc, prev.hlc) >= 0) {
      latestByKey.set(key, { etaMinutes, hlc: ev.hlc })
    }
  }

  const entries: DispatchedEntry[] = []
  for (const node of instance.nodes) {
    const state = reconciledStates[node.id]
    if (!state || state.dispatchedAssetIds.length === 0) continue

    for (const assetId of state.dispatchedAssetIds) {
      const asset = assetById.get(assetId)
      if (!asset) continue
      const decoded = latestByKey.get(`${node.numericId}:${asset.numericAssetId}`)
      entries.push({
        placement: {
          assetId: asset.id,
          assetName: asset.name,
          targetNodeId: node.id,
          targetNodeName: node.name,
          providesResource: asset.providesResource,
          addedBufferMinutes: asset.addedBufferMinutes,
          etaMinutes: decoded?.etaMinutes ?? asset.etaMinutes,
          arrivalMarginMinutes: 0,
        },
        dispatchHlc: decoded?.hlc ?? null,
      })
    }
  }

  return entries
}

/**
 * Reconstructs active `InterventionPlacement[]` from `DISPATCH_INTERVENTION`
 * events + `ReconciledNodeState.dispatchedAssetIds` (NOTES §1.3) so dispatched
 * assets calm the cascade in `simulateCascade`. `arrivalMarginMinutes` is 0 here;
 * `deriveBreakerState` fills it in.
 */
export function buildDispatchedPlacements(
  instance: AdministrativeInstance,
  events: readonly BreakerEvent[],
  reconciledStates: StateMap,
  assets: readonly EmergencyAsset[] = DEFAULT_EMERGENCY_ASSETS,
): readonly InterventionPlacement[] {
  return buildDispatchedEntries(instance, events, reconciledStates, assets).map((entry) => entry.placement)
}

/**
 * The dispatch event carries no margin, so it is recomputed from what the solver saw before the
 * commitment: the same asset on the same target gives the solver's margin (hq-3, field-3). A
 * placement the solver would not have made falls back to the target's own failure minute.
 */
function withArrivalMargins(
  instance: AdministrativeInstance,
  reconciledStates: StateMap,
  placements: readonly InterventionPlacement[],
  assets: readonly EmergencyAsset[],
  horizonMinutes: number,
): readonly InterventionPlacement[] {
  if (placements.length === 0) return placements
  const uncommitted: StateMap = Object.fromEntries(
    Object.entries(reconciledStates).map(([id, state]) => [id, { ...state, dispatchedAssetIds: [] }]),
  )
  const planned = computeOptimalIntervention(instance, uncommitted, assets, horizonMinutes).placements
  const forecasts = simulateCascade(instance, {
    horizonMinutes,
    evaluatedAtMinute: 0,
    reconciledStates: uncommitted,
  }).nodeForecasts

  return placements.map((placement) => {
    const match = planned.find((p) => p.assetId === placement.assetId && p.targetNodeId === placement.targetNodeId)
    const limit = match
      ? match.etaMinutes + match.arrivalMarginMinutes
      : (forecasts[placement.targetNodeId]?.failsAtMinute ?? horizonMinutes)
    return { ...placement, arrivalMarginMinutes: limit - placement.etaMinutes }
  })
}

/**
 * Builds the "PLAN PDF" catalog baseline state map (NOTES §8): retains ONLY
 * root fault nodes (`dependencies.length === 0 && effectiveStatus !== 'UP'`)
 * with zero downstream field overrides, disputes, or placements.
 */
export function buildCatalogBaselineStates(instance: AdministrativeInstance, reconciledStates: StateMap): StateMap {
  const baseline: Record<string, ReconciledNodeState> = {}
  for (const node of instance.nodes) {
    if (node.dependencies.length !== 0) continue
    const state = reconciledStates[node.id]
    if (!state || state.effectiveStatus === 'UP') continue
    baseline[node.id] = {
      nodeId: node.id,
      nodeNumericId: node.numericId,
      effectiveStatus: state.effectiveStatus,
      overriddenBufferMinutes: state.effectiveStatus === 'DOWN' ? 0 : state.overriddenBufferMinutes,
      activeRequests: [],
      dispatchedAssetIds: [],
      latestHeadHash: state.latestHeadHash,
      dispute: null,
    }
  }
  return baseline
}

/**
 * Pure synchronous derivation of all engine outputs from the current topology
 * and event log (`<10 ms` on the Warsaw instance).
 */
export function deriveBreakerState(params: {
  readonly instance: AdministrativeInstance
  readonly events: readonly BreakerEvent[]
  readonly assets?: readonly EmergencyAsset[]
  readonly scrubberMinute?: number
  readonly zoneFilter?: ZoneId | 'ALL'
  readonly horizonMinutes?: number
}): DerivedBreakerState {
  const {
    instance,
    events,
    assets = DEFAULT_EMERGENCY_ASSETS,
    scrubberMinute = 0,
    zoneFilter = 'ALL',
    horizonMinutes = DEFAULT_HORIZON_MINUTES,
  } = params

  // NOTES §1.4: pass active fleet so dispatchedAssetIds resolve to real asset IDs
  const rawReconciledStates = reconcileEventLog(instance.nodes, events, assets)

  const conflicts: DisputedNodeState[] = []
  for (const node of instance.nodes) {
    const dispute = rawReconciledStates[node.id]?.dispute
    if (dispute) conflicts.push(dispute)
  }

  // NOTES §1.3 + auto-recall on repair: keep a dispatched placement active ONLY if the target node
  // still needs support without dispatches AND no node on its causal chain received a grid repair
  // (`status === 'UP' && bufferMinutes === 0`, NOT crew hookup `bufferMinutes > 0`) after the dispatch.
  const rawCommitted = buildDispatchedEntries(instance, events, rawReconciledStates, assets)
  const baselineWithoutDispatches = simulateCascade(instance, {
    horizonMinutes,
    evaluatedAtMinute: 0,
    reconciledStates: rawReconciledStates,
    hypotheticalPlacements: [],
  })

  const nodeIdByNumeric = new Map(instance.nodes.map((n) => [n.numericId, n.id]))
  const latestRepairHlcByNodeId = new Map<string, HybridLogicalClock>()
  for (const ev of events) {
    if (ev.eventType === 'DISPATCH_INTERVENTION') continue
    if (ev.status !== 'UP' || ev.bufferMinutes !== 0) continue
    const nodeId = nodeIdByNumeric.get(ev.nodeNumericId)
    if (!nodeId) continue
    const prev = latestRepairHlcByNodeId.get(nodeId)
    if (!prev || compareHlc(ev.hlc, prev) > 0) {
      latestRepairHlcByNodeId.set(nodeId, ev.hlc)
    }
  }

  const committed: InterventionPlacement[] = []
  for (const { placement, dispatchHlc } of rawCommitted) {
    const forecast = baselineWithoutDispatches.nodeForecasts[placement.targetNodeId]
    if (!forecast || (forecast.failsAtMinute === null && forecast.statusAtZero === 'UP')) {
      continue
    }
    if (dispatchHlc !== null) {
      const chainIds = new Set<string>([...forecast.causalChain, placement.targetNodeId])
      let repairedAfterDispatch = false
      for (const chainId of chainIds) {
        const repairHlc = latestRepairHlcByNodeId.get(chainId)
        if (repairHlc && compareHlc(repairHlc, dispatchHlc) > 0) {
          repairedAfterDispatch = true
          break
        }
      }
      if (repairedAfterDispatch) continue
    }
    committed.push(placement)
  }

  // Mirror recalled assets back into `reconciledStates.dispatchedAssetIds` so re-dispatching on a
  // future outage is never blocked by an already-recalled DISPATCH_INTERVENTION.
  const activeAssetsByNodeId = new Map<string, string[]>()
  for (const p of committed) {
    const list = activeAssetsByNodeId.get(p.targetNodeId)
    if (list) list.push(p.assetId)
    else activeAssetsByNodeId.set(p.targetNodeId, [p.assetId])
  }
  const reconciledStates: Record<string, ReconciledNodeState> = {}
  for (const [nodeId, state] of Object.entries(rawReconciledStates)) {
    const activeIds = activeAssetsByNodeId.get(nodeId) ?? []
    reconciledStates[nodeId] =
      activeIds.length === state.dispatchedAssetIds.length ? state : { ...state, dispatchedAssetIds: activeIds }
  }

  const window = { horizonMinutes, evaluatedAtMinute: scrubberMinute, zoneFilter }
  const simulationResult = simulateCascade(instance, { ...window, reconciledStates, hypotheticalPlacements: committed })

  // NOTES §8: static "PLAN PDF" catalog baseline (root faults only, nominal buffers)
  const catalogBaselineResult = simulateCascade(instance, {
    ...window,
    reconciledStates: buildCatalogBaselineStates(instance, reconciledStates),
  })

  // Dispatched assets are committed: the solver keeps them in its baseline (`assignedToNodeId`)
  // and never re-plans them, so the next recommendation builds on the live, rescued forecast.
  const committedByAssetId = new Map(committed.map((p) => [p.assetId, p]))
  const solverAssets = assets.map((asset) => {
    const placement = committedByAssetId.get(asset.id)
    return placement ? { ...asset, assignedToNodeId: placement.targetNodeId, etaMinutes: placement.etaMinutes } : asset
  })
  const optimalPlan = computeOptimalIntervention(instance, reconciledStates, solverAssets, horizonMinutes)

  const previewResult = simulateCascade(instance, {
    ...window,
    reconciledStates,
    hypotheticalPlacements: [...committed, ...optimalPlan.placements],
  })

  return {
    reconciledStates,
    conflicts,
    simulationResult,
    catalogBaselineResult,
    previewResult,
    optimalPlan,
    dispatchedPlacements: withArrivalMargins(instance, reconciledStates, committed, assets, horizonMinutes),
  }
}

/* ============================================================================
 * Locally created events
 * ========================================================================== */

export function findNode(instance: AdministrativeInstance, nodeId: string): InfrastructureNode {
  const node = instance.nodes.find((n) => n.id === nodeId)
  if (!node) throw new Error(`Unknown infrastructure node: "${nodeId}"`)
  return node
}

export function buildReportEvent(
  params: ReportNodeStatusParams,
  node: InfrastructureNode,
  reconciledStates: StateMap,
  hlc: HybridLogicalClock,
  parentHashOverride?: number,
): EncodedEvent {
  return createFieldEvent({
    nodeNumericId: node.numericId,
    status: params.status,
    requestedResource: params.requestedResource ?? 'NONE',
    ...(params.requestedResources ? { requestedResources: params.requestedResources } : {}),
    bufferMinutes: params.bufferMinutes,
    parentHash: parentHashOverride ?? reconciledStates[node.id]?.latestHeadHash ?? 0,
    hlc,
  })
}

export function buildRequestEvent(
  params: RequestResourceParams,
  node: InfrastructureNode,
  reconciledStates: StateMap,
  hlc: HybridLogicalClock,
  parentHashOverride?: number,
): EncodedEvent {
  const current = reconciledStates[node.id]
  return createFieldEvent({
    eventType: 'RESOURCE_REQUEST',
    nodeNumericId: node.numericId,
    status: params.status ?? current?.effectiveStatus ?? 'CRITICAL',
    requestedResource: params.resource,
    bufferMinutes: params.bufferMinutes ?? current?.overriddenBufferMinutes ?? 0,
    parentHash: parentHashOverride ?? current?.latestHeadHash ?? 0,
    hlc,
  })
}

/**
 * Finds uncommitted local outbox drafts for `(nodeNumericId, actorId)` that can be safely
 * superseded when a crew edits status + resource on the same facility while offline.
 * Never touches synced events, other actors, other nodes, or events referenced by anything else.
 */
export function findSupersedableOutboxDrafts(
  events: readonly BreakerEvent[],
  outboxEventIds: ReadonlySet<string>,
  nodeNumericId: number,
  actorId: number,
): { readonly supersededIds: readonly string[]; readonly baseParentHash: number } | null {
  if (outboxEventIds.size === 0) return null
  const drafts = events.filter(
    (ev) =>
      outboxEventIds.has(ev.eventId) &&
      ev.nodeNumericId === nodeNumericId &&
      ev.hlc.actorId === actorId &&
      (ev.eventType === 'STATUS_REPORT' || ev.eventType === 'RESOURCE_REQUEST'),
  )
  if (drafts.length === 0) return null

  const draftIds = new Set(drafts.map((d) => d.eventId))
  const draftCrcs = new Set(drafts.map((d) => d.crc32))
  for (const ev of events) {
    if (draftIds.has(ev.eventId)) continue
    if (ev.nodeNumericId !== nodeNumericId) continue
    if (draftCrcs.has(ev.parentHash)) return null
    if (ev.eventType === 'CONFLICT_RESOLVE' && draftCrcs.has(ev.payloadMeta)) return null
  }

  // Pick the parentHash that points outside the superseded draft chain (the last committed head).
  const rootDraft = drafts.find((d) => !draftCrcs.has(d.parentHash)) ?? drafts[0]!
  return {
    supersededIds: drafts.map((d) => d.eventId),
    baseParentHash: rootDraft.parentHash,
  }
}

/** One `DISPATCH_INTERVENTION` per placement whose node and asset exist and is not already dispatched there. */
export function buildDispatchEvents(params: {
  readonly plan: InterventionPlan
  readonly instance: AdministrativeInstance
  readonly reconciledStates: StateMap
  readonly assets: readonly EmergencyAsset[]
  readonly nextHlc: () => HybridLogicalClock
}): readonly EncodedEvent[] {
  const { plan, instance, reconciledStates, assets, nextHlc } = params
  const nodeById = new Map(instance.nodes.map((n) => [n.id, n]))
  const assetById = new Map(assets.map((a) => [a.id, a]))

  return plan.placements.flatMap((placement) => {
    const node = nodeById.get(placement.targetNodeId)
    const asset = assetById.get(placement.assetId)
    if (!node || !asset) return []
    // A stale plan (a second click) must not add 28 B for a commitment that already exists.
    if (reconciledStates[node.id]?.dispatchedAssetIds.includes(asset.id)) return []
    return [
      createFieldEvent({
        eventType: 'DISPATCH_INTERVENTION',
        nodeNumericId: node.numericId,
        status: reconciledStates[node.id]?.effectiveStatus ?? 'BACKUP',
        requestedResource: 'NONE',
        bufferMinutes: placement.addedBufferMinutes,
        parentHash: 0,
        hlc: nextHlc(),
        payloadMeta: encodeDispatchMeta(asset.numericAssetId, placement.etaMinutes),
      }),
    ]
  })
}

/** The `CONFLICT_RESOLVE` chain that closes a node's dispute in favour of one report. */
export function buildResolveEvents(
  reconciledStates: StateMap,
  nodeId: string,
  chosenEventId: string,
  hlc: HybridLogicalClock,
): readonly EncodedEvent[] {
  const dispute = reconciledStates[nodeId]?.dispute
  if (!dispute) throw new Error(`Node "${nodeId}" has no active CRDT dispute to resolve`)
  return createConflictResolveEvent({ dispute, chosenEventId, hlc })
}

/* ============================================================================
 * Topology
 * ========================================================================== */

const BYTE_ORDER_MARK = 0xfeff

/** Parses and validates a topology file without storing it (same checks as the import). */
export function parseTopologyJson(rawJson: string): TopologyParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson.charCodeAt(0) === BYTE_ORDER_MARK ? rawJson.slice(1) : rawJson)
  } catch (err) {
    return { ok: false, errors: [`$: not valid JSON (${err instanceof Error ? err.message : String(err)})`] }
  }
  return validateAdministrativeInstance(parsed)
}
