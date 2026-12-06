/**
 * BREAKER — Safety-First Pessimistic CRDT Reconciler (T04)
 *
 * Pure, synchronous, order-independent. Events on one node form a causal DAG via
 * `parentHash -> crc32`. Causal leaves are events no other known event points at.
 * One leaf = settled state. Two or more leaves = unresolved parallel conflict:
 * alarms use the worst case (max severity, min buffer) until HQ emits a
 * CONFLICT_RESOLVE. Wall-clock time NEVER decides a winner (clock skew safety).
 *
 * Event roles:
 * - STATUS_REPORT / RESOURCE_REQUEST / CONFLICT_RESOLVE: state-bearing, take part in the DAG.
 *   CONFLICT_RESOLVE closes its parent (winner) AND the leaf named by `payloadMeta` (loser).
 * - DISPATCH_INTERVENTION: side channel, fills `dispatchedAssetIds`
 *   (`payloadMeta = (numericAssetId << 16) | etaMinutes`); never touches leaves.
 * - EDGE_OVERRIDE: ignored here (cascade edge overrides are derived elsewhere).
 */

import {
  STATUS_SEVERITY,
  decodeRequestSet,
  encodeEventToBytes,
  encodeRequestSet,
  type BreakerEvent,
  type DisputedNodeState,
  type EmergencyAsset,
  type EventType,
  type HybridLogicalClock,
  type InfrastructureNode,
  type OperationalStatus,
  type ReconciledNodeState,
  type RequestedResource,
} from '../../contracts/index.ts';

const STATE_EVENT_TYPES: ReadonlySet<EventType> = new Set<EventType>([
  'STATUS_REPORT',
  'RESOURCE_REQUEST',
  'CONFLICT_RESOLVE',
]);

const UINT16_MAX = 0xffff;
const LOGICAL_COUNTER_MAX = 0xff;

export interface EncodedEvent {
  readonly event: BreakerEvent;
  /** Exact 28-byte wire frame (`PACKET_BYTE_LENGTH`). */
  readonly bytes: Uint8Array;
}

/* ============================================================================
 * Ordering helpers (content-based only, so output never depends on arrival order)
 * ========================================================================== */

function compareByIdentity(a: BreakerEvent, b: BreakerEvent): number {
  return a.crc32 - b.crc32 || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0);
}

function compareByHlc(a: BreakerEvent, b: BreakerEvent): number {
  return (
    a.hlc.wallTimeMs - b.hlc.wallTimeMs ||
    a.hlc.logicalCounter - b.hlc.logicalCounter ||
    a.hlc.actorId - b.hlc.actorId ||
    compareByIdentity(a, b)
  );
}

/** Worst first: highest severity, then lowest buffer, then identity tie-break. */
function compareWorstFirst(a: BreakerEvent, b: BreakerEvent): number {
  return (
    STATUS_SEVERITY[b.status] - STATUS_SEVERITY[a.status] ||
    a.bufferMinutes - b.bufferMinutes ||
    compareByIdentity(a, b)
  );
}

/* ============================================================================
 * Dispatch payload packing
 * ========================================================================== */

export function encodeDispatchMeta(numericAssetId: number, etaMinutes: number): number {
  assertUint16('numericAssetId', numericAssetId);
  assertUint16('etaMinutes', etaMinutes);
  return ((numericAssetId << 16) | etaMinutes) >>> 0;
}

export function decodeDispatchMeta(payloadMeta: number): {
  readonly numericAssetId: number;
  readonly etaMinutes: number;
} {
  return { numericAssetId: payloadMeta >>> 16, etaMinutes: payloadMeta & UINT16_MAX };
}

/* ============================================================================
 * Reconciler
 * ========================================================================== */

