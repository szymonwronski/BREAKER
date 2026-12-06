/**
 * BREAKER — Event Log (CRDT), Wire Protocol, Simulation & Solver API Contracts
 * Owner: Lead Architect (locked shared contract; PR required to change)
 */

import type {
  EdgeProvenance,
  LogicGate,
  OperationalStatus,
  ResourceKind,
  ZoneId,
} from './schema.ts';

/* ============================================================================
 * 1. APPEND-ONLY CRDT EVENT LOG & CONFLICT MODEL
 * ========================================================================== */

export type EventType =
  | 'STATUS_REPORT'          // Field crew or HQ reports facility status & remaining buffer
  | 'RESOURCE_REQUEST'       // Field crew requests generator / fuel / water / repair crew
  | 'DISPATCH_INTERVENTION'  // HQ dispatches mobile asset to break a cascade
  | 'EDGE_OVERRIDE'          // Field engineer adds/disables backup tie or dependency edge
  | 'CONFLICT_RESOLVE';      // HQ coordinator explicitly resolves a parallel CRDT conflict

export type RequestedResource =
  | 'NONE'
  | 'MOBILE_GENERATOR'
  | 'DIESEL_FUEL'
  | 'WATER_TANKER'
  | 'REPAIR_CREW';

export type TransportChannel =
  | 'LOCAL_ORIGIN'
  | 'WEBSOCKET_LAN_LTE'
  | 'BROADCAST_CHANNEL'
  | 'QR_AIRGAP'
  | 'RADIO_VOICE_CODE';

/**
 * Hybrid Logical Clock (HLC): immune to wall-clock drift when phones have no NTP
 * during a blackout.
 */
export interface HybridLogicalClock {
  /** Unix epoch milliseconds (48-bit unsigned range). */
  readonly wallTimeMs: number;
  /** Monotonic 8-bit logical counter (0..255) for sub-ms/clock-skew ordering. */
  readonly logicalCounter: number;
  /** Authorized unit / crew / HQ station ID (uint16: 1..65535). */
  readonly actorId: number;
}

/**
 * Immutable 28-byte serializable CRDT operation.
 * Note: Classified topology NEVER travels inside BreakerEvent — only numeric IDs,
 * status codes, buffer minutes, and causal parent hashes.
 */
export interface BreakerEvent {
  /** Deterministic hex ID derived from packet bytes / CRC32 + HLC. */
  readonly eventId: string;
  readonly protocolVersion: 1;
  readonly eventType: EventType;
  /** Target infrastructure node (`numericId` in schema). */
  readonly nodeNumericId: number;
  readonly status: OperationalStatus;
  readonly requestedResource: RequestedResource;
  /** Remaining local survival buffer in minutes reported by crew or added by asset. */
  readonly bufferMinutes: number;
  readonly hlc: HybridLogicalClock;
  /**
   * uint32 hash of the latest event on `nodeNumericId` seen by `actorId` BEFORE
   * creating this event (`0` if genesis). When two events on the same node share
   * the same `parentHash` (or neither is an ancestor of the other), they are
   * deterministically flagged as a PARALLEL CONFLICT.
   *
   * Causal DAG membership (`src/sync/crdt.ts`): only STATUS_REPORT, RESOURCE_REQUEST and
   * CONFLICT_RESOLVE form the conflict DAG. DISPATCH_INTERVENTION and EDGE_OVERRIDE are
   * side channels — their `parentHash` never closes a leaf (a dispatch must not hide a dispute).
   */
  readonly parentHash: number;
  /**
   * Secondary uint32 metadata:
   * - STATUS_REPORT / RESOURCE_REQUEST: `0`, or — when the facility needs two or more resources —
   *   the full request set as a bitmask (bit i = `REQUESTABLE_RESOURCES[i]`; `requestedResource`
   *   holds the most urgent one). Use `encodeRequestSet` / `decodeRequestSet` (`wireCodec.ts`).
   * - DISPATCH_INTERVENTION: `(numericAssetId << 16) | etaMinutes`
   *   (use `encodeDispatchMeta` / `decodeDispatchMeta` from `src/sync/crdt.ts`).
   * - EDGE_OVERRIDE: upstream `nodeNumericId` being linked/severed. OUT OF SCOPE for the
   *   demo build: resource/gate/action do not fit the 28-byte frame, so the reconciler
   *   ignores these events and no `EdgeOverridePatch` is derived from the wire.
   * - CONFLICT_RESOLVE: `crc32` of ONE losing leaf. `parentHash` is the chosen leaf, and
   *   status/buffer/request are copied from it. A dispute with N leaves is closed by a chain
   *   of N−1 resolves, each pointing at the previous one (`createConflictResolveEvent`).
   */
  readonly payloadMeta: number;
  /** CRC-32 integrity checksum over bytes 0..21. */
  readonly crc32: number;
}

