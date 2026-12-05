/**
 * BREAKER — Unified Headless `useBreakerSync()` React Hook (T10)
 * Owner: Agent 2 (Sync/CRDT — Claude Design Seam)
 *
 * Encapsulates 100% of business logic, IndexedDB queries, Safety-First CRDT
 * reconciliation, cascade forecasting, `PLAN PDF` baseline drift, `BREAK CASCADE`
 * cut-set optimization, and multi-transport sync behind one declarative hook.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  DEFAULT_EMERGENCY_ASSETS,
  WARSAW_MCZK_INSTANCE,
  type AdministrativeInstance,
  type BreakerEvent,
  type CascadeSimulationResult,
  type DisputedNodeState,
  type EmergencyAsset,
  type HybridLogicalClock,
  type InterventionPlan,
  type InterventionPlacement,
  type OperationalStatus,
  type ReconciledNodeState,
  type RequestedResource,
  type TransportChannel,
  type ZoneId,
} from '../../contracts/index.ts';
import { simulateCascade } from '../engine/cascade.ts';
import { computeOptimalIntervention } from '../engine/solver.ts';
import { useUiStore } from '../store/useUiStore.ts';
import {
  createConflictResolveEvent,
  createFieldEvent,
  decodeDispatchMeta,
  encodeDispatchMeta,
  observeHlc,
  reconcileEventLog,
  tickHlc,
} from './crdt.ts';
import {
  BreakerDexieDb,
  appendEvents,
  getActiveInstance,
  getAllEvents,
  getUnsyncedPackets,
  importCustomTopologyJson,
  resetDemoEvents,
  type AppendResult,
  type TopologyParseResult,
} from './db.ts';
import { parseQrPayload, parseRadioCode } from './qr.ts';
import {
  createSyncTransport,
  openRouteDb,
  type BlipResult,
  type RouteName,
  type SyncTelemetry,
  type SyncTransportManager,
} from './transport.ts';

export const DEFAULT_HORIZON_MINUTES = 240;
export const HQ_ACTOR_ID = 900;
export const RADIO_OPERATOR_ACTOR_ID = 999;

/* ============================================================================
 * Per-route Dexie DB cache (NOTES §6.1: /hq and /field never share IndexedDB)
 * ========================================================================== */

const routeDbCache = new Map<RouteName, BreakerDexieDb>();

export function getRouteDb(role: 'HQ' | 'FIELD'): BreakerDexieDb {
  const route: RouteName = role === 'HQ' ? 'hq' : 'field';
  let db = routeDbCache.get(route);
  if (!db) {
    db = openRouteDb(route);
    routeDbCache.set(route, db);
  }
  return db;
}

/* ============================================================================
 * Pure derivation helpers (exported for unit tests & reuse)
 * ========================================================================== */

/**
 * Reconstructs active `InterventionPlacement[]` from `DISPATCH_INTERVENTION`
 * events + `ReconciledNodeState.dispatchedAssetIds` (NOTES §1.3) so dispatched
 * assets calm the cascade in `simulateCascade`.
 */
export function buildDispatchedPlacements(
  instance: AdministrativeInstance,
  events: readonly BreakerEvent[],
  reconciledStates: Readonly<Record<string, ReconciledNodeState>>,
  assets: readonly EmergencyAsset[] = DEFAULT_EMERGENCY_ASSETS
): readonly InterventionPlacement[] {
  const assetById = new Map(assets.map((a) => [a.id, a]));

  // Map "(nodeNumericId):(numericAssetId)" -> latest decoded ETA minutes
  const latestEtaByKey = new Map<string, { etaMinutes: number; wallTimeMs: number; counter: number }>();
  for (const ev of events) {
    if (ev.eventType !== 'DISPATCH_INTERVENTION') continue;
    const { numericAssetId, etaMinutes } = decodeDispatchMeta(ev.payloadMeta);
    const key = `${ev.nodeNumericId}:${numericAssetId}`;
    const prev = latestEtaByKey.get(key);
    if (
      !prev ||
      ev.hlc.wallTimeMs > prev.wallTimeMs ||
      (ev.hlc.wallTimeMs === prev.wallTimeMs && ev.hlc.logicalCounter >= prev.counter)
    ) {
      latestEtaByKey.set(key, {
        etaMinutes,
        wallTimeMs: ev.hlc.wallTimeMs,
        counter: ev.hlc.logicalCounter,
      });
    }
  }

  const placements: InterventionPlacement[] = [];
  for (const node of instance.nodes) {
    const state = reconciledStates[node.id];
    if (!state || state.dispatchedAssetIds.length === 0) continue;

    for (const assetId of state.dispatchedAssetIds) {
      const asset = assetById.get(assetId);
      if (!asset) continue;
      const decoded = latestEtaByKey.get(`${node.numericId}:${asset.numericAssetId}`);
      const etaMinutes = decoded?.etaMinutes ?? asset.etaMinutes;
      placements.push({
        assetId: asset.id,
        assetName: asset.name,
        targetNodeId: node.id,
        targetNodeName: node.name,
        providesResource: asset.providesResource,
        addedBufferMinutes: asset.addedBufferMinutes,
        etaMinutes,
        arrivalMarginMinutes: 0,
      });
    }
  }

  return placements;
}

