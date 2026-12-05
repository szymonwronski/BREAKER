/**
 * BREAKER — Dexie + transports implementation of `BreakerSync` (T10, moved behind the T10a seam)
 * Owner: Agent 2 (Sync/CRDT — Claude Design Seam)
 *
 * Per-route IndexedDB event log and outbox, Safety-First CRDT, engine derivation
 * (`breakerCore.ts`) and multi-transport sync. Screens never import this file: they call
 * `useBreakerSync()`.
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
  type EmergencyAsset,
  type HybridLogicalClock,
  type InterventionPlan,
  type TransportChannel,
} from '../../contracts/index.ts';
import { useUiStore } from '../store/useUiStore.ts';
import {
  DEFAULT_HORIZON_MINUTES,
  HQ_ACTOR_ID,
  RADIO_OPERATOR_ACTOR_ID,
  buildDispatchEvents,
  buildReportEvent,
  buildRequestEvent,
  buildResolveEvents,
  deriveBreakerState,
  findNode,
  parseTopologyJson,
} from './breakerCore.ts';
import type {
  BreakerRole,
  BreakerSync,
  BreakerSyncActions,
  BreakerSyncImplementation,
  IngestQrResult,
  IngestRadioResult,
  ReportNodeStatusParams,
  RequestResourceParams,
} from './breakerSync.types.ts';
import { observeHlc, tickHlc } from './crdt.ts';
import {
  BreakerDexieDb,
  appendEvents,
  getActiveInstance,
  getAllEvents,
  getUnsyncedPackets,
  importCustomTopologyJson,
  markSynced,
  resetDemoEvents,
  type AppendResult,
  type TopologyParseResult,
} from './db.ts';
import { parseQrPayload, parseRadioCode } from './qr.ts';
import {
  createSyncTransport,
  openRouteDb,
  type RouteName,
  type SyncTransportManager,
} from './transport.ts';

/* ============================================================================
 * Per-route Dexie DB cache (NOTES §6.1: /hq and /field never share IndexedDB)
 * ========================================================================== */

const routeDbCache = new Map<RouteName, BreakerDexieDb>();

export function getRouteDb(role: BreakerRole): BreakerDexieDb {
  const route: RouteName = role === 'HQ' ? 'hq' : 'field';
  let db = routeDbCache.get(route);
  if (!db) {
    db = openRouteDb(route);
    routeDbCache.set(route, db);
  }
  return db;
}

/* ============================================================================
 * React Hook
 * ========================================================================== */

export interface DexieBreakerSyncOptions {
  readonly role?: BreakerRole;
  readonly db?: BreakerDexieDb;
  readonly transport?: SyncTransportManager;
  readonly relayUrl?: string | null;
  readonly simulatedOffline?: boolean;
  readonly assets?: readonly EmergencyAsset[];
  readonly horizonMinutes?: number;
}

export function useDexieBreakerSync(
  options: DexieBreakerSyncOptions = {}
): BreakerSync {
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
    // After a reload the clock is empty: seed it so new local events sort after the stored log.
    const latest = nextEvents[nextEvents.length - 1];
    if (hlcRef.current === null && latest) {
      hlcRef.current = observeHlc(null, latest.hlc, Date.now(), defaultActorRef.current);
    }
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
      const node = findNode(instanceRef.current, params.nodeId);
      const actorId = params.actorId ?? defaultActorRef.current;
      const encoded = buildReportEvent(params, node, reconciledRef.current, nextHlc(actorId));
      await ingestEvents([encoded.bytes], 'LOCAL_ORIGIN');
      return encoded.event;
    },
    [ingestEvents, nextHlc]
  );

  const requestResource = useCallback(
    async (params: RequestResourceParams): Promise<BreakerEvent> => {
      const node = findNode(instanceRef.current, params.nodeId);
      const actorId = params.actorId ?? defaultActorRef.current;
      const encoded = buildRequestEvent(params, node, reconciledRef.current, nextHlc(actorId));
      await ingestEvents([encoded.bytes], 'LOCAL_ORIGIN');
      return encoded.event;
    },
    [ingestEvents, nextHlc]
  );

  // A double click arrives before the first dispatch is stored; it must share that dispatch.
  const dispatchingRef = useRef<{ plan: InterventionPlan; done: Promise<readonly BreakerEvent[]> } | null>(null);

  const dispatchPlan = useCallback(
    (
      plan: InterventionPlan,
      actorId: number = HQ_ACTOR_ID
    ): Promise<readonly BreakerEvent[]> => {
      if (dispatchingRef.current?.plan === plan) return dispatchingRef.current.done;
      const done = (async () => {
        const encoded = buildDispatchEvents({
          plan,
          instance: instanceRef.current,
          reconciledStates: reconciledRef.current,
          assets,
          nextHlc: () => nextHlc(actorId),
        });
        if (encoded.length > 0) {
          await ingestEvents(encoded.map((e) => e.bytes), 'LOCAL_ORIGIN');
        }
        return encoded.map((e) => e.event);
      })().finally(() => {
        dispatchingRef.current = null;
      });
      dispatchingRef.current = { plan, done };
      return done;
    },
    [assets, ingestEvents, nextHlc]
  );

  const resolveConflict = useCallback(
    async (
      nodeId: string,
      chosenEventId: string,
      actorId: number = HQ_ACTOR_ID
    ): Promise<readonly BreakerEvent[]> => {
      const chain = buildResolveEvents(reconciledRef.current, nodeId, chosenEventId, nextHlc(actorId));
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

  const markOutboxSynced = useCallback(async () => {
    await transport.whenIdle(); // let a flush or acknowledgement in progress finish first
    const { eventIds } = await getUnsyncedPackets(db);
    const cleared = await markSynced(eventIds, db);
    // `flush` re-reads the outbox, which refreshes the `N × 28 B` counters in telemetry.
    await transport.flush();
    await refreshFromDb();
    return cleared;
  }, [db, transport, refreshFromDb]);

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
      validateTopologyJson: parseTopologyJson,
      markOutboxSynced,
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
      markOutboxSynced,
    ]
  );

  return useMemo(
    () => ({ instance, events, outboxEvents, telemetry, ...derived, actions }),
    [instance, events, outboxEvents, telemetry, derived, actions]
  );
}

export function createDexieBreakerSync(options: DexieBreakerSyncOptions = {}): BreakerSyncImplementation {
  return { kind: 'dexie', useSync: () => useDexieBreakerSync(options) };
}
