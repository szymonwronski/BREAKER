/**
 * BREAKER — Dexie + transports implementation of `BreakerSync` (T10b)
 * Owner: Agent 2 (Sync/CRDT — Claude Design Seam)
 *
 * Per-route IndexedDB event log and outbox (`breaker-hq` vs `breaker-field`),
 * Safety-First CRDT, engine derivation (`breakerCore.ts`), air-gap QR/VHF
 * helpers (`qr.ts`), and multi-transport sync (`transport.ts`).
 * Screens never import this file: they call `useBreakerSync()`.
 */

import type { DexieOptions } from 'dexie';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_EMERGENCY_ASSETS,
  PACKET_BYTE_LENGTH,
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
  findSupersedableOutboxDrafts,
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
  SyncTelemetry,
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
  replaceOutboxDraftEvents,
  resetDemoEvents,
  type AppendResult,
  type TopologyParseResult,
} from './db.ts';
import { parseQrPayload, parseRadioCode } from './qr.ts';
import {
  createSyncTransport,
  openRouteDb,
  type BroadcastChannelLike,
  type RouteName,
  type SyncTransportManager,
  type WebSocketLike,
} from './transport.ts';

/* ============================================================================
 * Per-route Dexie DB cache (NOTES §6.1: /hq and /field never share IndexedDB)
 * ========================================================================== */

const routeDbCache = new Map<RouteName, BreakerDexieDb>();

export function roleToRoute(role: BreakerRole): RouteName {
  return role === 'HQ' ? 'hq' : 'field';
}

export function getRouteDb(role: BreakerRole): BreakerDexieDb {
  const route = roleToRoute(role);
  let db = routeDbCache.get(route);
  if (!db) {
    db = openRouteDb(route);
    routeDbCache.set(route, db);
  }
  return db;
}

/* ============================================================================
 * Air-gap / direct remote telemetry overlay
 * ========================================================================== */

interface DirectRemoteTelemetry {
  readonly lastSyncedByteCount: number;
  readonly lastTransportUsed: TransportChannel | null;
  readonly lastSyncAtMs: number | null;
  readonly totalReceivedBytes: number;
  readonly seq: number;
}

const EMPTY_DIRECT_TELEMETRY: DirectRemoteTelemetry = {
  lastSyncedByteCount: 0,
  lastTransportUsed: null,
  lastSyncAtMs: null,
  totalReceivedBytes: 0,
  seq: 0,
};

function mergeTelemetry(
  base: SyncTelemetry,
  transportSeq: number,
  direct: DirectRemoteTelemetry
): SyncTelemetry {
  if (direct.totalReceivedBytes === 0 && direct.seq === 0) {
    return base;
  }
  const directIsLatest = direct.seq > transportSeq && direct.lastTransportUsed !== null;
  return {
    ...base,
    lastSyncedByteCount: directIsLatest
      ? direct.lastSyncedByteCount
      : base.lastSyncedByteCount,
    lastTransportUsed: directIsLatest
      ? direct.lastTransportUsed
      : base.lastTransportUsed,
    lastSyncAtMs: directIsLatest ? direct.lastSyncAtMs : base.lastSyncAtMs,
    totalReceivedBytes: base.totalReceivedBytes + direct.totalReceivedBytes,
  };
}

/* ============================================================================
 * React Hook
 * ========================================================================== */

export interface DexieBreakerSyncOptions {
  readonly role?: BreakerRole;
  readonly db?: BreakerDexieDb;
  /** Custom IndexedDB factory/key-range (used to isolate route DBs in tests). */
  readonly dbOptions?: DexieOptions;
  readonly transport?: SyncTransportManager;
  readonly relayUrl?: string | null;
  readonly simulatedOffline?: boolean;
  readonly channelName?: string;
  readonly createBroadcastChannel?: ((name: string) => BroadcastChannelLike) | null;
  readonly createWebSocket?: (url: string) => WebSocketLike;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly assets?: readonly EmergencyAsset[];
  readonly horizonMinutes?: number;
}

interface ManagedTransportEntry {
  instance: SyncTransportManager;
  stopped: boolean;
}