/**
 * Builds the "PLAN PDF" catalog baseline state map (NOTES §8): retains ONLY
 * root fault nodes (`dependencies.length === 0 && effectiveStatus !== 'UP'`)
 * with zero downstream field overrides, disputes, or placements.
 */
export function buildCatalogBaselineStates(
  instance: AdministrativeInstance,
  reconciledStates: Readonly<Record<string, ReconciledNodeState>>
): Readonly<Record<string, ReconciledNodeState>> {
  const baseline: Record<string, ReconciledNodeState> = {};
  for (const node of instance.nodes) {
    if (node.dependencies.length !== 0) continue;
    const state = reconciledStates[node.id];
    if (!state || state.effectiveStatus === 'UP') continue;
    baseline[node.id] = {
      nodeId: node.id,
      nodeNumericId: node.numericId,
      effectiveStatus: state.effectiveStatus,
      overriddenBufferMinutes:
        state.effectiveStatus === 'DOWN' ? 0 : state.overriddenBufferMinutes,
      activeRequests: [],
      dispatchedAssetIds: [],
      latestHeadHash: state.latestHeadHash,
      dispute: null,
    };
  }
  return baseline;
}

export interface DerivedBreakerState {
  readonly reconciledStates: Readonly<Record<string, ReconciledNodeState>>;
  readonly conflicts: readonly DisputedNodeState[];
  readonly dispatchedPlacements: readonly InterventionPlacement[];
  readonly simulationResult: CascadeSimulationResult;
  readonly catalogBaselineResult: CascadeSimulationResult;
  readonly optimalPlan: InterventionPlan;
}

/**
 * Pure synchronous derivation of all engine outputs from the current topology
 * and event log. Used inside `useBreakerSync()` and directly testable in `<10 ms`.
 */
