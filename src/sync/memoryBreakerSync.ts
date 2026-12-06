/**
 * BREAKER — In-memory `BreakerSync`: the same engines and the same single `ingestEvents` funnel, with
 * no database and no transport. Serves `?mem=1`, the `?step=` demo scenarios and UI tests.
 *
 * "Online" (not simulated offline, or inside a 2G blip) means a local event counts as delivered at
 * once; otherwise it waits in the outbox. The Dexie implementation differs here: it keeps an event
 * queued until a real peer acknowledges it, so its byte badge only moves when another tab or the relay
 * is listening.
 */

import { useMemo, useSyncExternalStore } from 'react'
import {
  DEFAULT_EMERGENCY_ASSETS,
  PACKET_BYTE_LENGTH,
  WARSAW_MCZK_INSTANCE,
  decodeEventFromBytes,
  encodeEventToBytes,
  type AdministrativeInstance,
  type BreakerEvent,
  type EmergencyAsset,
  type HybridLogicalClock,
  type TransportChannel,
} from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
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
} from './breakerCore.ts'
import type {
  AppendResult,
  BreakerRole,
  BreakerSync,
  BreakerSyncActions,
  BreakerSyncImplementation,
  SyncTelemetry,
} from './breakerSync.types.ts'
import { observeHlc, reconcileEventLog, tickHlc } from './crdt.ts'
import type { RejectedInput } from './db.ts'
import { parseQrPayload, parseRadioCode } from './qr.ts'
import { BLIP_DURATION_MS } from './transport.ts'

/** The log and link state a store starts from (a `?step=` scenario satisfies this). */
export interface MemoryInitialState {
  readonly events: readonly BreakerEvent[]
  readonly outboxEventIds: readonly string[]
  readonly simulatedOffline: boolean
  readonly lastSyncedByteCount: number
  readonly lastTransportUsed: TransportChannel | null
}

export interface MemoryStoreOptions {
  readonly role?: BreakerRole
  readonly initial?: MemoryInitialState
  readonly assets?: readonly EmergencyAsset[]
  readonly now?: () => number
}

export interface MemorySnapshot {
  readonly instance: AdministrativeInstance
  /** In HLC order. */
  readonly events: readonly BreakerEvent[]
  /** Oldest queued first. */
  readonly outboxEventIds: readonly string[]
  readonly telemetry: SyncTelemetry
}

export interface MemoryBreakerStore {
  readonly getSnapshot: () => MemorySnapshot
  readonly subscribe: (listener: () => void) => () => void
  readonly actions: BreakerSyncActions
}

function compareByClock(a: BreakerEvent, b: BreakerEvent): number {
  return (
    a.hlc.wallTimeMs - b.hlc.wallTimeMs ||
    a.hlc.logicalCounter - b.hlc.logicalCounter ||
    (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)
  )
}

/** An event object must survive its own 28-byte round trip (same rule as the database). */
function checkedEvent(claimed: BreakerEvent): BreakerEvent {
  const { bytes, event: encoded } = encodeEventToBytes(claimed)
  const event = decodeEventFromBytes(bytes)
  if (encoded.eventId !== claimed.eventId || encoded.crc32 !== claimed.crc32) {
    throw new Error(`Event ${claimed.eventId} fails its CRC-32 check (recomputed ${encoded.eventId})`)
  }
  if (
    event.eventType !== claimed.eventType ||
    event.status !== claimed.status ||
    event.requestedResource !== claimed.requestedResource ||
    event.nodeNumericId !== claimed.nodeNumericId
  ) {
    throw new Error(`Event ${claimed.eventId} has fields that do not fit the 28-byte wire format`)
  }
  return event
}