export function reconcileEventLog(
  nodes: readonly InfrastructureNode[],
  events: readonly BreakerEvent[],
  assets: readonly EmergencyAsset[] = []
): Record<string, ReconciledNodeState> {
  const assetIdByNumeric = new Map(assets.map((a) => [a.numericAssetId, a.id]));

  // Idempotent set union by eventId (same frame via WS / BroadcastChannel / QR / radio counts once).
  const unique = new Map<string, BreakerEvent>();
  for (const ev of events) {
    if (!unique.has(ev.eventId)) unique.set(ev.eventId, ev);
  }

  const stateEventsByNode = new Map<number, BreakerEvent[]>();
  const dispatchesByNode = new Map<number, BreakerEvent[]>();
  for (const ev of unique.values()) {
    const target = STATE_EVENT_TYPES.has(ev.eventType)
      ? stateEventsByNode
      : ev.eventType === 'DISPATCH_INTERVENTION'
        ? dispatchesByNode
        : null;
    if (!target) continue;
    const list = target.get(ev.nodeNumericId);
    if (list) list.push(ev);
    else target.set(ev.nodeNumericId, [ev]);
  }

  const out: Record<string, ReconciledNodeState> = {};
  for (const node of nodes) {
    const stateEvents = stateEventsByNode.get(node.numericId) ?? [];
    const dispatchedAssetIds = collectDispatchedAssetIds(
      dispatchesByNode.get(node.numericId) ?? [],
      assetIdByNumeric
    );
    out[node.id] = reconcileNode(node, stateEvents, dispatchedAssetIds);
  }
  return out;
}

function reconcileNode(
  node: InfrastructureNode,
  stateEvents: readonly BreakerEvent[],
  dispatchedAssetIds: readonly string[]
): ReconciledNodeState {
  if (stateEvents.length === 0) {
    return {
      nodeId: node.id,
      nodeNumericId: node.numericId,
      effectiveStatus: node.defaultStatus,
      overriddenBufferMinutes: null,
      activeRequests: [],
      dispatchedAssetIds,
      latestHeadHash: 0,
      dispute: null,
    };
  }

  const leaves = findCausalLeaves(stateEvents);
  const byCrc = new Map(stateEvents.map((e) => [e.crc32, e]));
  const worstFirst = [...leaves].sort(compareWorstFirst);
  const head = worstFirst[0]!;
  const best = worstFirst[worstFirst.length - 1]!;

  // SPEC §1.3: severity and buffer bounds are taken independently across leaves. The pessimistic
  // buffer comes only from leaves that report one: an UP leaf ("Sprawny" = UP / 0m) carries none, and
  // reading its 0 would turn a concurrent BACKUP / 40m into BACKUP / 0m — a failure at T+0 nobody
  // reported. (The optimistic max cannot be dragged down that way, and an UP bound ignores buffers.)
  const buffered = leaves.filter((l) => l.status !== 'UP');
  const pessimisticStatus = head.status;
  const pessimisticBufferMinutes = Math.min(...(buffered.length > 0 ? buffered : leaves).map((l) => l.bufferMinutes));
  const optimisticStatus = best.status; // worst-first order => last leaf has the lowest severity
  const optimisticBufferMinutes = Math.max(...leaves.map((l) => l.bufferMinutes));

  const competingEvents = [...leaves].sort(compareByIdentity);
  const dispute: DisputedNodeState | null =
    leaves.length >= 2
      ? {
          nodeId: node.id,
          nodeNumericId: node.numericId,
          competingEvents,
          pessimisticStatus,
          pessimisticBufferMinutes,
          optimisticStatus,
          optimisticBufferMinutes,
          downstreamRiskDeltaMinutes: optimisticBufferMinutes - pessimisticBufferMinutes,
        }
      : null;

  return {
    nodeId: node.id,
    nodeNumericId: node.numericId,
    effectiveStatus: pessimisticStatus,
    overriddenBufferMinutes: pessimisticBufferMinutes,
    activeRequests: competingEvents.flatMap((l) => {
      const origin = resolveOrigin(l, byCrc);
      // A resolve copies only the winner's primary request; its full set lives on the field report.
      const carrier = origin.eventType === 'CONFLICT_RESOLVE' ? l : origin;
      return decodeRequestSet(carrier).map((resource) => ({
        resource,
        requestedByActorId: origin.hlc.actorId,
        eventId: origin.eventId,
        hlcWallTimeMs: origin.hlc.wallTimeMs,
      }));
    }),
    dispatchedAssetIds,
    latestHeadHash: head.crc32,
    dispute,
  };
}