export function deriveBreakerState(params: {
  readonly instance: AdministrativeInstance;
  readonly events: readonly BreakerEvent[];
  readonly assets?: readonly EmergencyAsset[];
  readonly scrubberMinute?: number;
  readonly zoneFilter?: ZoneId | 'ALL';
  readonly horizonMinutes?: number;
}): DerivedBreakerState {
  const {
    instance,
    events,
    assets = DEFAULT_EMERGENCY_ASSETS,
    scrubberMinute = 0,
    zoneFilter = 'ALL',
    horizonMinutes = DEFAULT_HORIZON_MINUTES,
  } = params;

  // NOTES §1.4: pass active fleet so dispatchedAssetIds resolve to real asset IDs
  const reconciledStates = reconcileEventLog(instance.nodes, events, assets);

  const conflicts: DisputedNodeState[] = [];
  for (const node of instance.nodes) {
    const dispute = reconciledStates[node.id]?.dispute;
    if (dispute) conflicts.push(dispute);
  }

  // NOTES §1.3: rebuild placements from DISPATCH_INTERVENTION events so dispatches calm cascade
  const dispatchedPlacements = buildDispatchedPlacements(
    instance,
    events,
    reconciledStates,
    assets
  );

  const simulationResult = simulateCascade(instance, {
    horizonMinutes,
    evaluatedAtMinute: scrubberMinute,
    zoneFilter,
    reconciledStates,
    hypotheticalPlacements: dispatchedPlacements,
  });

  // NOTES §8: static "PLAN PDF" catalog baseline (root faults only, nominal buffers)
  const catalogBaselineResult = simulateCascade(instance, {
    horizonMinutes,
    evaluatedAtMinute: scrubberMinute,
    zoneFilter,
    reconciledStates: buildCatalogBaselineStates(instance, reconciledStates),
  });

  // Dispatched assets are committed: the solver keeps them in its baseline (`assignedToNodeId`)
  // and never re-plans them, so the next recommendation builds on the live, rescued forecast.
  const dispatchedByAssetId = new Map(dispatchedPlacements.map((p) => [p.assetId, p]));
  const solverAssets = assets.map((asset) => {
    const placement = dispatchedByAssetId.get(asset.id);
    return placement
      ? { ...asset, assignedToNodeId: placement.targetNodeId, etaMinutes: placement.etaMinutes }
      : asset;
  });

  const optimalPlan = computeOptimalIntervention(
    instance,
    reconciledStates,
    solverAssets,
    horizonMinutes
  );

  return {
    reconciledStates,
    conflicts,
    dispatchedPlacements,
    simulationResult,
    catalogBaselineResult,
    optimalPlan,
  };
}

/* ============================================================================
 * Action payload & result types
 * ========================================================================== */

export interface ReportNodeStatusParams {
  readonly nodeId: string;
  readonly status: OperationalStatus;
  readonly bufferMinutes: number;
  readonly requestedResource?: RequestedResource;
  readonly actorId?: number;
}

export interface RequestResourceParams {
  readonly nodeId: string;
  readonly resource: RequestedResource;
  readonly status?: OperationalStatus;
  readonly bufferMinutes?: number;
  readonly actorId?: number;
}

export type IngestQrResult =
  | {
      readonly ok: true;
      readonly events: readonly BreakerEvent[];
      readonly byteLength: number;
      readonly appendResult: AppendResult;
    }
  | { readonly ok: false; readonly error: string };

export type IngestRadioResult =
  | {
      readonly ok: true;
      readonly event: BreakerEvent;
      readonly code: string;
      readonly appendResult: AppendResult;
    }
  | { readonly ok: false; readonly error: string };

export interface BreakerSyncActions {
  /** Single idempotent ingestion funnel for every transport (NOTES §4.5). */
  readonly ingestEvents: (
    input: ReadonlyArray<Uint8Array | BreakerEvent>,
    via?: TransportChannel,
    options?: { readonly enqueueOutbox?: boolean }
  ) => Promise<AppendResult>;
  readonly reportNodeStatus: (
    params: ReportNodeStatusParams
  ) => Promise<BreakerEvent>;
  readonly requestResource: (
    params: RequestResourceParams
  ) => Promise<BreakerEvent>;
  readonly dispatchPlan: (
    plan: InterventionPlan,
    actorId?: number
  ) => Promise<readonly BreakerEvent[]>;
  readonly resolveConflict: (
    nodeId: string,
    chosenEventId: string,
    actorId?: number
  ) => Promise<readonly BreakerEvent[]>;
  readonly ingestQrPayload: (rawQrPayload: string) => Promise<IngestQrResult>;
  readonly ingestRadioCode: (
    rawCode: string,
    actorId?: number
  ) => Promise<IngestRadioResult>;
  readonly setSimulatedOffline: (offline: boolean) => void;
  readonly trigger2gBlip: (durationMs?: number) => Promise<BlipResult>;
  readonly resetDemo: () => Promise<{ relayReset: boolean }>;
  readonly importTopologyJson: (rawJson: string) => Promise<TopologyParseResult>;
}

export interface UseBreakerSyncOptions {
  readonly role?: 'HQ' | 'FIELD';
  readonly db?: BreakerDexieDb;
  readonly transport?: SyncTransportManager;
  readonly relayUrl?: string | null;
  readonly simulatedOffline?: boolean;
  readonly assets?: readonly EmergencyAsset[];
  readonly horizonMinutes?: number;
}