function decodeInput(input: ReadonlyArray<Uint8Array | BreakerEvent>) {
  const events: BreakerEvent[] = []
  const rejected: RejectedInput[] = []
  let index = 0
  const attempt = (decode: () => BreakerEvent) => {
    try {
      events.push(decode())
    } catch (err) {
      rejected.push({ index, reason: err instanceof Error ? err.message : String(err) })
    }
    index += 1
  }
  for (const item of input) {
    if (!(item instanceof Uint8Array)) {
      attempt(() => checkedEvent(item))
    } else if (item.byteLength === 0 || item.byteLength % PACKET_BYTE_LENGTH !== 0) {
      attempt(() => {
        throw new Error(`Invalid buffer size ${item.byteLength} B (expected a positive multiple of ${PACKET_BYTE_LENGTH} B)`)
      })
    } else {
      for (let offset = 0; offset < item.byteLength; offset += PACKET_BYTE_LENGTH) {
        attempt(() => decodeEventFromBytes(new Uint8Array(item.subarray(offset, offset + PACKET_BYTE_LENGTH))))
      }
    }
  }
  return { events, rejected }
}

export function createMemoryStore(options: MemoryStoreOptions = {}): MemoryBreakerStore {
  const role = options.role ?? 'HQ'
  const assets = options.assets ?? DEFAULT_EMERGENCY_ASSETS
  const now = options.now ?? Date.now
  const initial = options.initial
  const listeners = new Set<() => void>()

  const defaultActorId = () => (role === 'HQ' ? HQ_ACTOR_ID : useUiStore.getState().activeCrewId)

  const withOutbox = (telemetry: SyncTelemetry, outboxEventIds: readonly string[]): SyncTelemetry => ({
    ...telemetry,
    outboxEventCount: outboxEventIds.length,
    outboxByteLength: outboxEventIds.length * PACKET_BYTE_LENGTH,
  })

  const nominalTelemetry: SyncTelemetry = {
    role,
    clientId: `memory-${role.toLowerCase()}`,
    simulatedOffline: false,
    blipActive: false,
    relayState: 'DISABLED',
    reconnectAttempt: 0,
    // Simulated bus: deliveries are reported as BROADCAST_CHANNEL.
    broadcastEnabled: true,
    outboxEventCount: 0,
    outboxByteLength: 0,
    lastSyncedByteCount: 0,
    lastTransportUsed: null,
    lastSyncAtMs: null,
    totalSentBytes: 0,
    totalReceivedBytes: 0,
    lastError: null,
  }

  const startEvents = [...(initial?.events ?? [])].sort(compareByClock)
  const startOutbox = initial?.outboxEventIds ?? []
  let snapshot: MemorySnapshot = {
    instance: WARSAW_MCZK_INSTANCE,
    events: startEvents,
    outboxEventIds: startOutbox,
    telemetry: withOutbox(
      {
        ...nominalTelemetry,
        simulatedOffline: initial?.simulatedOffline ?? false,
        lastSyncedByteCount: initial?.lastSyncedByteCount ?? 0,
        lastTransportUsed: initial?.lastTransportUsed ?? null,
      },
      startOutbox,
    ),
  }

  // New local events must sort after everything already in the log.
  const clockAfter = (events: readonly BreakerEvent[], from: HybridLogicalClock | null) =>
    events.reduce((clock, event) => observeHlc(clock, event.hlc, now(), defaultActorId()), from)
  let clock: HybridLogicalClock | null = clockAfter(startEvents, null)

  const nextHlc = (actorId: number): HybridLogicalClock => {
    clock = tickHlc(clock, now(), actorId)
    return clock
  }

  function update(patch: Partial<Omit<MemorySnapshot, 'telemetry'>>, telemetry: Partial<SyncTelemetry> = {}) {
    const next = { ...snapshot, ...patch }
    snapshot = { ...next, telemetry: withOutbox({ ...snapshot.telemetry, ...telemetry }, next.outboxEventIds) }
    for (const listener of listeners) listener()
  }

  const isOnline = () => !snapshot.telemetry.simulatedOffline || snapshot.telemetry.blipActive

  /** Delivers the outbox; returns the bytes sent. */
  function flush(): number {
    const bytes = snapshot.outboxEventIds.length * PACKET_BYTE_LENGTH
    if (!isOnline() || bytes === 0) return 0
    update(
      { outboxEventIds: [] },
      {
        lastSyncedByteCount: bytes,
        lastTransportUsed: 'BROADCAST_CHANNEL',
        lastSyncAtMs: now(),
        totalSentBytes: snapshot.telemetry.totalSentBytes + bytes,
      },
    )
    return bytes
  }

  const reconciled = () => reconcileEventLog(snapshot.instance.nodes, snapshot.events, assets)

  const ingestEvents: BreakerSyncActions['ingestEvents'] = async (input, via = 'LOCAL_ORIGIN', appendOptions) => {
    const { events, rejected } = decodeInput(input)
    const known = new Set(snapshot.events.map((e) => e.eventId))
    const inserted: BreakerEvent[] = []
    const duplicateEventIds: string[] = []
    for (const event of events) {
      if (known.has(event.eventId)) duplicateEventIds.push(event.eventId)
      else {
        known.add(event.eventId)
        inserted.push(event)
      }
    }
    const result: AppendResult = { inserted, duplicateEventIds, rejected }
    if (inserted.length === 0) return result

    clock = clockAfter(inserted, clock)
    const enqueue = appendOptions?.enqueueOutbox ?? via === 'LOCAL_ORIGIN'
    const received = inserted.length * PACKET_BYTE_LENGTH
    update(
      {
        events: [...snapshot.events, ...inserted].sort(compareByClock),
        outboxEventIds: enqueue ? [...snapshot.outboxEventIds, ...inserted.map((e) => e.eventId)] : snapshot.outboxEventIds,
      },
      via === 'LOCAL_ORIGIN'
        ? {}
        : {
            lastSyncedByteCount: received,
            lastTransportUsed: via,
            lastSyncAtMs: now(),
            totalReceivedBytes: snapshot.telemetry.totalReceivedBytes + received,
          },
    )
    if (enqueue) flush()
    return result
  }

  const ingestLocal = async (frames: readonly { readonly bytes: Uint8Array }[]) => {
    await ingestEvents(frames.map((f) => f.bytes), 'LOCAL_ORIGIN')
  }

  const replaceDraftLocal = (supersededIds: readonly string[], event: BreakerEvent) => {
    const drop = new Set(supersededIds)
    const remainingEvents = snapshot.events.filter((e) => !drop.has(e.eventId))
    const remainingOutbox = snapshot.outboxEventIds.filter((id) => !drop.has(id))
    clock = clockAfter([event], clock)
    update({
      events: [...remainingEvents, event].sort(compareByClock),
      outboxEventIds: [...remainingOutbox, event.eventId],
    })
    flush()
  }

  const actions: BreakerSyncActions = {
    ingestEvents,

    async reportNodeStatus(params) {
      const node = findNode(snapshot.instance, params.nodeId)
      const actorId = params.actorId ?? defaultActorId()
      const draft = params.coalesceOutboxDraft
        ? findSupersedableOutboxDrafts(snapshot.events, new Set(snapshot.outboxEventIds), node.numericId, actorId)
        : null
      const encoded = buildReportEvent(params, node, reconciled(), nextHlc(actorId), draft?.baseParentHash)
      if (draft) replaceDraftLocal(draft.supersededIds, encoded.event)
      else await ingestLocal([encoded])
      return encoded.event
    },

    async requestResource(params) {
      const node = findNode(snapshot.instance, params.nodeId)
      const actorId = params.actorId ?? defaultActorId()
      const draft = params.coalesceOutboxDraft
        ? findSupersedableOutboxDrafts(snapshot.events, new Set(snapshot.outboxEventIds), node.numericId, actorId)
        : null
      const encoded = buildRequestEvent(params, node, reconciled(), nextHlc(actorId), draft?.baseParentHash)
      if (draft) replaceDraftLocal(draft.supersededIds, encoded.event)
      else await ingestLocal([encoded])
      return encoded.event
    },

    async dispatchPlan(plan, actorId = HQ_ACTOR_ID) {
      const currentStates = deriveBreakerState({
        instance: snapshot.instance,
        events: snapshot.events,
        assets,
      }).reconciledStates
      const encoded = buildDispatchEvents({
        plan,
        instance: snapshot.instance,
        reconciledStates: currentStates,
        assets,
        nextHlc: () => nextHlc(actorId),
      })
      if (encoded.length > 0) await ingestLocal(encoded)
      return encoded.map((e) => e.event)
    },

    async resolveConflict(nodeId, chosenEventId, actorId = HQ_ACTOR_ID) {
      const chain = buildResolveEvents(reconciled(), nodeId, chosenEventId, nextHlc(actorId))
      await ingestLocal(chain)
      return chain.map((c) => c.event)
    },

    async ingestQrPayload(rawQrPayload) {
      const parsed = parseQrPayload(rawQrPayload)
      if (!parsed.ok) return parsed
      const appendResult = await ingestEvents(parsed.events, 'QR_AIRGAP', { enqueueOutbox: false })
      return { ok: true, events: parsed.events, byteLength: parsed.byteLength, appendResult }
    },

    async ingestRadioCode(rawCode, actorId = RADIO_OPERATOR_ACTOR_ID) {
      // NOTES §1.2: the decoder's parentHash 0 is kept, so the radio report can conflict.
      const parsed = parseRadioCode(rawCode, { actorId, nodes: snapshot.instance.nodes, nowMs: now() })
      if (!parsed.ok) return parsed
      const appendResult = await ingestEvents([parsed.event], 'RADIO_VOICE_CODE', { enqueueOutbox: false })
      return { ok: true, event: parsed.event, code: parsed.code, appendResult }
    },

    setSimulatedOffline(offline) {
      update({}, { simulatedOffline: offline })
      flush()
    },

    async trigger2gBlip(durationMs = BLIP_DURATION_MS) {
      // Like the real transport, the blip shows even when already online (the outbox is then empty).
      update({}, { blipActive: true })
      const sentBytes = flush()
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, durationMs)))
      // Anything reported during the window went out immediately.
      update({}, { blipActive: false })
      return { sentBytes, receivedBytes: 0, transportsUsed: sentBytes > 0 ? ['BROADCAST_CHANNEL'] : [] }
    },

    async resetDemo() {
      clock = null
      useUiStore.getState().resetUi()
      update(
        { events: [], outboxEventIds: [] },
        { lastSyncedByteCount: 0, lastTransportUsed: null, lastSyncAtMs: null, totalSentBytes: 0, totalReceivedBytes: 0 },
      )
      return { relayReset: false }
    },

    async importTopologyJson(rawJson) {
      const result = parseTopologyJson(rawJson)
      if (result.ok) {
        // NOTES §6.2: old events would attach to whichever node now has their number.
        clock = null
        update({ instance: result.instance, events: [], outboxEventIds: [] })
      }
      return result
    },

    validateTopologyJson: parseTopologyJson,

    async markOutboxSynced() {
      const cleared = snapshot.outboxEventIds.length
      update({ outboxEventIds: [] })
      return cleared
    },
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    actions,
  }
}

