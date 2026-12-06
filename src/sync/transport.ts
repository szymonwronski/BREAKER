/**
 * BREAKER — Multi-Transport Sync Manager (T08)
 *
 * Moves exact 28-byte frames between this tab's IndexedDB and its peers over:
 *  - the on-premise relay (`server/relay.ts`, WebSocket JSON protocol from `contracts/api.ts`), and
 *  - same-browser tabs (`BroadcastChannel('breaker-28b-bus')`).
 *
 * Rules:
 *  - `simulatedOffline` blocks both transports in both directions; local events stay in the
 *    outbox (N × 28 B). `triggerTwoSecond2gBlip()` opens them for 2 s, then closes them again.
 *  - Coming online exchanges hellos (known event ids) so every peer sends only missing frames.
 *  - An outbox entry is cleared by the first acknowledgement from ANY peer (relay `RELAY_ACK`
 *    or a tab's `ACK`). Known gap: a relay that starts later never receives events another tab
 *    already acknowledged. Run the relay from the start when you need it to hold the full log.
 *  - The relay is opt-in (`relayUrl: null` by default): connecting to a relay that is not running
 *    shows up as a failed request, and AC-01 requires zero after an offline F5.
 *  - `/hq` and `/field` use separate databases (`openRouteDb`), so events cross tabs only here.
 *
 * A BreakerSync implementation drives it through `BreakerSyncTransport` (below): frames go in
 * through the `ingest` option, `subscribeIncomingFrames` reports what was newly stored,
 * `sendOutbox` / `setSimulatedOffline` / `trigger2gBlip` are the stage actions, and
 * `getSnapshot()` carries `simulatedOffline`, `lastSyncedByteCount` and `lastTransportUsed`.
 */

import type { DexieOptions } from 'dexie'
import { PACKET_BYTE_LENGTH } from '../../contracts/index.ts'
import type { BreakerEvent, RelayClientMessage, TransportChannel } from '../../contracts/index.ts'
import {
  BreakerDexieDb,
  appendEvents,
  getKnownEventIds,
  getUnsyncedPackets,
  markSynced,
  resetDemoEvents,
  type AppendResult,
} from './db.ts'

export const BROADCAST_CHANNEL_NAME = 'breaker-28b-bus'
export const DEFAULT_RELAY_PORT = 8787
export const BLIP_DURATION_MS = 2000
export const RECONNECT_BASE_MS = 500
export const RECONNECT_MAX_MS = 10_000

/* ============================================================================
 * Per-route databases and relay URLs
 * ========================================================================== */

export type RouteName = 'hq' | 'field'

export function routeDbName(route: RouteName): string {
  return `breaker-${route}`
}

/** One database per route (NOTES §6.1): `/hq` and `/field` must not share an outbox or log. */
export function openRouteDb(route: RouteName, options?: DexieOptions): BreakerDexieDb {
  return new BreakerDexieDb(routeDbName(route), options)
}