export function useDexieBreakerSync(
  options: DexieBreakerSyncOptions = {}
): BreakerSync {
  const role = options.role ?? 'HQ';
  const assets = options.assets ?? DEFAULT_EMERGENCY_ASSETS;
  const horizonMinutes = options.horizonMinutes ?? DEFAULT_HORIZON_MINUTES;
  const now = options.now ?? Date.now;

  const scrubberMinute = useUiStore((s) => s.scrubberMinute);
  const selectedZone = useUiStore((s) => s.selectedZone);
  const activeCrewId = useUiStore((s) => s.activeCrewId);

  // When custom `dbOptions` are given (and no explicit `db`), open a dedicated per-route handle.
  const ownedCustomDb = useMemo(() => {
    if (options.db || !options.dbOptions) return null;
    return openRouteDb(roleToRoute(role), options.dbOptions);
  }, [options.db, options.dbOptions, role]);

  useEffect(() => {
    return () => {
      ownedCustomDb?.close();
    };
  }, [ownedCustomDb]);

  const db = useMemo(
    () => options.db ?? ownedCustomDb ?? getRouteDb(role),
    [options.db, ownedCustomDb, role]
  );

  const hlcRef = useRef<HybridLogicalClock | null>(null);

  const defaultActorId = role === 'HQ' ? HQ_ACTOR_ID : activeCrewId;
  const defaultActorRef = useRef<number>(defaultActorId);
  defaultActorRef.current = defaultActorId;

  const nowRef = useRef(now);
  nowRef.current = now;

  const transportRef = useRef<SyncTransportManager | null>(null);
  const syncSeqRef = useRef(0);
  const transportBytesRef = useRef<{ sent: number; received: number; seq: number }>({
    sent: 0,
    received: 0,
    seq: 0,
  });

  const [directTelemetry, setDirectTelemetry] = useState<DirectRemoteTelemetry>(
    EMPTY_DIRECT_TELEMETRY
  );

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

    const latest = nextEvents[nextEvents.length - 1];
    if (nextEvents.length === 0) {
      // Cross-tab RESET emptied the log: clear drifted HLC and air-gap telemetry too.
      hlcRef.current = null;
      if (transportRef.current?.getSnapshot().lastSyncAtMs === null) {
        setDirectTelemetry((prev) =>
          prev.seq === 0 && prev.totalReceivedBytes === 0
            ? prev
            : EMPTY_DIRECT_TELEMETRY
        );
      }
    } else if (hlcRef.current === null && latest) {
      // After a reload the clock is empty: seed it so new local events sort after the stored log.
      hlcRef.current = observeHlc(
        null,
        latest.hlc,
        nowRef.current(),
        defaultActorRef.current
      );
    }

    setDbSnapshot({
      instance: nextInstance,
      events: nextEvents,
      outboxEvents: nextOutbox.events,
    });
  }, [db]);

  const ingestInternal = useCallback(
    async (
      input: ReadonlyArray<Uint8Array | BreakerEvent>,
      via: TransportChannel = 'LOCAL_ORIGIN',
      appendOpts?: {
        readonly enqueueOutbox?: boolean;
        readonly fromTransport?: boolean;
      }
    ): Promise<AppendResult> => {
      const nowMs = nowRef.current();
      const result = await appendEvents(
        input,
        { via, enqueueOutbox: appendOpts?.enqueueOutbox, nowMs },
        db
      );

      for (const ev of result.inserted) {
        hlcRef.current = observeHlc(
          hlcRef.current,
          ev.hlc,
          nowMs,
          defaultActorRef.current
        );
      }

      // Direct non-local ingests (QR_AIRGAP, RADIO_VOICE_CODE, etc.) update telemetry just like memoryBreakerSync.
      if (
        !appendOpts?.fromTransport &&
        via !== 'LOCAL_ORIGIN' &&
        result.inserted.length > 0
      ) {
        const receivedBytes = result.inserted.length * PACKET_BYTE_LENGTH;
        const seq = ++syncSeqRef.current;
        if (mountedRef.current) {
          setDirectTelemetry((prev) => ({
            lastSyncedByteCount: receivedBytes,
            lastTransportUsed: via,
            lastSyncAtMs: nowMs,
            totalReceivedBytes: prev.totalReceivedBytes + receivedBytes,
            seq,
          }));
        }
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

  const ingestEvents: BreakerSyncActions['ingestEvents'] = useCallback(
    (input, via = 'LOCAL_ORIGIN', appendOpts) =>
      ingestInternal(input, via, { enqueueOutbox: appendOpts?.enqueueOutbox }),
    [ingestInternal]
  );

  const buildOwnTransport = useCallback((): SyncTransportManager => {
    return createSyncTransport({
      db,
      role,
      relayUrl: options.relayUrl ?? null,
      simulatedOffline: options.simulatedOffline ?? false,
      channelName: options.channelName,
      createBroadcastChannel: options.createBroadcastChannel,
      createWebSocket: options.createWebSocket,
      fetch: options.fetch,
      now: options.now,
      ingest: (frames, via) =>
        ingestInternal([frames], via, {
          enqueueOutbox: false,
          fromTransport: true,
        }),
    });
  }, [
    db,
    role,
    options.relayUrl,
    options.simulatedOffline,
    options.channelName,
    options.createBroadcastChannel,
    options.createWebSocket,
    options.fetch,
    options.now,
    ingestInternal,
  ]);

  // StrictMode-safe managed transport: if an earlier effect cleanup stopped the instance,
  // the remount creates a fresh one instead of racing `start()` against a pending `stop()`.
  const managedRef = useRef<{
    factory: () => SyncTransportManager;
    entry: ManagedTransportEntry;
  } | null>(null);

  if (!options.transport) {
    if (
      managedRef.current === null ||
      managedRef.current.factory !== buildOwnTransport ||
      managedRef.current.entry.stopped
    ) {
      managedRef.current = {
        factory: buildOwnTransport,
        entry: { instance: buildOwnTransport(), stopped: false },
      };
    }
  }

  const initialTransport = options.transport ?? managedRef.current!.entry.instance;
  transportRef.current = initialTransport;

  const [baseTelemetry, setBaseTelemetry] = useState<SyncTelemetry>(() =>
    initialTransport.getSnapshot()
  );

  useEffect(() => {
    let activeTransport: SyncTransportManager;
    let managedEntry: ManagedTransportEntry | null = null;

    if (options.transport) {
      activeTransport = options.transport;
    } else {
      if (
        managedRef.current === null ||
        managedRef.current.factory !== buildOwnTransport ||
        managedRef.current.entry.stopped
      ) {
        managedRef.current = {
          factory: buildOwnTransport,
          entry: { instance: buildOwnTransport(), stopped: false },
        };
      }
      managedEntry = managedRef.current.entry;
      activeTransport = managedEntry.instance;
    }

    transportRef.current = activeTransport;

    const syncTelemetryFromTransport = () => {
      const snap = activeTransport.getSnapshot();
      const prev = transportBytesRef.current;
      if (snap.totalSentBytes === 0 && snap.totalReceivedBytes === 0 && snap.lastSyncAtMs === null) {
        transportBytesRef.current = { sent: 0, received: 0, seq: 0 };
      } else if (
        snap.totalSentBytes > prev.sent ||
        snap.totalReceivedBytes > prev.received
      ) {
        transportBytesRef.current = {
          sent: snap.totalSentBytes,
          received: snap.totalReceivedBytes,
          seq: ++syncSeqRef.current,
        };
      }
      if (mountedRef.current) {
        setBaseTelemetry(snap);
      }
    };

    syncTelemetryFromTransport();
    void refreshFromDb();

    const unsub = activeTransport.subscribe(() => {
      syncTelemetryFromTransport();
      void refreshFromDb();
    });

    if (managedEntry !== null) {
      void activeTransport.start();
    }

    return () => {
      unsub();
      if (managedEntry !== null) {
        managedEntry.stopped = true;
        activeTransport.stop();
      }
    };
  }, [options.transport, buildOwnTransport, refreshFromDb]);

  const telemetry = useMemo(
    () =>
      mergeTelemetry(
        baseTelemetry,
        transportBytesRef.current.seq,
        directTelemetry
      ),
    [baseTelemetry, directTelemetry]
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
    const next = tickHlc(hlcRef.current, nowRef.current(), actorId);
    hlcRef.current = next;
    return next;
  }, []);

  const reportNodeStatus = useCallback(
    async (params: ReportNodeStatusParams): Promise<BreakerEvent> => {
      const node = findNode(instanceRef.current, params.nodeId);
      const actorId = params.actorId ?? defaultActorRef.current;
      let superseded: readonly string[] | null = null;
      let parentHashOverride: number | undefined;
      if (params.coalesceOutboxDraft) {
        const [allEvs, unsynced] = await Promise.all([getAllEvents(db), getUnsyncedPackets(db)]);
        const draft = findSupersedableOutboxDrafts(
          allEvs,
          new Set(unsynced.eventIds),
          node.numericId,
          actorId
        );
        if (draft) {
          superseded = draft.supersededIds;
          parentHashOverride = draft.baseParentHash;
        }
      }
      const encoded = buildReportEvent(
        params,
        node,
        reconciledRef.current,
        nextHlc(actorId),
        parentHashOverride
      );
      if (superseded) {
        await replaceOutboxDraftEvents(
          superseded,
          [encoded.bytes],
          { via: 'LOCAL_ORIGIN', enqueueOutbox: true, nowMs: nowRef.current() },
          db
        );
        if (transportRef.current) await transportRef.current.flush();
        await refreshFromDb();
      } else {
        await ingestInternal([encoded.bytes], 'LOCAL_ORIGIN');
      }
      return encoded.event;
    },
    [db, ingestInternal, nextHlc, refreshFromDb]
  );

  const requestResource = useCallback(
    async (params: RequestResourceParams): Promise<BreakerEvent> => {
      const node = findNode(instanceRef.current, params.nodeId);
      const actorId = params.actorId ?? defaultActorRef.current;
      let superseded: readonly string[] | null = null;
      let parentHashOverride: number | undefined;
      if (params.coalesceOutboxDraft) {
        const [allEvs, unsynced] = await Promise.all([getAllEvents(db), getUnsyncedPackets(db)]);
        const draft = findSupersedableOutboxDrafts(
          allEvs,
          new Set(unsynced.eventIds),
          node.numericId,
          actorId
        );
        if (draft) {
          superseded = draft.supersededIds;
          parentHashOverride = draft.baseParentHash;
        }
      }
      const encoded = buildRequestEvent(
        params,
        node,
        reconciledRef.current,
        nextHlc(actorId),
        parentHashOverride
      );
      if (superseded) {
        await replaceOutboxDraftEvents(
          superseded,
          [encoded.bytes],
          { via: 'LOCAL_ORIGIN', enqueueOutbox: true, nowMs: nowRef.current() },
          db
        );
        if (transportRef.current) await transportRef.current.flush();
        await refreshFromDb();
      } else {
        await ingestInternal([encoded.bytes], 'LOCAL_ORIGIN');
      }
      return encoded.event;
    },
    [db, ingestInternal, nextHlc, refreshFromDb]
  );

  // A double click arrives before the first dispatch is stored; it must share that dispatch.
  const dispatchingRef = useRef<{
    plan: InterventionPlan;
    done: Promise<readonly BreakerEvent[]>;
  } | null>(null);

  const dispatchPlan = useCallback(
    (
      plan: InterventionPlan,
      actorId: number = HQ_ACTOR_ID
    ): Promise<readonly BreakerEvent[]> => {
      if (dispatchingRef.current?.plan === plan) {
        return dispatchingRef.current.done;
      }
      const done = (async () => {
        const encoded = buildDispatchEvents({
          plan,
          instance: instanceRef.current,
          reconciledStates: reconciledRef.current,
          assets,
          nextHlc: () => nextHlc(actorId),
        });
        if (encoded.length > 0) {
          await ingestInternal(
            encoded.map((e) => e.bytes),
            'LOCAL_ORIGIN'
          );
        }
        return encoded.map((e) => e.event);
      })().finally(() => {
        dispatchingRef.current = null;
      });
      dispatchingRef.current = { plan, done };
      return done;
    },
    [assets, ingestInternal, nextHlc]
  );

  const resolveConflict = useCallback(
    async (
      nodeId: string,
      chosenEventId: string,
      actorId: number = HQ_ACTOR_ID
    ): Promise<readonly BreakerEvent[]> => {
      const chain = buildResolveEvents(
        reconciledRef.current,
        nodeId,
        chosenEventId,
        nextHlc(actorId)
      );
      const last = chain[chain.length - 1];
      if (last) {
        hlcRef.current = last.event.hlc;
      }
      await ingestInternal(
        chain.map((c) => c.bytes),
        'LOCAL_ORIGIN'
      );
      return chain.map((c) => c.event);
    },
    [ingestInternal, nextHlc]
  );

  const ingestQrPayload = useCallback(
    async (rawQrPayload: string): Promise<IngestQrResult> => {
      const parsed = parseQrPayload(rawQrPayload);
      if (!parsed.ok) return parsed;
      const appendResult = await ingestInternal(parsed.events, 'QR_AIRGAP', {
        enqueueOutbox: false,
      });
      return {
        ok: true,
        events: parsed.events,
        byteLength: parsed.byteLength,
        appendResult,
      };
    },
    [ingestInternal]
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
        nowMs: nowRef.current(),
      });
      if (!parsed.ok) return parsed;
      const appendResult = await ingestInternal(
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
    [ingestInternal]
  );

  const setSimulatedOffline = useCallback((offline: boolean) => {
    transportRef.current?.setSimulatedOffline(offline);
  }, []);

  const trigger2gBlip = useCallback((durationMs?: number) => {
    const active = transportRef.current;
    if (!active) {
      return Promise.resolve({ sentBytes: 0, receivedBytes: 0, transportsUsed: [] });
    }
    return active.triggerTwoSecond2gBlip(durationMs);
  }, []);

  const resetDemo = useCallback(async () => {
    hlcRef.current = null;
    transportBytesRef.current = { sent: 0, received: 0, seq: 0 };
    if (mountedRef.current) {
      setDirectTelemetry(EMPTY_DIRECT_TELEMETRY);
    }

    const active = transportRef.current;
    let res = { relayReset: false };

    if (active) {
      if (options.db) {
        res = await active.resetDemo([options.db]);
      } else if (options.dbOptions) {
        // Custom IDBFactory (NOTES §6.1 in multi-route tests): wipe both breaker-hq and breaker-field.
        const otherRoute: RouteName = role === 'HQ' ? 'field' : 'hq';
        const siblingDb = openRouteDb(otherRoute, options.dbOptions);
        try {
          res = await active.resetDemo([db, siblingDb]);
        } finally {
          siblingDb.close();
        }
      } else {
        res = await active.resetDemo();
      }
    } else {
      await resetDemoEvents(db);
    }

    useUiStore.getState().resetUi();
    await refreshFromDb();
    return res;
  }, [options.db, options.dbOptions, role, db, refreshFromDb]);

  const importTopologyJson = useCallback(
    async (rawJson: string): Promise<TopologyParseResult> => {
      const result = await importCustomTopologyJson(rawJson, db);
      if (result.ok) {
        // NOTES §6.2: wipe stale events so old nodeNumericIds cannot collide with new topology
        hlcRef.current = null;
        if (mountedRef.current) {
          setDirectTelemetry(EMPTY_DIRECT_TELEMETRY);
        }
        await resetDemoEvents(db);
        // Refresh transport outbox counters (outboxEventCount -> 0, outboxByteLength -> 0)
        if (transportRef.current) {
          await transportRef.current.flush();
        }
        await refreshFromDb();
      }
      return result;
    },
    [db, refreshFromDb]
  );

  const markOutboxSynced = useCallback(async () => {
    const active = transportRef.current;
    if (active) {
      await active.whenIdle(); // let a flush or acknowledgement in progress finish first
    }
    const { eventIds } = await getUnsyncedPackets(db);
    const cleared = await markSynced(eventIds, db);
    // `flush` re-reads the outbox, which refreshes the `N × 28 B` counters in telemetry.
    if (active) {
      await active.flush();
    }
    await refreshFromDb();
    return cleared;
  }, [db, refreshFromDb]);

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

export function createDexieBreakerSync(
  options: DexieBreakerSyncOptions = {}
): BreakerSyncImplementation {
  return { kind: 'dexie', useSync: () => useDexieBreakerSync(options) };
}
