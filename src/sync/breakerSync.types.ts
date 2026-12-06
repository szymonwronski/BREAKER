/**
 * BREAKER — The UI-to-logic seam (T10a).
 *
 * Screens depend on these types and on `useBreakerSync()` only, never on the engine, the CRDT or the
 * database. Every type is built from `contracts/` or from the sync modules; nothing is redeclared.
 */

import type {
  AdministrativeInstance,
  BreakerEvent,
  CascadeSimulationResult,
  DisputedNodeState,
  InterventionPlacement,
  InterventionPlan,
  OperationalStatus,
  ReconciledNodeState,
  RequestedResource,
  TransportChannel,
} from '../../contracts/index.ts'
import type { AppendResult, TopologyParseResult } from './db.ts'
import type { BlipResult, SyncTelemetry } from './transport.ts'

export type { AppendResult, BlipResult, SyncTelemetry, TopologyParseResult }

export type BreakerRole = 'HQ' | 'FIELD'

export interface ReportNodeStatusParams {
  readonly nodeId: string
  readonly status: OperationalStatus
  readonly bufferMinutes: number
  readonly requestedResource?: RequestedResource
  /**
   * Everything the facility needs at once (wins over `requestedResource`); still one 28-byte frame.
   * `[]` clears every request.
   */
  readonly requestedResources?: readonly RequestedResource[]
  /** Defaults to 900 on /hq and the active crew on /field. */
  readonly actorId?: number
  /** When true, supersedes uncommitted local outbox drafts for the same `(nodeNumericId, actorId)`. */
  readonly coalesceOutboxDraft?: boolean
}

export interface RequestResourceParams {
  readonly nodeId: string
  readonly resource: RequestedResource
  /** Defaults to the node's current status. */
  readonly status?: OperationalStatus
  /** Defaults to the node's current buffer override. */
  readonly bufferMinutes?: number
  readonly actorId?: number
  /** When true, supersedes uncommitted local outbox drafts for the same `(nodeNumericId, actorId)`. */
  readonly coalesceOutboxDraft?: boolean
}

export type IngestQrResult =
  | {
      readonly ok: true
      readonly events: readonly BreakerEvent[]
      readonly byteLength: number
      readonly appendResult: AppendResult
    }
  | { readonly ok: false; readonly error: string }

export type IngestRadioResult =
  | { readonly ok: true; readonly event: BreakerEvent; readonly code: string; readonly appendResult: AppendResult }
  | { readonly ok: false; readonly error: string }

/** Engine outputs derived from the topology and the event log. */
export interface DerivedBreakerState {
  readonly reconciledStates: Readonly<Record<string, ReconciledNodeState>>
  /** Nodes whose reports disagree (`reconciledStates[id].dispute`), in topology order. */
  readonly conflicts: readonly DisputedNodeState[]
  /** The live forecast, with every dispatched asset applied. */
  readonly simulationResult: CascadeSimulationResult
  /** The static "PLAN PDF" forecast: root faults only, catalog buffers. */
  readonly catalogBaselineResult: CascadeSimulationResult
  /** The forecast if `optimalPlan` were dispatched now: the counterfactual preview. */
  readonly previewResult: CascadeSimulationResult
  readonly optimalPlan: InterventionPlan
  /**
   * Assets already dispatched. `etaMinutes + arrivalMarginMinutes` is the limit the asset has to beat;
   * a negative margin means it cannot arrive in time.
   */
  readonly dispatchedPlacements: readonly InterventionPlacement[]
}

export interface BreakerSyncActions {
  /** The single idempotent funnel every transport goes through. */
  readonly ingestEvents: (
    input: ReadonlyArray<Uint8Array | BreakerEvent>,
    via?: TransportChannel,
    options?: { readonly enqueueOutbox?: boolean },
  ) => Promise<AppendResult>
  readonly reportNodeStatus: (params: ReportNodeStatusParams) => Promise<BreakerEvent>
  readonly requestResource: (params: RequestResourceParams) => Promise<BreakerEvent>
  readonly dispatchPlan: (plan: InterventionPlan, actorId?: number) => Promise<readonly BreakerEvent[]>
  readonly resolveConflict: (nodeId: string, chosenEventId: string, actorId?: number) => Promise<readonly BreakerEvent[]>
  readonly ingestQrPayload: (rawQrPayload: string) => Promise<IngestQrResult>
  readonly ingestRadioCode: (rawCode: string, actorId?: number) => Promise<IngestRadioResult>
  readonly setSimulatedOffline: (offline: boolean) => void
  readonly trigger2gBlip: (durationMs?: number) => Promise<BlipResult>
  readonly resetDemo: () => Promise<{ relayReset: boolean }>
  /** Validates, activates and wipes the old event log (node numbers would collide). */
  readonly importTopologyJson: (rawJson: string) => Promise<TopologyParseResult>
  /** Same checks as the import, without changing anything. */
  readonly validateTopologyJson: (rawJson: string) => TopologyParseResult
  /** Empties the outbox after it was handed over by QR or radio. Returns the number of events cleared. */
  readonly markOutboxSynced: () => Promise<number>
}

export interface BreakerSync extends DerivedBreakerState {
  readonly instance: AdministrativeInstance
  readonly events: readonly BreakerEvent[]
  /** Local events no peer has acknowledged yet (`N × 28 B`). */
  readonly outboxEvents: readonly BreakerEvent[]
  readonly telemetry: SyncTelemetry
  readonly actions: BreakerSyncActions
}

/** What `createBreakerSync()` returns and `<BreakerSyncProvider>` runs. */
export interface BreakerSyncImplementation {
  readonly kind: 'dexie' | 'memory'
  useSync(): BreakerSync
}