export interface DisputedNodeState {
  readonly nodeId: string;
  readonly nodeNumericId: number;
  /** Concurrent unmerged leaf events from partitioned offline crews. */
  readonly competingEvents: readonly BreakerEvent[];
  /**
   * Safety-First (worst-case) status used automatically for cascade alarms.
   * SPEC §1.3: bounds are taken INDEPENDENTLY across leaves — max severity and min buffer
   * (e.g. DOWN/30 vs BACKUP/10 -> DOWN/10), not "the single worst event". Buffers are read only
   * from leaves that report one: an `UP` leaf ("Sprawny", sent as `UP / 0m`) carries none.
   */
  readonly pessimisticStatus: OperationalStatus;
  readonly pessimisticBufferMinutes: number;
  /** Best-case interpretation (min severity, max buffer) shown in the Conflict Inspector. */
  readonly optimisticStatus: OperationalStatus;
  readonly optimisticBufferMinutes: number;
  /**
   * `optimisticBufferMinutes - pessimisticBufferMinutes` at the disputed node itself
   * (the CRDT stays pure and never runs the cascade engine). For the exact downstream
   * effect use `NodeCascadeForecast.optimisticFailsAtMinute - failsAtMinute`.
   */
  readonly downstreamRiskDeltaMinutes: number;
}

export interface ReconciledNodeState {
  readonly nodeId: string;
  readonly nodeNumericId: number;
  /** Effective status under Safety-First Pessimistic CRDT rules. */
  readonly effectiveStatus: OperationalStatus;
  /** Override for remaining buffer minutes if reported by field or boosted by intervention. */
  readonly overriddenBufferMinutes: number | null;
  /**
   * Requests carried by the node's current causal leaves only (one entry per resource, so a
   * facility can need several at once): a newer report without a request clears it; a CONFLICT_RESOLVE keeps the winner's request, attributed to the
   * original crew (`requestedByActorId` / `eventId` of the field report, not HQ).
   */
  readonly activeRequests: readonly {
    readonly resource: RequestedResource;
    readonly requestedByActorId: number;
    readonly eventId: string;
    readonly hlcWallTimeMs: number;
  }[];
  /** From DISPATCH_INTERVENTION side-channel events; resolved via the optional `assets` list. */
  readonly dispatchedAssetIds: readonly string[];
  readonly latestHeadHash: number;
  readonly dispute: DisputedNodeState | null;
}

/* ============================================================================
 * 2. CASCADE ENGINE CONTRACTS (`src/engine/cascade.ts`)
 * ========================================================================== */

export interface EdgeOverridePatch {
  readonly targetNodeId: string;
  readonly upstreamNodeId: string;
  readonly resource: ResourceKind;
  readonly gate: LogicGate;
  readonly action: 'ADD_BACKUP_EDGE' | 'SEVER_EDGE';
  readonly provenance: EdgeProvenance;
}

export interface NodeCascadeForecast {
  readonly nodeId: string;
  readonly statusAtZero: OperationalStatus;
  /** Status at `evaluatedAtMinute` (driven by the NOW -> +240m timeline scrubber). */
  readonly statusAtScrubber: OperationalStatus;
  /** Minute (`0..horizonMinutes`) when upstream fails and node switches to local buffer (`null` if unaffected). */
  readonly degradesAtMinute: number | null;
  /**
   * Exact minute (`0..horizonMinutes`) when local buffer hits 0 and node goes DOWN.
   * `0` if already DOWN at `T=0`; `null` if node survives past `horizonMinutes`.
   */
  readonly failsAtMinute: number | null;
  /** Optimistic failure minute if an unresolved CRDT conflict were resolved optimistically. */
  readonly optimisticFailsAtMinute: number | null;
  /** Which required resource (`POWER`, `WATER`, `COMMS`) kills this node first. */
  readonly bottleneckResource: ResourceKind | null;
  /** Ordered causal chain of node IDs from root failure to this node. */
  readonly causalChain: readonly string[];
  readonly hasUnresolvedConflict: boolean;
  readonly rescuedByIntervention: boolean;
}

