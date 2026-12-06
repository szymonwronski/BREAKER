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
  const assetById = new Map(assets.map((a) => [a.id, a]))

  // Map "(nodeNumericId):(numericAssetId)" -> latest decoded ETA minutes
  const latestEtaByKey = new Map<string, { etaMinutes: number; wallTimeMs: number; counter: number }>()
  for (const ev of events) {
    if (ev.eventType !== 'DISPATCH_INTERVENTION') continue
    const { numericAssetId, etaMinutes } = decodeDispatchMeta(ev.payloadMeta)
    const key = `${ev.nodeNumericId}:${numericAssetId}`
    const prev = latestEtaByKey.get(key)
    if (
      !prev ||
      ev.hlc.wallTimeMs > prev.wallTimeMs ||
      (ev.hlc.wallTimeMs === prev.wallTimeMs && ev.hlc.logicalCounter >= prev.counter)
    ) {
      latestEtaByKey.set(key, { etaMinutes, wallTimeMs: ev.hlc.wallTimeMs, counter: ev.hlc.logicalCounter })
    }
  }

  const placements: InterventionPlacement[] = []
  for (const node of instance.nodes) {
    const state = reconciledStates[node.id]
    if (!state || state.dispatchedAssetIds.length === 0) continue

    for (const assetId of state.dispatchedAssetIds) {
      const asset = assetById.get(assetId)
      if (!asset) continue
      const decoded = latestEtaByKey.get(`${node.numericId}:${asset.numericAssetId}`)
      placements.push({
        assetId: asset.id,
        assetName: asset.name,
        targetNodeId: node.id,
        targetNodeName: node.name,
        providesResource: asset.providesResource,
        addedBufferMinutes: asset.addedBufferMinutes,
        etaMinutes: decoded?.etaMinutes ?? asset.etaMinutes,
        arrivalMarginMinutes: 0,
      })
    }
  }

  return placements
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
  const reconciledStates = reconcileEventLog(instance.nodes, events, assets)

  const conflicts: DisputedNodeState[] = []
  for (const node of instance.nodes) {
    const dispute = reconciledStates[node.id]?.dispute
    if (dispute) conflicts.push(dispute)
  }

  // NOTES §1.3: rebuild placements from DISPATCH_INTERVENTION events so dispatches calm cascade
  const committed = buildDispatchedPlacements(instance, events, reconciledStates, assets)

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