export interface UseBreakerSyncResult extends DerivedBreakerState {
  readonly instance: AdministrativeInstance;
  readonly events: readonly BreakerEvent[];
  readonly outboxEvents: readonly BreakerEvent[];
  readonly telemetry: SyncTelemetry;
  readonly actions: BreakerSyncActions;
}

/* ============================================================================
 * React Hook
 * ========================================================================== */

export function useBreakerSync(
  options: UseBreakerSyncOptions = {}
): UseBreakerSyncResult {
  const role = options.role ?? 'HQ';
  const assets = options.assets ?? DEFAULT_EMERGENCY_ASSETS;
  const horizonMinutes = options.horizonMinutes ?? DEFAULT_HORIZON_MINUTES;

  const scrubberMinute = useUiStore((s) => s.scrubberMinute);
  const selectedZone = useUiStore((s) => s.selectedZone);
  const activeCrewId = useUiStore((s) => s.activeCrewId);

  const db = useMemo(
    () => options.db ?? getRouteDb(role),
    [options.db, role]
  );

  const hlcRef = useRef<HybridLogicalClock | null>(null);

  const defaultActorId = role === 'HQ' ? HQ_ACTOR_ID : activeCrewId;
  const defaultActorRef = useRef<number>(defaultActorId);
  defaultActorRef.current = defaultActorId;

  const transportRef = useRef<SyncTransportManager | null>(null);

  const [dbSnapshot, setDbSnapshot] = useState<{
    readonly instance: AdministrativeInstance;
    readonly events: readonly BreakerEvent[];
    readonly outboxEvents: readonly BreakerEvent[];
  }>({
    instance: WARSAW_MCZK_INSTANCE,
    events: [],
    outboxEvents: [],
  });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshFromDb = useCallback(async () => {
    const [nextInstance, nextEvents, nextOutbox] = await Promise.all([
      getActiveInstance(db),
      getAllEvents(db),
      getUnsyncedPackets(db),
    ]);
    if (!mountedRef.current) return;
    setDbSnapshot({
      instance: nextInstance,
      events: nextEvents,
      outboxEvents: nextOutbox.events,
    });
  }, [db]);

  const ingestEvents = useCallback(
    async (
      input: ReadonlyArray<Uint8Array | BreakerEvent>,
      via: TransportChannel = 'LOCAL_ORIGIN',
      appendOpts?: { readonly enqueueOutbox?: boolean }
    ): Promise<AppendResult> => {
      const result = await appendEvents(
        input,
        { via, enqueueOutbox: appendOpts?.enqueueOutbox },
        db
      );

      const nowMs = Date.now();
      for (const ev of result.inserted) {
        hlcRef.current = observeHlc(
          hlcRef.current,
          ev.hlc,
          nowMs,
          defaultActorRef.current
        );
      }

      const shouldFlush =
        appendOpts?.enqueueOutbox ?? via === 'LOCAL_ORIGIN';
      if (shouldFlush && result.inserted.length > 0 && transportRef.current) {
        await transportRef.current.flush();
      }

      await refreshFromDb();
      return result;
    },
    [db, refreshFromDb]
  );

  // Create or adopt the transport manager.
  const ownTransport = useMemo(() => {
    if (options.transport) return null;
    return createSyncTransport({
      db,
      role,
      relayUrl: options.relayUrl ?? null,
      simulatedOffline: options.simulatedOffline ?? false,
      ingest: (frames, via) =>
        ingestEvents([frames], via, { enqueueOutbox: false }),
    });
  }, [
    options.transport,
    db,
    role,
    options.relayUrl,
    options.simulatedOffline,
    ingestEvents,
  ]);

  const transport = options.transport ?? ownTransport!;
  transportRef.current = transport;

  useEffect(() => {
    void refreshFromDb();
    const unsub = transport.subscribe(() => {
      void refreshFromDb();
    });
    if (ownTransport) {
      void ownTransport.start();
    }
    return () => {
      unsub();
      if (ownTransport) {
        ownTransport.stop();
      }
    };
  }, [ownTransport, transport, refreshFromDb]);

  const telemetry = useSyncExternalStore(
    transport.subscribe,
    transport.getSnapshot,
    transport.getSnapshot
  );

  const { instance, events, outboxEvents } = dbSnapshot;

  // Pure synchronous derivation
  const derived = useMemo(
    () =>
      deriveBreakerState({
        instance,
        events,
        assets,
        scrubberMinute,
        zoneFilter: selectedZone,
        horizonMinutes,
      }),
    [instance, events, assets, scrubberMinute, selectedZone, horizonMinutes]
  );

  // Keep latest derived state & instance in refs so callbacks stay referentially stable.
  const instanceRef = useRef(instance);
  instanceRef.current = instance;
  const reconciledRef = useRef(derived.reconciledStates);
  reconciledRef.current = derived.reconciledStates;

  const nextHlc = useCallback((actorId: number): HybridLogicalClock => {
    const next = tickHlc(hlcRef.current, Date.now(), actorId);
    hlcRef.current = next;
    return next;
  }, []);

  const reportNodeStatus = useCallback(
    async (params: ReportNodeStatusParams): Promise<BreakerEvent> => {
      const node = instanceRef.current.nodes.find((n) => n.id === params.nodeId);
      if (!node) {
        throw new Error(`Unknown infrastructure node: "${params.nodeId}"`);
      }
      const actorId = params.actorId ?? defaultActorRef.current;
      const parentHash =
        reconciledRef.current[node.id]?.latestHeadHash ?? 0;
      const encoded = createFieldEvent({
        nodeNumericId: node.numericId,
        status: params.status,
        requestedResource: params.requestedResource ?? 'NONE',
        bufferMinutes: params.bufferMinutes,
        parentHash,
        hlc: nextHlc(actorId),
      });
      await ingestEvents([encoded.bytes], 'LOCAL_ORIGIN');
      return encoded.event;
    },
    [ingestEvents, nextHlc]
  );

  const requestResource = useCallback(
    async (params: RequestResourceParams): Promise<BreakerEvent> => {
      const node = instanceRef.current.nodes.find((n) => n.id === params.nodeId);
      if (!node) {
        throw new Error(`Unknown infrastructure node: "${params.nodeId}"`);
      }
      const current = reconciledRef.current[node.id];
      const actorId = params.actorId ?? defaultActorRef.current;
      const encoded = createFieldEvent({
        eventType: 'RESOURCE_REQUEST',
        nodeNumericId: node.numericId,
        status: params.status ?? current?.effectiveStatus ?? 'CRITICAL',
        requestedResource: params.resource,
        bufferMinutes:
          params.bufferMinutes ?? current?.overriddenBufferMinutes ?? 0,
        parentHash: current?.latestHeadHash ?? 0,
        hlc: nextHlc(actorId),
      });
      await ingestEvents([encoded.bytes], 'LOCAL_ORIGIN');
      return encoded.event;
    },
    [ingestEvents, nextHlc]
  );

  const dispatchPlan = useCallback(
    async (
      plan: InterventionPlan,
      actorId: number = HQ_ACTOR_ID
    ): Promise<readonly BreakerEvent[]> => {
      const nodeById = new Map(
        instanceRef.current.nodes.map((n) => [n.id, n])
      );
      const assetById = new Map(assets.map((a) => [a.id, a]));
      const frames: Uint8Array[] = [];
      const emitted: BreakerEvent[] = [];

      for (const placement of plan.placements) {
        const node = nodeById.get(placement.targetNodeId);
        const asset = assetById.get(placement.assetId);
        if (!node || !asset) continue;

        const encoded = createFieldEvent({
          eventType: 'DISPATCH_INTERVENTION',
          nodeNumericId: node.numericId,
          status: reconciledRef.current[node.id]?.effectiveStatus ?? 'BACKUP',
          requestedResource: 'NONE',
          bufferMinutes: placement.addedBufferMinutes,
          parentHash: 0,
          hlc: nextHlc(actorId),
          payloadMeta: encodeDispatchMeta(
            asset.numericAssetId,
            placement.etaMinutes
          ),
        });
        frames.push(encoded.bytes);
        emitted.push(encoded.event);
      }

      if (frames.length > 0) {
        await ingestEvents(frames, 'LOCAL_ORIGIN');
      }
      return emitted;
    },
    [assets, ingestEvents, nextHlc]
  );

  const resolveConflict = useCallback(
    async (
      nodeId: string,
      chosenEventId: string,
      actorId: number = HQ_ACTOR_ID
    ): Promise<readonly BreakerEvent[]> => {
      const dispute = reconciledRef.current[nodeId]?.dispute;
      if (!dispute) {
        throw new Error(`Node "${nodeId}" has no active CRDT dispute to resolve`);
      }
      const chain = createConflictResolveEvent({
        dispute,
        chosenEventId,
        hlc: nextHlc(actorId),
      });
      const last = chain[chain.length - 1];
      if (last) {
        hlcRef.current = last.event.hlc;
      }
      await ingestEvents(
        chain.map((c) => c.bytes),
        'LOCAL_ORIGIN'
      );
      return chain.map((c) => c.event);
    },
    [ingestEvents, nextHlc]
  );

  const ingestQrPayload = useCallback(
    async (rawQrPayload: string): Promise<IngestQrResult> => {
      const parsed = parseQrPayload(rawQrPayload);
      if (!parsed.ok) return parsed;
      const appendResult = await ingestEvents(parsed.events, 'QR_AIRGAP', {
        enqueueOutbox: false,
      });
      return {
        ok: true,
        events: parsed.events,
        byteLength: parsed.byteLength,
        appendResult,
      };
    },
    [ingestEvents]
  );

  const ingestRadioCode = useCallback(
    async (
      rawCode: string,
      actorId: number = RADIO_OPERATOR_ACTOR_ID
    ): Promise<IngestRadioResult> => {
      // NOTES §1.2: keep parseRadioCode's parentHash: 0 so Act II radio reports conflict with Patrol #103
      const parsed = parseRadioCode(rawCode, {
        actorId,
        nodes: instanceRef.current.nodes,
      });
      if (!parsed.ok) return parsed;
      const appendResult = await ingestEvents(
        [parsed.event],
        'RADIO_VOICE_CODE',
        { enqueueOutbox: false }
      );
      return {
        ok: true,
        event: parsed.event,
        code: parsed.code,
        appendResult,
      };
    },
    [ingestEvents]
  );

  const setSimulatedOffline = useCallback(
    (offline: boolean) => {
      transport.setSimulatedOffline(offline);
    },
    [transport]
  );

  const trigger2gBlip = useCallback(
    (durationMs?: number) => transport.triggerTwoSecond2gBlip(durationMs),
    [transport]
  );

  const resetDemo = useCallback(async () => {
    hlcRef.current = null;
    // If caller injected a custom DB (e.g. unit test), reset that DB; otherwise wipe both route DBs.
    const dbs = options.db ? [options.db] : undefined;
    const res = await transport.resetDemo(dbs);
    useUiStore.getState().resetUi();
    await refreshFromDb();
    return res;
  }, [options.db, transport, refreshFromDb]);

  const importTopologyJson = useCallback(
    async (rawJson: string): Promise<TopologyParseResult> => {
      const result = await importCustomTopologyJson(rawJson, db);
      if (result.ok) {
        // NOTES §6.2: wipe stale events so old nodeNumericIds cannot collide with new topology
        hlcRef.current = null;
        await resetDemoEvents(db);
        await refreshFromDb();
      }
      return result;
    },
    [db, refreshFromDb]
  );

  const actions = useMemo<BreakerSyncActions>(
    () => ({
      ingestEvents,
      reportNodeStatus,
      requestResource,
      dispatchPlan,
      resolveConflict,
      ingestQrPayload,
      ingestRadioCode,
      setSimulatedOffline,
      trigger2gBlip,
      resetDemo,
      importTopologyJson,
    }),
    [
      ingestEvents,
      reportNodeStatus,
      requestResource,
      dispatchPlan,
      resolveConflict,
      ingestQrPayload,
      ingestRadioCode,
      setSimulatedOffline,
      trigger2gBlip,
      resetDemo,
      importTopologyJson,
    ]
  );

  return {
    instance,
    events,
    outboxEvents,
    telemetry,
    ...derived,
    actions,
  };
}