export interface CascadeSimulationInput {
  readonly horizonMinutes: number; // default: 240 (4 hours)
  readonly evaluatedAtMinute: number; // timeline scrubber position (0..240)
  readonly zoneFilter?: ZoneId | 'ALL';
  readonly reconciledStates: Readonly<Record<string, ReconciledNodeState>>;
  readonly hypotheticalPlacements?: readonly InterventionPlacement[];
  readonly edgeOverrides?: readonly EdgeOverridePatch[];
}

export interface CascadeSimulationResult {
  readonly horizonMinutes: number;
  readonly evaluatedAtMinute: number;
  /**
   * Comms Blackout Horizon: earliest minute (`0..horizonMinutes`) when a
   * `TELECOM_LTE` node goes DOWN, cutting cellular sync in its zone (`null` if safe).
   */
  readonly commsBlackoutHorizonMinute: number | null;
  readonly commsBlackoutZone: ZoneId | null;
  readonly nodeForecasts: Readonly<Record<string, NodeCascadeForecast>>;
  /** Threatened/failed nodes sorted strictly ascending by `failsAtMinute`. */
  readonly urgencyQueue: readonly NodeCascadeForecast[];
  readonly totalPeopleAtRisk: number;
  readonly criticalFacilitiesAtRisk: number;
  readonly computeTimeMs: number;
}

/* ============================================================================
 * 3. BREAK CASCADE OPTIMAL INTERVENTION SOLVER (`src/engine/solver.ts`)
 * ========================================================================== */

export type AssetKind = 'MOBILE_GENERATOR' | 'WATER_TANKER' | 'SWITCHING_CREW';

export interface EmergencyAsset {
  readonly id: string;
  readonly numericAssetId: number;
  readonly name: string;
  readonly kind: AssetKind;
  readonly providesResource: ResourceKind;
  /** Buffer extension granted once connected (e.g. +360 min diesel runtime). */
  readonly addedBufferMinutes: number;
  /** Travel + hookup ETA in minutes (cannot save a node whose `failsAtMinute < etaMinutes`!). */
  readonly etaMinutes: number;
  readonly assignedToNodeId: string | null;
}

export interface InterventionPlacement {
  readonly assetId: string;
  readonly assetName: string;
  readonly targetNodeId: string;
  readonly targetNodeName: string;
  readonly providesResource: ResourceKind;
  readonly addedBufferMinutes: number;
  readonly etaMinutes: number;
  /** Margin before failure (`baselineFailsAtMinute - etaMinutes`). Must be >= 0 to prevent outage. */
  readonly arrivalMarginMinutes: number;
}

export interface InterventionPlan {
  readonly placements: readonly InterventionPlacement[];
  readonly baselinePeopleAtRisk: number;
  readonly postInterventionPeopleAtRisk: number;
  readonly peopleSaved: number;
  readonly criticalFacilitiesSaved: number;
  /** Percentage reduction in criticality-weighted cascade damage (0..100). */
  readonly cascadeReductionPercent: number;
  readonly savedNodeIds: readonly string[];
  readonly baselineCommsBlackoutMinute: number | null;
  readonly newCommsBlackoutMinute: number | null;
  readonly candidateCombinationsEvaluated: number;
  readonly solverComputeTimeMs: number;
}

/* ============================================================================
 * 4. ON-PREMISE WEBSOCKET SYNC RELAY PROTOCOL (`server/relay.ts`)
 * ========================================================================== */

export type RelayClientMessage =
  | {
      readonly type: 'HELLO_SYNC';
      readonly clientId: string;
      readonly role: 'HQ' | 'FIELD';
      /** Event IDs already stored in client's IndexedDB so relay sends ONLY missing deltas. */
      readonly knownEventIds: readonly string[];
    }
  | {
      readonly type: 'PUSH_BINARY_DELTAS';
      readonly clientId: string;
      /** Base64-encoded concatenation of N * 28-byte binary event packets. */
      readonly packetsBase64: string;
      readonly byteLength: number;
    };

export type RelayServerMessage =
  | {
      readonly type: 'DELTA_BATCH';
      /** Base64-encoded concatenation of N * 28-byte missing binary event packets. */
      readonly packetsBase64: string;
      readonly byteLength: number;
      readonly eventCount: number;
    }
  | {
      readonly type: 'RELAY_ACK';
      readonly acceptedEventIds: readonly string[];
      readonly totalStoredEvents: number;
    };