/** Leaves = state events whose crc32 no known event closes (via parentHash, or a resolve's payloadMeta). */
function findCausalLeaves(stateEvents: readonly BreakerEvent[]): readonly BreakerEvent[] {
  const closed = new Set<number>();
  for (const ev of stateEvents) {
    closed.add(ev.parentHash);
    if (ev.eventType === 'CONFLICT_RESOLVE') closed.add(ev.payloadMeta);
  }
  const leaves = stateEvents.filter((e) => !closed.has(e.crc32));
  // A malformed log can close every event; stay safe by treating all as competing.
  return leaves.length > 0 ? leaves : stateEvents;
}

/** Follow CONFLICT_RESOLVE parents back to the original field report (keeps request attribution). */
function resolveOrigin(event: BreakerEvent, byCrc: ReadonlyMap<number, BreakerEvent>): BreakerEvent {
  let current = event;
  const seen = new Set<number>();
  while (current.eventType === 'CONFLICT_RESOLVE' && !seen.has(current.crc32)) {
    seen.add(current.crc32);
    const parent = byCrc.get(current.parentHash);
    if (!parent) break;
    current = parent;
  }
  return current;
}

function collectDispatchedAssetIds(
  dispatches: readonly BreakerEvent[],
  assetIdByNumeric: ReadonlyMap<number, string>
): readonly string[] {
  const ids: string[] = [];
  for (const ev of [...dispatches].sort(compareByHlc)) {
    const { numericAssetId } = decodeDispatchMeta(ev.payloadMeta);
    const id = assetIdByNumeric.get(numericAssetId) ?? `asset-${numericAssetId}`;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/* ============================================================================
 * Hybrid Logical Clock
 * ========================================================================== */

/** Local/send event: never moves backwards, even if the device clock jumps back. */
export function tickHlc(
  prev: HybridLogicalClock | null,
  nowMs: number,
  actorId: number
): HybridLogicalClock {
  const now = Math.max(0, Math.floor(nowMs));
  if (!prev || now > prev.wallTimeMs) return { wallTimeMs: now, logicalCounter: 0, actorId };
  return bumpCounter(prev.wallTimeMs, prev.logicalCounter, actorId);
}

/** Receive event: merge a remote clock so the next local event is causally after it. */
export function observeHlc(
  local: HybridLogicalClock | null,
  remote: HybridLogicalClock,
  nowMs: number,
  actorId: number
): HybridLogicalClock {
  const now = Math.max(0, Math.floor(nowMs));
  const localWall = local?.wallTimeMs ?? -1;
  const wall = Math.max(now, localWall, remote.wallTimeMs);
  if (wall === now && wall > localWall && wall > remote.wallTimeMs) {
    return { wallTimeMs: wall, logicalCounter: 0, actorId };
  }
  const counter = Math.max(
    wall === localWall ? (local?.logicalCounter ?? 0) : -1,
    wall === remote.wallTimeMs ? remote.logicalCounter : -1
  );
  return bumpCounter(wall, counter, actorId);
}

/** 8-bit counter: on overflow, borrow 1 ms so ordering stays strictly monotonic. */
function bumpCounter(wallTimeMs: number, counter: number, actorId: number): HybridLogicalClock {
  return counter >= LOGICAL_COUNTER_MAX
    ? { wallTimeMs: wallTimeMs + 1, logicalCounter: 0, actorId }
    : { wallTimeMs, logicalCounter: counter + 1, actorId };
}

/* ============================================================================
 * Event builders (all wrap the locked 28-byte codec)
 * ========================================================================== */

export interface FieldEventParams {
  /** Defaults to RESOURCE_REQUEST when a resource is requested, else STATUS_REPORT. */
  readonly eventType?: EventType;
  readonly nodeNumericId: number;
  readonly status: OperationalStatus;
  readonly requestedResource?: RequestedResource;
  /**
   * Every resource the facility needs (wins over `requestedResource`). Packed with `encodeRequestSet`:
   * the most urgent one in the status byte, the full set in `payloadMeta` when there are several.
   */
  readonly requestedResources?: readonly RequestedResource[];
  readonly bufferMinutes: number;
  /** Pass the node's `ReconciledNodeState.latestHeadHash` (0 for genesis). */
  readonly parentHash: number;
  readonly hlc: HybridLogicalClock;
  readonly payloadMeta?: number;
}

export function createFieldEvent(params: FieldEventParams): EncodedEvent {
  const requestSet = params.requestedResources ? encodeRequestSet(params.requestedResources) : null;
  if (requestSet && params.payloadMeta !== undefined && requestSet.payloadMeta !== 0) {
    throw new RangeError('payloadMeta is taken by the request set; pass one or the other');
  }
  const requestedResource = requestSet?.requestedResource ?? params.requestedResource ?? 'NONE';
  assertUint16('nodeNumericId', params.nodeNumericId, 1);
  assertUint16('bufferMinutes', params.bufferMinutes);
  assertUint16('hlc.actorId', params.hlc.actorId, 1);
  return encodeEventToBytes({
    protocolVersion: 1,
    eventType: params.eventType ?? (requestedResource === 'NONE' ? 'STATUS_REPORT' : 'RESOURCE_REQUEST'),
    nodeNumericId: params.nodeNumericId,
    status: params.status,
    requestedResource,
    bufferMinutes: params.bufferMinutes,
    hlc: params.hlc,
    parentHash: params.parentHash >>> 0,
    payloadMeta: (requestSet?.payloadMeta || params.payloadMeta || 0) >>> 0,
  });
}

/**
 * Emits the causal resolution chain for a dispute: one CONFLICT_RESOLVE per losing
 * leaf. The first points at the chosen leaf (parentHash) and closes one loser
 * (payloadMeta); each next one points at the previous resolve. Every event carries
 * the chosen leaf's status, buffer and request, so the final head adopts it.
 */
export function createConflictResolveEvent(params: {
  readonly dispute: DisputedNodeState;
  readonly chosenEventId: string;
  readonly hlc: HybridLogicalClock;
}): readonly EncodedEvent[] {
  const { dispute, chosenEventId } = params;
  const chosen = dispute.competingEvents.find((e) => e.eventId === chosenEventId);
  if (!chosen) {
    throw new Error(`Event ${chosenEventId} is not a competing leaf of node ${dispute.nodeId}`);
  }
  const losers = dispute.competingEvents.filter((e) => e.eventId !== chosenEventId).sort(compareByIdentity);

  const chain: EncodedEvent[] = [];
  let parentHash = chosen.crc32;
  let hlc = params.hlc;
  for (const loser of losers) {
    const encoded = createFieldEvent({
      eventType: 'CONFLICT_RESOLVE',
      nodeNumericId: dispute.nodeNumericId,
      status: chosen.status,
      requestedResource: chosen.requestedResource,
      bufferMinutes: chosen.bufferMinutes,
      parentHash,
      hlc,
      payloadMeta: loser.crc32,
    });
    chain.push(encoded);
    parentHash = encoded.event.crc32;
    hlc = tickHlc(hlc, hlc.wallTimeMs, hlc.actorId);
  }
  return chain;
}

function assertUint16(name: string, value: number, min = 0): void {
  if (!Number.isInteger(value) || value < min || value > UINT16_MAX) {
    throw new RangeError(`${name} must be an integer in ${min}..${UINT16_MAX}, got ${value}`);
  }
}