/** `wss://` on HTTPS pages (browsers block `ws://` there), `ws://` otherwise. */
export function defaultRelayUrl(
  location: { readonly protocol: string; readonly hostname: string },
  port = DEFAULT_RELAY_PORT,
): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname}:${port}`
}

/** `ws://host:port` → `http://host:port` (the relay serves `/health` and `/reset` on the same port). */
export function relayHttpUrl(relayUrl: string): string {
  return relayUrl.replace(/^ws(s?):\/\//i, 'http$1://').replace(/\/+$/, '')
}

/** Builds a relay HTTP endpoint URL (e.g. `/reset`) while preserving query params like `?room=bhl`. */
export function relayEndpointUrl(relayUrl: string, pathname: string): string {
  const url = new URL(relayHttpUrl(relayUrl))
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`
  const basePath = url.pathname.replace(/\/+$/, '')
  url.pathname = `${basePath}${cleanPath}`
  return url.toString()
}

/** Exponential reconnect delay: 0.5 s, 1 s, 2 s, … capped at 10 s. */
export function reconnectDelayMs(attempt: number): number {
  const safe = Math.max(0, Math.floor(attempt))
  return Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(safe, 30))
}

/* ============================================================================
 * Base64 (browser-safe, strict)
 * ========================================================================== */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

/** Returns `null` for anything that is not canonical padded base64. */
export function base64ToBytes(base64: string): Uint8Array | null {
  if (base64.length === 0) return new Uint8Array(0)
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) return null
  try {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/* ============================================================================
 * Reset
 * ========================================================================== */

export interface ResetEverywhereOptions {
  /** Databases to wipe (default: both route databases). */
  readonly dbs?: readonly BreakerDexieDb[]
  /** Relay to reset via `POST /reset`; `null` skips it. */
  readonly relayUrl?: string | null
  readonly fetch?: typeof fetch
}

/**
 * Wipes the event log and outbox of every route database and, if a relay is configured, the
 * relay's log too — otherwise the next `HELLO_SYNC` would download the old storm again.
 * Returns whether the relay confirmed the reset (`false` when skipped or unreachable).
 */
export async function resetDemoEverywhere(options: ResetEverywhereOptions = {}): Promise<{ relayReset: boolean }> {
  const opened = options.dbs ? [] : [openRouteDb('hq'), openRouteDb('field')]
  const dbs = options.dbs ?? opened
  try {
    await Promise.all(dbs.map((db) => resetDemoEvents(db)))
  } finally {
    for (const db of opened) db.close()
  }
  const relayUrl = options.relayUrl ?? null
  if (relayUrl === null) return { relayReset: false }
  try {
    const doFetch = options.fetch ?? fetch
    const response = await doFetch(relayEndpointUrl(relayUrl, '/reset'), { method: 'POST' })
    return { relayReset: response.ok }
  } catch {
    return { relayReset: false }
  }
}

/* ============================================================================
 * Manager
 * ========================================================================== */

/** The subset of the browser `WebSocket` the manager uses (injectable for tests). */
export interface WebSocketLike {
  readonly readyState: number
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { readonly data: unknown }) => void) | null
  onclose: ((event: unknown) => void) | null
  onerror: ((event: unknown) => void) | null
  send(data: string): void
  close(): void
}

/** The subset of `BroadcastChannel` the manager uses (injectable for tests). */
export interface BroadcastChannelLike {
  onmessage: ((event: { readonly data: unknown }) => void) | null
  postMessage(message: unknown): void
  close(): void
}

const WS_OPEN = 1

export type IngestFn = (frames: Uint8Array, via: TransportChannel) => Promise<AppendResult>

export interface SyncTransportOptions {
  readonly db: BreakerDexieDb
  readonly role: 'HQ' | 'FIELD'
  readonly clientId?: string
  /** Relay WebSocket URL (`defaultRelayUrl(location)`); `null` (default) disables the relay. */
  readonly relayUrl?: string | null
  /** Initial value of the offline switch (default `false`). */
  readonly simulatedOffline?: boolean
  /**
   * Where remote frames go. Defaults to `appendEvents(..., { via, enqueueOutbox: false }, db)`;
   * T10 passes its single `ingestEvents` funnel here. Must never enqueue remote events.
   */
  readonly ingest?: IngestFn
  readonly channelName?: string
  readonly createWebSocket?: (url: string) => WebSocketLike
  /** `null` disables the BroadcastChannel bridge. */
  readonly createBroadcastChannel?: ((name: string) => BroadcastChannelLike) | null
  readonly setTimeout?: (callback: () => void, ms: number) => unknown
  readonly clearTimeout?: (handle: unknown) => void
  readonly now?: () => number
  readonly fetch?: typeof fetch
}

export type RelayConnectionState = 'DISABLED' | 'OFFLINE' | 'CONNECTING' | 'OPEN' | 'BACKOFF'

export interface SyncTelemetry {
  readonly role: 'HQ' | 'FIELD'
  readonly clientId: string
  readonly simulatedOffline: boolean
  readonly blipActive: boolean
  readonly relayState: RelayConnectionState
  readonly reconnectAttempt: number
  readonly broadcastEnabled: boolean
  /** Unsynced local events (`N × 28 B` badge). */
  readonly outboxEventCount: number
  readonly outboxByteLength: number
  /** Size of the most recent delta that actually moved (sent and acknowledged, or newly received). */
  readonly lastSyncedByteCount: number
  readonly lastTransportUsed: TransportChannel | null
  readonly lastSyncAtMs: number | null
  /** Totals since `start()`: acknowledged outbox bytes and newly stored remote bytes. */
  readonly totalSentBytes: number
  readonly totalReceivedBytes: number
  readonly lastError: string | null
}

export interface BlipResult {
  /** Outbox bytes acknowledged by a peer during the window. */
  readonly sentBytes: number
  /** Missing bytes newly stored from peers during the window. */
  readonly receivedBytes: number
  readonly transportsUsed: readonly TransportChannel[]
}

/** A batch of remote 28-byte frames that the `ingest` funnel stored at least one new event from. */
export interface IncomingFrames {
  /** The frames exactly as they arrived (N × 28 B). */
  readonly bytes: Uint8Array
  readonly via: TransportChannel
  /** Events stored for the first time, in wire order. Never empty. */
  readonly inserted: readonly BreakerEvent[]
  readonly duplicateEventIds: readonly string[]
  readonly rejected: AppendResult['rejected']
}

/** May be async: a rejected promise is caught and shown as `lastError`, like a thrown error. */
export type IncomingFramesListener = (incoming: IncomingFrames) => unknown

export interface SyncTransportManager {
  start(): Promise<void>
  stop(): void
  setSimulatedOffline(offline: boolean): void
  /** Act I: online for `durationMs` (default 2 s), then offline again. No-op window if already online. */
  triggerTwoSecond2gBlip(durationMs?: number): Promise<BlipResult>
  /** Same as `triggerTwoSecond2gBlip`, under the BreakerSync action name. */
  trigger2gBlip(durationMs?: number): Promise<BlipResult>
  /** Offer the outbox to every live transport (call after storing a local event). */
  flush(): Promise<void>
  /** Same as `flush`, under the name BreakerSync uses. */
  sendOutbox(): Promise<void>
  /**
   * Called after remote frames (relay or another tab) were stored with at least one new event.
   * Never called for local events, pure duplicates, or after the tab went offline or stopped
   * (frames still queued at that moment are dropped, exactly like the relay path).
   */
  subscribeIncomingFrames(listener: IncomingFramesListener): () => void
  /** Wipe both route databases (+ relay) and tell other tabs to refresh. */
  resetDemo(dbs?: readonly BreakerDexieDb[]): Promise<{ relayReset: boolean }>
  /** Resolves when every queued sync task has finished (tests, telemetry refresh). */
  whenIdle(): Promise<void>
  getSnapshot(): SyncTelemetry
  subscribe(listener: () => void): () => void
}

/**
 * The part of the manager a BreakerSync implementation (T10b) calls. Telemetry for the top bar
 * is `getSnapshot().simulatedOffline`, `.lastSyncedByteCount` and `.lastTransportUsed`;
 * `subscribe` fires whenever any of them change.
 */
export type BreakerSyncTransport = Pick<
  SyncTransportManager,
  | 'start'
  | 'stop'
  | 'sendOutbox'
  | 'setSimulatedOffline'
  | 'trigger2gBlip'
  | 'resetDemo'
  | 'subscribeIncomingFrames'
  | 'subscribe'
  | 'getSnapshot'
  | 'whenIdle'
>

/* ------------------------------------------------- BroadcastChannel protocol */

type BusMessage =
  | { readonly v: 1; readonly kind: 'FRAMES'; readonly from: string; readonly to: string | null; readonly bytes: Uint8Array }
  | { readonly v: 1; readonly kind: 'HELLO'; readonly from: string; readonly knownEventIds: readonly string[] }
  | { readonly v: 1; readonly kind: 'ACK'; readonly from: string; readonly to: string; readonly eventIds: readonly string[] }
  | { readonly v: 1; readonly kind: 'RESET'; readonly from: string }

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function parseBusMessage(data: unknown): BusMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const msg = data as Record<string, unknown>
  if (msg.v !== 1 || typeof msg.from !== 'string') return null
  switch (msg.kind) {
    case 'FRAMES':
      if (!(msg.bytes instanceof Uint8Array)) return null
      if (msg.bytes.byteLength === 0 || msg.bytes.byteLength % PACKET_BYTE_LENGTH !== 0) return null
      if (msg.to !== null && typeof msg.to !== 'string') return null
      return { v: 1, kind: 'FRAMES', from: msg.from, to: msg.to, bytes: msg.bytes }
    case 'HELLO':
      return isStringArray(msg.knownEventIds)
        ? { v: 1, kind: 'HELLO', from: msg.from, knownEventIds: msg.knownEventIds }
        : null
    case 'ACK':
      return typeof msg.to === 'string' && isStringArray(msg.eventIds)
        ? { v: 1, kind: 'ACK', from: msg.from, to: msg.to, eventIds: msg.eventIds }
        : null
    case 'RESET':
      return { v: 1, kind: 'RESET', from: msg.from }
    default:
      return null
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function randomId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  return cryptoApi?.randomUUID?.() ?? Math.random().toString(36).slice(2)
}

/* ------------------------------------------------------------------- factory */

export function createSyncTransport(options: SyncTransportOptions): SyncTransportManager {
  const { db, role } = options
  const clientId = options.clientId ?? `${role.toLowerCase()}-${randomId()}`
  const relayUrl = options.relayUrl ?? null
  const channelName = options.channelName ?? BROADCAST_CHANNEL_NAME
  const ingest: IngestFn =
    options.ingest ?? ((frames, via) => appendEvents([frames], { via, enqueueOutbox: false }, db))
  const createWebSocket =
    options.createWebSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike)
  const createBroadcastChannel =
    options.createBroadcastChannel === undefined
      ? typeof BroadcastChannel === 'undefined'
        ? null
        : (name: string) => new BroadcastChannel(name) as unknown as BroadcastChannelLike
      : options.createBroadcastChannel
  const schedule = options.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const cancel = options.clearTimeout ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const now = options.now ?? Date.now

  let started = false
  let offline = options.simulatedOffline ?? false
  let ws: WebSocketLike | null = null
  let reconnectTimer: unknown = null
  let bus: BroadcastChannelLike | null = null
  /** Batches pushed to the relay, in order, awaiting `RELAY_ACK`. */
  let relayBatches: { eventIds: string[]; byteLength: number }[] = []
  const relayInFlight = new Set<string>()
  /** True once `HELLO_SYNC` went out on the current socket: pushes always follow the hello. */
  let relayHelloSent = false
  let tasks: Promise<void> = Promise.resolve()
  const listeners = new Set<() => void>()
  const frameListeners = new Set<IncomingFramesListener>()
  /** Transports that moved bytes during the current blip window (`null` outside a blip). */
  let blipTransports: Set<TransportChannel> | null = null

  let snapshot: SyncTelemetry = {
    role,
    clientId,
    simulatedOffline: offline,
    blipActive: false,
    relayState: relayUrl === null ? 'DISABLED' : 'OFFLINE',
    reconnectAttempt: 0,
    broadcastEnabled: createBroadcastChannel !== null,
    outboxEventCount: 0,
    outboxByteLength: 0,
    lastSyncedByteCount: 0,
    lastTransportUsed: null,
    lastSyncAtMs: null,
    totalSentBytes: 0,
    totalReceivedBytes: 0,
    lastError: null,
  }

  const update = (patch: Partial<SyncTelemetry>) => {
    snapshot = { ...snapshot, ...patch }
    // A throwing subscriber must never poison the sync queue (`enqueue` reports errors via update).
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // ignored: telemetry subscribers are UI code
      }
    }
  }

  /** Serializes all database work so acks, ingests and flushes never interleave. */
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const run = tasks.then(task).catch((err: unknown) => update({ lastError: errorMessage(err) }))
    tasks = run
    return run
  }

  const online = () => started && !offline
  const isBrowserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

  const recordSent = (eventsCleared: number, via: TransportChannel) => {
    if (eventsCleared <= 0) return
    const bytes = eventsCleared * PACKET_BYTE_LENGTH
    blipTransports?.add(via)
    update({
      lastSyncedByteCount: bytes,
      lastTransportUsed: via,
      lastSyncAtMs: now(),
      totalSentBytes: snapshot.totalSentBytes + bytes,
    })
  }

  const recordReceived = (eventsInserted: number, via: TransportChannel) => {
    if (eventsInserted <= 0) return
    const bytes = eventsInserted * PACKET_BYTE_LENGTH
    blipTransports?.add(via)
    update({
      lastSyncedByteCount: bytes,
      lastTransportUsed: via,
      lastSyncAtMs: now(),
      totalReceivedBytes: snapshot.totalReceivedBytes + bytes,
    })
  }

  /** Telemetry + `subscribeIncomingFrames` for one remote batch that went through `ingest`. */
  const received = (bytes: Uint8Array, via: TransportChannel, result: AppendResult) => {
    recordReceived(result.inserted.length, via)
    if (result.rejected.length > 0) {
      const source = via === 'BROADCAST_CHANNEL' ? 'Tab' : 'Relay'
      update({ lastError: `${source} frames rejected: ${result.rejected[0]!.reason}` })
    }
    if (result.inserted.length === 0) return
    const incoming: IncomingFrames = {
      bytes,
      via,
      inserted: result.inserted,
      duplicateEventIds: result.duplicateEventIds,
      rejected: result.rejected,
    }
    const report = (err: unknown) => update({ lastError: errorMessage(err) })
    for (const listener of [...frameListeners]) {
      try {
        const pending = listener(incoming)
        if (pending instanceof Promise) pending.catch(report)
      } catch (err) {
        report(err)
      }
    }
  }

  const refreshOutbox = async () => {
    const packets = await getUnsyncedPackets(db)
    update({ outboxEventCount: packets.eventIds.length, outboxByteLength: packets.byteLength })
    return packets
  }

  const acknowledge = async (eventIds: readonly string[], via: TransportChannel) => {
    if (eventIds.length === 0) return
    const cleared = await markSynced(eventIds, db)
    recordSent(cleared, via)
    await refreshOutbox()
  }

  /* ------------------------------------------------------------- relay side */

  const sendRelay = (message: RelayClientMessage) => {
    if (ws !== null && ws.readyState === WS_OPEN) ws.send(JSON.stringify(message))
  }

  const pushOutboxToRelay = async () => {
    if (ws === null || ws.readyState !== WS_OPEN || !relayHelloSent) return
    const packets = await getUnsyncedPackets(db)
    const frames: Uint8Array[] = []
    const eventIds: string[] = []
    packets.eventIds.forEach((eventId, index) => {
      if (relayInFlight.has(eventId)) return
      eventIds.push(eventId)
      frames.push(packets.bytes.subarray(index * PACKET_BYTE_LENGTH, (index + 1) * PACKET_BYTE_LENGTH))
    })
    if (eventIds.length === 0) return
    const bytes = new Uint8Array(frames.length * PACKET_BYTE_LENGTH)
    frames.forEach((frame, index) => bytes.set(frame, index * PACKET_BYTE_LENGTH))
    for (const eventId of eventIds) relayInFlight.add(eventId)
    relayBatches.push({ eventIds, byteLength: bytes.byteLength })
    sendRelay({ type: 'PUSH_BINARY_DELTAS', clientId, packetsBase64: bytesToBase64(bytes), byteLength: bytes.byteLength })
  }

  const handleRelayMessage = (data: unknown) => {
    if (typeof data !== 'string') return
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    if (typeof parsed !== 'object' || parsed === null) return
    const msg = parsed as Record<string, unknown>
    if (msg.type === 'DELTA_BATCH') {
      if (typeof msg.packetsBase64 !== 'string' || typeof msg.byteLength !== 'number') return
      const bytes = base64ToBytes(msg.packetsBase64)
      if (bytes === null || bytes.byteLength !== msg.byteLength || bytes.byteLength % PACKET_BYTE_LENGTH !== 0) {
        update({ lastError: 'Relay sent a malformed DELTA_BATCH' })
        return
      }
      if (bytes.byteLength === 0) return
      void enqueue(async () => {
        if (!online()) return
        received(bytes, 'WEBSOCKET_LAN_LTE', await ingest(bytes, 'WEBSOCKET_LAN_LTE'))
      })
      return
    }
    if (msg.type === 'RELAY_ACK') {
      const batch = relayBatches.shift()
      if (batch) for (const eventId of batch.eventIds) relayInFlight.delete(eventId)
      const accepted = isStringArray(msg.acceptedEventIds) ? msg.acceptedEventIds : []
      void enqueue(() => acknowledge(accepted, 'WEBSOCKET_LAN_LTE'))
    }
  }

  const clearRelayState = () => {
    relayBatches = []
    relayInFlight.clear()
    relayHelloSent = false
  }

  const closeSocket = () => {
    if (ws === null) return
    const socket = ws
    ws = null
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
    try {
      socket.close()
    } catch {
      // already closed
    }
  }

  const cancelReconnect = () => {
    if (reconnectTimer !== null) cancel(reconnectTimer)
    reconnectTimer = null
  }

  const scheduleReconnect = () => {
    cancelReconnect()
    if (!online() || relayUrl === null) return
    if (isBrowserOffline()) {
      update({ relayState: 'OFFLINE', reconnectAttempt: 0 })
      return
    }
    const attempt = snapshot.reconnectAttempt
    update({ relayState: 'BACKOFF', reconnectAttempt: attempt + 1 })
    reconnectTimer = schedule(() => {
      reconnectTimer = null
      connectRelay()
    }, reconnectDelayMs(attempt))
  }

  function connectRelay() {
    if (!online() || relayUrl === null || ws !== null) return
    if (isBrowserOffline()) {
      update({ relayState: 'OFFLINE' })
      return
    }
    update({ relayState: 'CONNECTING' })
    let socket: WebSocketLike
    try {
      socket = createWebSocket(relayUrl)
    } catch (err) {
      update({ lastError: errorMessage(err) })
      scheduleReconnect()
      return
    }
    ws = socket
    socket.onopen = () => {
      update({ relayState: 'OPEN', reconnectAttempt: 0 })
      void enqueue(async () => {
        if (ws !== socket) return
        sendRelay({ type: 'HELLO_SYNC', clientId, role, knownEventIds: await getKnownEventIds(db) })
        relayHelloSent = true
        await pushOutboxToRelay()
      })
    }
    socket.onmessage = (event) => handleRelayMessage(event.data)
    const lost = () => {
      if (ws !== socket) return
      closeSocket()
      clearRelayState()
      if (online()) scheduleReconnect()
      else update({ relayState: 'OFFLINE' })
    }
    socket.onclose = lost
    socket.onerror = lost
  }

  /* ------------------------------------------------------ BroadcastChannel side */

  const post = (message: BusMessage) => {
    if (bus !== null) bus.postMessage(message)
  }

  const handleBusMessage = (data: unknown) => {
    const msg = parseBusMessage(data)
    if (msg === null || msg.from === clientId) return
    if (msg.kind === 'RESET') {
      void enqueue(async () => {
        await refreshOutbox()
      })
      return
    }
    if (!online()) return // offline: the radio is off in both directions
    switch (msg.kind) {
      case 'FRAMES':
        if (msg.to !== null && msg.to !== clientId) return
        void enqueue(async () => {
          if (!online()) return // went offline or stopped while this message was queued
          const result = await ingest(msg.bytes, 'BROADCAST_CHANNEL')
          received(msg.bytes, 'BROADCAST_CHANNEL', result)
          const stored = [...result.inserted.map((event) => event.eventId), ...result.duplicateEventIds]
          if (stored.length > 0 && online()) post({ v: 1, kind: 'ACK', from: clientId, to: msg.from, eventIds: stored })
        })
        return
      case 'HELLO':
        void enqueue(async () => {
          const known = new Set(msg.knownEventIds)
          const rows = await db.events.orderBy('[hlc.wallTimeMs+hlc.logicalCounter]').toArray()
          const missing = rows.filter((row) => !known.has(row.eventId))
          if (missing.length === 0 || !online()) return
          const bytes = new Uint8Array(missing.length * PACKET_BYTE_LENGTH)
          missing.forEach((row, index) => bytes.set(row.bytes, index * PACKET_BYTE_LENGTH))
          post({ v: 1, kind: 'FRAMES', from: clientId, to: msg.from, bytes })
        })
        return
      case 'ACK':
        if (msg.to !== clientId) return
        void enqueue(() => acknowledge(msg.eventIds, 'BROADCAST_CHANNEL'))
        return
    }
  }

  const sayHelloOnBus = () =>
    enqueue(async () => {
      if (!online() || bus === null) return
      post({ v: 1, kind: 'HELLO', from: clientId, knownEventIds: await getKnownEventIds(db) })
    })

  /* ------------------------------------------------------------------ switches */

  const goOnline = () => {
    connectRelay()
    void sayHelloOnBus()
    void flush()
  }

  const goOffline = () => {
    cancelReconnect()
    closeSocket()
    clearRelayState()
    update({ relayState: relayUrl === null ? 'DISABLED' : 'OFFLINE', reconnectAttempt: 0 })
  }

  function flush(): Promise<void> {
    return enqueue(async () => {
      const packets = await refreshOutbox()
      if (!online() || packets.eventIds.length === 0) return
      await pushOutboxToRelay()
      if (bus !== null) post({ v: 1, kind: 'FRAMES', from: clientId, to: null, bytes: packets.bytes })
    })
  }

  const setSimulatedOffline = (value: boolean) => {
    if (value === offline) return
    offline = value
    update({ simulatedOffline: value })
    if (!started) return
    if (value) goOffline()
    else goOnline()
  }

  const wait = (ms: number) => new Promise<void>((resolve) => schedule(resolve, ms))

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const subscribeIncomingFrames = (listener: IncomingFramesListener) => {
    frameListeners.add(listener)
    return () => {
      frameListeners.delete(listener)
    }
  }

  const triggerTwoSecond2gBlip = async (durationMs = BLIP_DURATION_MS): Promise<BlipResult> => {
    const sentBefore = snapshot.totalSentBytes
    const receivedBefore = snapshot.totalReceivedBytes
    const used = new Set<TransportChannel>()
    blipTransports = used
    const wasOffline = offline
    update({ blipActive: true })
    try {
      if (wasOffline) setSimulatedOffline(false)
      else void flush()
      await wait(Math.max(0, durationMs))
      await tasks
    } finally {
      if (wasOffline) setSimulatedOffline(true)
      blipTransports = null
      update({ blipActive: false })
    }
    return {
      sentBytes: snapshot.totalSentBytes - sentBefore,
      receivedBytes: snapshot.totalReceivedBytes - receivedBefore,
      transportsUsed: [...used].sort(),
    }
  }

  const handleBrowserOnline = () => {
    if (!online() || relayUrl === null) return
    connectRelay()
    void flush()
  }

  const handleBrowserOffline = () => {
    if (relayUrl === null) return
    cancelReconnect()
    closeSocket()
    clearRelayState()
    update({ relayState: 'OFFLINE', reconnectAttempt: 0 })
  }

  return {
    async start() {
      if (started) return
      started = true
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('online', handleBrowserOnline)
        window.addEventListener('offline', handleBrowserOffline)
      }
      if (createBroadcastChannel !== null) {
        bus = createBroadcastChannel(channelName)
        bus.onmessage = (event) => handleBusMessage(event.data)
      }
      await enqueue(async () => {
        await refreshOutbox()
      })
      if (!offline) goOnline()
    },

    stop() {
      if (!started) return
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('online', handleBrowserOnline)
        window.removeEventListener('offline', handleBrowserOffline)
      }
      goOffline()
      started = false
      if (bus !== null) {
        bus.onmessage = null
        bus.close()
        bus = null
      }
    },

    setSimulatedOffline,
    triggerTwoSecond2gBlip,
    trigger2gBlip: triggerTwoSecond2gBlip,
    flush,
    sendOutbox: flush,

    async resetDemo(dbs) {
      clearRelayState()
      // Default: this tab's database plus every other route database (NOTES §6.1).
      const extra = dbs
        ? []
        : (['hq', 'field'] as const).filter((route) => routeDbName(route) !== db.name).map((route) => openRouteDb(route))
      let result: { relayReset: boolean }
      try {
        result = await resetDemoEverywhere({ dbs: dbs ?? [db, ...extra], relayUrl, fetch: options.fetch })
      } finally {
        for (const other of extra) other.close()
      }
      // Stage control, not data: tell other tabs to refresh even while "offline".
      post({ v: 1, kind: 'RESET', from: clientId })
      await enqueue(async () => {
        await refreshOutbox()
      })
      update({ lastSyncedByteCount: 0, lastTransportUsed: null, lastSyncAtMs: null, lastError: null })
      return result
    },

    whenIdle() {
      return tasks
    },

    getSnapshot() {
      return snapshot
    },

    subscribe,
    subscribeIncomingFrames,
  }
}