function useMemoryBreakerSync(store: MemoryBreakerStore, assets: readonly EmergencyAsset[], horizonMinutes: number): BreakerSync {
  const { instance, events, outboxEventIds, telemetry } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const scrubberMinute = useUiStore((s) => s.scrubberMinute)
  const zoneFilter = useUiStore((s) => s.selectedZone)

  const derived = useMemo(
    () => deriveBreakerState({ instance, events, assets, scrubberMinute, zoneFilter, horizonMinutes }),
    [instance, events, assets, scrubberMinute, zoneFilter, horizonMinutes],
  )
  const outboxEvents = useMemo(() => {
    const byId = new Map(events.map((e) => [e.eventId, e]))
    return outboxEventIds.flatMap((id) => byId.get(id) ?? [])
  }, [events, outboxEventIds])

  return useMemo(
    () => ({ instance, events, outboxEvents, telemetry, ...derived, actions: store.actions }),
    [instance, events, outboxEvents, telemetry, derived, store],
  )
}

export interface MemoryBreakerSync extends BreakerSyncImplementation {
  readonly kind: 'memory'
  readonly store: MemoryBreakerStore
}

export function createMemoryBreakerSync(
  options: MemoryStoreOptions & { readonly horizonMinutes?: number } = {},
): MemoryBreakerSync {
  const assets = options.assets ?? DEFAULT_EMERGENCY_ASSETS
  const horizonMinutes = options.horizonMinutes ?? DEFAULT_HORIZON_MINUTES
  const store = createMemoryStore({ ...options, assets })
  return { kind: 'memory', store, useSync: () => useMemoryBreakerSync(store, assets, horizonMinutes) }
}
