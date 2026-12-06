// Must stay first: Dexie snapshots the IndexedDB globals when it is first imported.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  DEMO_SCENARIO_EVENTS,
  PACKET_BYTE_LENGTH,
  encodeBatchToBytes,
  encodeEventToBytes,
  type BreakerEvent,
  type TransportChannel,
} from '../../../contracts/index.ts'
import { createRelayServer, type RelayServerHandle } from '../../../server/relay.ts'
import { encodeDispatchMeta } from '../crdt.ts'
import { BreakerDexieDb, appendEvents, getAllEvents, getUnsyncedPackets } from '../db.ts'
import {
  BLIP_DURATION_MS,
  BROADCAST_CHANNEL_NAME,
  base64ToBytes,
  bytesToBase64,
  createSyncTransport,
  defaultRelayUrl,
  openRouteDb,
  reconnectDelayMs,
  relayEndpointUrl,
  relayHttpUrl,
  resetDemoEverywhere,
  routeDbName,
  type BreakerSyncTransport,
  type IncomingFrames,
  type SyncTransportManager,
  type SyncTransportOptions,
  type WebSocketLike,
} from '../transport.ts'

/* ============================================================================
 * Fixtures
 * ========================================================================== */

let idb: IDBFactory
let channelName: string
let channelCounter = 0
const openDbs: BreakerDexieDb[] = []
const managers: SyncTransportManager[] = []
const relays: RelayServerHandle[] = []

const dbOptions = () => ({ indexedDB: idb, IDBKeyRange })

function routeDb(route: 'hq' | 'field'): BreakerDexieDb {
  const db = openRouteDb(route, dbOptions())
  openDbs.push(db)
  return db
}

function namedDb(name: string): BreakerDexieDb {
  const db = new BreakerDexieDb(name, dbOptions())
  openDbs.push(db)
  return db
}

function manager(options: Partial<SyncTransportOptions> & Pick<SyncTransportOptions, 'db' | 'role'>): SyncTransportManager {
  const m = createSyncTransport({ channelName, ...options })
  managers.push(m)
  return m
}

function startRelay(): RelayServerHandle {
  const relay = createRelayServer({ port: 0, dbPath: ':memory:', tls: null })
  relays.push(relay)
  return relay
}

async function relayStoredEvents(relay: RelayServerHandle): Promise<number> {
  const response = await fetch(`${relay.httpUrl}/health`)
  return ((await response.json()) as { totalStoredEvents: number }).totalStoredEvents
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await Bun.sleep(5)
  }
}

const settle = (ms = 60) => Bun.sleep(ms)

const ids = (events: readonly BreakerEvent[]) => events.map((e) => e.eventId).sort()

async function eventCount(db: BreakerDexieDb): Promise<number> {
  return db.events.count()
}

/** HQ dispatch: Agregat #1 -> pompownia-praga (ETA 14 min). */
const HQ_DISPATCH = encodeEventToBytes({
  protocolVersion: 1,
  eventType: 'DISPATCH_INTERVENTION',
  nodeNumericId: 2,
  status: 'BACKUP',
  requestedResource: 'MOBILE_GENERATOR',
  bufferMinutes: 360,
  hlc: { wallTimeMs: Date.parse('2026-12-05T17:20:00Z'), logicalCounter: 1, actorId: 1 },
  parentHash: 0,
  payloadMeta: encodeDispatchMeta(1, 14),
}).event

beforeEach(() => {
  idb = new IDBFactory()
  channelName = `breaker-test-bus-${++channelCounter}`
})

afterEach(() => {
  for (const m of managers.splice(0)) m.stop()
  for (const relay of relays.splice(0)) relay.stop()
  for (const db of openDbs.splice(0)) db.close()
})

/* ============================================================================
 * Helpers
 * ========================================================================== */

describe('helpers', () => {
  test('one database per route (NOTES §6.1)', async () => {
    expect([routeDbName('hq'), routeDbName('field')]).toEqual(['breaker-hq', 'breaker-field'])
    const hq = routeDb('hq')
    const field = routeDb('field')
    expect([hq.name, field.name]).toEqual(['breaker-hq', 'breaker-field'])
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, field)
    expect(await eventCount(field)).toBe(1)
    expect(await eventCount(hq)).toBe(0)
  })

  test('relay URLs follow the page protocol and preserve ?room= on HTTP endpoints', () => {
    expect(defaultRelayUrl({ protocol: 'http:', hostname: 'localhost' })).toBe('ws://localhost:8787')
    expect(defaultRelayUrl({ protocol: 'https:', hostname: '192.168.1.20' })).toBe('wss://192.168.1.20:8787')
    expect(defaultRelayUrl({ protocol: 'https:', hostname: 'hq.local' }, 9000)).toBe('wss://hq.local:9000')
    expect(relayHttpUrl('ws://127.0.0.1:8787')).toBe('http://127.0.0.1:8787')
    expect(relayHttpUrl('wss://hq.local:8787/')).toBe('https://hq.local:8787')
    expect(relayEndpointUrl('ws://127.0.0.1:8787', '/reset')).toBe('http://127.0.0.1:8787/reset')
    expect(relayEndpointUrl('wss://relay.example/?room=bhl', '/reset')).toBe('https://relay.example/reset?room=bhl')
    expect(relayEndpointUrl('wss://relay.example?room=bhl', '/reset')).toBe('https://relay.example/reset?room=bhl')
  })

  test('resetDemoEverywhere sends POST /reset?room=... and only resets that room on a live relay', async () => {
    const relay = startRelay()
    const roomADb = namedDb('breaker-room-a')
    const roomBDb = namedDb('breaker-room-b')
    const clientA = manager({
      db: roomADb,
      role: 'FIELD',
      relayUrl: `${relay.url}/?room=a`,
      createBroadcastChannel: null,
    })
    const clientB = manager({
      db: roomBDb,
      role: 'FIELD',
      relayUrl: `${relay.url}/?room=b`,
      createBroadcastChannel: null,
    })
    await clientA.start()
    await clientB.start()
    await waitFor(() => clientA.getSnapshot().relayState === 'OPEN' && clientB.getSnapshot().relayState === 'OPEN')

    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, roomADb)
    await appendEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC], {}, roomBDb)
    await clientA.flush()
    await clientB.flush()
    await waitFor(
      async () =>
        ((await (await fetch(`${relay.httpUrl}/health?room=a`)).json()) as { totalStoredEvents: number })
          .totalStoredEvents === 1 &&
        ((await (await fetch(`${relay.httpUrl}/health?room=b`)).json()) as { totalStoredEvents: number })
          .totalStoredEvents === 1,
    )

    const result = await resetDemoEverywhere({
      dbs: [roomADb],
      relayUrl: `${relay.url}/?room=a`,
    })
    expect(result).toEqual({ relayReset: true })
    expect(await eventCount(roomADb)).toBe(0)
    expect(await eventCount(roomBDb)).toBe(1)
    expect(await (await fetch(`${relay.httpUrl}/health?room=a`)).json()).toEqual({
      ok: true,
      totalStoredEvents: 0,
    })
    expect(await (await fetch(`${relay.httpUrl}/health?room=b`)).json()).toEqual({
      ok: true,
      totalStoredEvents: 1,
    })
  })

  test('reconnect delay doubles from 0.5 s and caps at 10 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 50].map(reconnectDelayMs)).toEqual([
      500, 1000, 2000, 4000, 8000, 10_000, 10_000, 10_000,
    ])
    expect(reconnectDelayMs(-3)).toBe(500)
  })

  test('base64 round-trips frames and rejects malformed input', () => {
    const frames = encodeBatchToBytes(DEMO_SCENARIO_EVENTS)
    expect(base64ToBytes(bytesToBase64(frames))).toEqual(frames)
    expect(base64ToBytes('')).toEqual(new Uint8Array(0))
    for (const bad of ['abc', '@@@@', 'QUJD=', 'QU JD', 'QUJD====']) expect(base64ToBytes(bad)).toBeNull()
  })
})

/* ============================================================================
 * Done When — simulatedOffline + 2 s blip over BroadcastChannel
 * ========================================================================== */

describe('simulatedOffline and the 2G blip (BroadcastChannel)', () => {
  test('offline queues 28 B in the outbox; the blip flushes exactly those bytes, then goes offline again', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    const field = manager({ db: fieldDb, role: 'FIELD', simulatedOffline: true })
    await hq.start()
    await field.start()

    // Click 1: crew #101 reports GPZ Praga DOWN while offline.
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.flush()
    await settle()
    expect(field.getSnapshot()).toMatchObject({ simulatedOffline: true, outboxEventCount: 1, outboxByteLength: 28 })
    expect(await eventCount(hqDb)).toBe(0) // nothing left the device

    // Click 2: 2 s blip.
    const blip = await field.triggerTwoSecond2gBlip(150)
    expect(blip).toEqual({ sentBytes: 28, receivedBytes: 0, transportsUsed: ['BROADCAST_CHANNEL'] })
    expect(ids(await getAllEvents(hqDb))).toEqual([DEMO_EVENT_1_GPZ_DOWN.eventId])
    expect(field.getSnapshot()).toMatchObject({
      simulatedOffline: true,
      blipActive: false,
      outboxEventCount: 0,
      outboxByteLength: 0,
      lastSyncedByteCount: 28,
      lastTransportUsed: 'BROADCAST_CHANNEL',
    })
    expect(hq.getSnapshot()).toMatchObject({ lastSyncedByteCount: 28, lastTransportUsed: 'BROADCAST_CHANNEL' })
    // Remote events are never queued for re-upload.
    expect((await getUnsyncedPackets(hqDb)).eventIds).toEqual([])
  })

  test('the blip moves exactly the missing bytes in both directions', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    // Both already share the GPZ report; HQ dispatched while the field was offline.
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], { via: 'BROADCAST_CHANNEL' }, fieldDb)
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], { via: 'BROADCAST_CHANNEL' }, hqDb)
    await appendEvents([HQ_DISPATCH], {}, hqDb)
    await appendEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT], {}, fieldDb)

    const hq = manager({ db: hqDb, role: 'HQ', clientId: 'hq-sniffed' })
    const field = manager({ db: fieldDb, role: 'FIELD', simulatedOffline: true })
    await hq.start()
    await field.start()

    // Sniff the bus: HQ's HELLO reply must carry only the frame the field lacks.
    const sniffer = new BroadcastChannel(channelName)
    const hqWireBytes: number[] = []
    sniffer.onmessage = (event: MessageEvent) => {
      const msg = event.data as { kind?: unknown; from?: unknown; bytes?: unknown }
      if (msg.kind === 'FRAMES' && msg.from === 'hq-sniffed' && msg.bytes instanceof Uint8Array) {
        hqWireBytes.push(msg.bytes.byteLength)
      }
    }
    try {
      const blip = await field.triggerTwoSecond2gBlip(200)
      expect(blip.sentBytes).toBe(2 * PACKET_BYTE_LENGTH)
      expect(blip.receivedBytes).toBe(PACKET_BYTE_LENGTH) // only the dispatch, never the shared GPZ frame
      await settle()
      expect(hqWireBytes).toEqual([PACKET_BYTE_LENGTH])
    } finally {
      sniffer.close()
    }
    const all = [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT, HQ_DISPATCH]
    expect(ids(await getAllEvents(fieldDb))).toEqual(ids(all))
    expect(ids(await getAllEvents(hqDb))).toEqual(ids(all))
    await waitFor(async () => (await getUnsyncedPackets(hqDb)).eventIds.length === 0)
    expect((await getUnsyncedPackets(fieldDb)).eventIds).toEqual([])
  })

  test('offline also blocks ingress; coming online pulls what was missed', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ', simulatedOffline: true })
    const field = manager({ db: fieldDb, role: 'FIELD' })
    await hq.start()
    await field.start()

    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.flush()
    await settle()
    expect(await eventCount(hqDb)).toBe(0)
    expect(field.getSnapshot().outboxEventCount).toBe(1) // nobody acknowledged it

    hq.setSimulatedOffline(false)
    await waitFor(async () => (await eventCount(hqDb)) === 1)
    await waitFor(() => field.getSnapshot().outboxEventCount === 0)
    expect(hq.getSnapshot()).toMatchObject({ simulatedOffline: false, totalReceivedBytes: 28 })
  })

  test('the blip on an online tab just flushes and stays online', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    const field = manager({ db: fieldDb, role: 'FIELD' })
    await hq.start()
    await field.start()
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    const blip = await field.triggerTwoSecond2gBlip(120)
    expect(blip.sentBytes).toBe(28)
    expect(field.getSnapshot().simulatedOffline).toBe(false)
  })

  test('default blip window is 2 s', () => {
    expect(BLIP_DURATION_MS).toBe(2000)
    expect(BROADCAST_CHANNEL_NAME).toBe('breaker-28b-bus')
  })
})

/* ============================================================================
 * Relay (real Bun relay, in-memory SQLite)
 * ========================================================================== */

describe('relay transport', () => {
  test('offline field reaches the relay only during the blip; HQ gets the 28 B broadcast', async () => {
    const relay = startRelay()
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ', relayUrl: relay.url, createBroadcastChannel: null })
    const field = manager({
      db: fieldDb,
      role: 'FIELD',
      relayUrl: relay.url,
      createBroadcastChannel: null,
      simulatedOffline: true,
    })
    await hq.start()
    await field.start()
    await waitFor(() => hq.getSnapshot().relayState === 'OPEN')
    expect(field.getSnapshot().relayState).toBe('OFFLINE')

    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.flush()
    await settle()
    expect(await relayStoredEvents(relay)).toBe(0)
    expect(field.getSnapshot().outboxByteLength).toBe(28)

    const blip = await field.triggerTwoSecond2gBlip(300)
    expect(blip).toEqual({ sentBytes: 28, receivedBytes: 0, transportsUsed: ['WEBSOCKET_LAN_LTE'] })
    expect(await relayStoredEvents(relay)).toBe(1)
    expect(field.getSnapshot()).toMatchObject({ relayState: 'OFFLINE', outboxEventCount: 0, simulatedOffline: true })
    await waitFor(async () => (await eventCount(hqDb)) === 1)
    expect(hq.getSnapshot()).toMatchObject({ lastSyncedByteCount: 28, lastTransportUsed: 'WEBSOCKET_LAN_LTE' })
  })

  test('HELLO_SYNC downloads only the missing frames', async () => {
    const relay = startRelay()
    const hqDb = routeDb('hq')
    await appendEvents(DEMO_SCENARIO_EVENTS, {}, hqDb)
    const hq = manager({ db: hqDb, role: 'HQ', relayUrl: relay.url, createBroadcastChannel: null })
    await hq.start()
    await waitFor(async () => (await relayStoredEvents(relay)) === 3)

    const fieldDb = routeDb('field')
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], { via: 'QR_AIRGAP' }, fieldDb)
    const field = manager({ db: fieldDb, role: 'FIELD', relayUrl: relay.url, createBroadcastChannel: null })
    await field.start()
    await waitFor(async () => (await eventCount(fieldDb)) === 3)
    await field.whenIdle()
    expect(field.getSnapshot()).toMatchObject({ totalReceivedBytes: 56, lastSyncedByteCount: 56, totalSentBytes: 0 })
  })

  test('AC-10: relay, BroadcastChannel, or both give bit-identical logs', async () => {
    const relay = startRelay()
    const sourceDb = namedDb('source')
    const viaRelay = namedDb('a-relay-only')
    const viaBus = namedDb('b-bus-only')
    const viaBoth = namedDb('c-both')
    await appendEvents([...DEMO_SCENARIO_EVENTS, HQ_DISPATCH], {}, sourceDb)

    const receivers = [
      manager({ db: viaRelay, role: 'HQ', relayUrl: relay.url, createBroadcastChannel: null }),
      manager({ db: viaBus, role: 'HQ' }),
      manager({ db: viaBoth, role: 'HQ', relayUrl: relay.url }),
    ]
    for (const r of receivers) await r.start()
    await waitFor(() => receivers[0]!.getSnapshot().relayState === 'OPEN' && receivers[2]!.getSnapshot().relayState === 'OPEN')

    const source = manager({ db: sourceDb, role: 'FIELD', relayUrl: relay.url })
    await source.start()
    for (const db of [viaRelay, viaBus, viaBoth]) await waitFor(async () => (await eventCount(db)) === 4)
    await settle(100)

    const expected = encodeBatchToBytes(await getAllEvents(sourceDb))
    for (const db of [viaRelay, viaBus, viaBoth]) {
      expect(await eventCount(db)).toBe(4) // set union by eventId: no duplicates
      expect(encodeBatchToBytes(await getAllEvents(db))).toEqual(expected)
    }
    const transports = (await viaBoth.events.toArray()).map((row) => row.receivedVia)
    expect(transports.every((via) => via === 'WEBSOCKET_LAN_LTE' || via === 'BROADCAST_CHANNEL')).toBe(true)
    await waitFor(() => source.getSnapshot().outboxEventCount === 0)
    expect(source.getSnapshot().totalSentBytes).toBe(4 * PACKET_BYTE_LENGTH) // each event counted once
  })
})

/* ============================================================================
 * Fake socket / timers for deterministic edge cases
 * ========================================================================== */

class FakeSocket implements WebSocketLike {
  readyState = 0
  onopen: ((event: unknown) => void) | null = null
  onmessage: ((event: { readonly data: unknown }) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  readonly sent: Record<string, unknown>[] = []
  closed = false
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>)
  }
  close() {
    this.closed = true
    this.readyState = 3
  }
  open() {
    this.readyState = 1
    this.onopen?.({})
  }
  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) })
  }
  drop() {
    this.readyState = 3
    this.onclose?.({})
  }
}

function fakeTimers() {
  let nextId = 1
  const pending = new Map<number, { callback: () => void; ms: number }>()
  return {
    pending,
    setTimeout: (callback: () => void, ms: number) => {
      const id = nextId++
      pending.set(id, { callback, ms })
      return id
    },
    clearTimeout: (handle: unknown) => {
      pending.delete(handle as number)
    },
    fireAll() {
      const due = [...pending.values()]
      pending.clear()
      for (const timer of due) timer.callback()
    },
  }
}

function fakeRelayManager(extra: Partial<SyncTransportOptions> = {}) {
  const sockets: FakeSocket[] = []
  const timers = fakeTimers()
  const db = routeDb('field')
  const m = manager({
    db,
    role: 'FIELD',
    relayUrl: 'ws://relay.test:8787',
    createBroadcastChannel: null,
    createWebSocket: (url) => {
      const socket = new FakeSocket(url)
      sockets.push(socket)
      return socket
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    ...extra,
  })
  return { m, db, sockets, timers }
}

describe('relay edge cases (fake socket)', () => {
  test('when navigator.onLine is false, relay socket is never opened until browser online event fires (AC-01)', async () => {
    const origNavigator = globalThis.navigator
    const origWindow = globalThis.window
    let onlineFlag = false
    const listeners = new Map<string, Set<() => void>>()
    const fakeWindow = {
      addEventListener(type: string, fn: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(fn)
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn)
      },
    }

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { get onLine() { return onlineFlag } },
    })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: fakeWindow,
    })

    let socketOpens = 0
    const created: FakeSocket[] = []
    try {
      const m = manager({
        db: routeDb('hq'),
        role: 'HQ',
        relayUrl: 'wss://relay.example.com',
        createBroadcastChannel: null,
        createWebSocket: (url) => {
          socketOpens += 1
          const sock = new FakeSocket(url)
          created.push(sock)
          return sock
        },
      })

      await m.start()
      expect(socketOpens).toBe(0)
      expect(m.getSnapshot().relayState).toBe('OFFLINE')

      // Coming back online triggers connection cleanly
      onlineFlag = true
      for (const fn of listeners.get('online') ?? []) fn()
      expect(socketOpens).toBe(1)
      expect(m.getSnapshot().relayState).toBe('CONNECTING')
      created[0]!.open()
      expect(m.getSnapshot().relayState).toBe('OPEN')

      // Going physically offline closes socket without backoff retries
      onlineFlag = false
      for (const fn of listeners.get('offline') ?? []) fn()
      expect(m.getSnapshot().relayState).toBe('OFFLINE')
      expect(socketOpens).toBe(1)
    } finally {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator })
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow })
    }
  })

  test('exponential reconnect, reset after a successful open, none while offline', async () => {
    const { m, sockets, timers } = fakeRelayManager()
    await m.start()
    expect(sockets).toHaveLength(1)
    expect(m.getSnapshot().relayState).toBe('CONNECTING')

    const delays: number[] = []
    for (let i = 0; i < 6; i++) {
      sockets.at(-1)!.drop()
      expect(m.getSnapshot().relayState).toBe('BACKOFF')
      delays.push([...timers.pending.values()][0]!.ms)
      timers.fireAll()
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10_000])
    expect(sockets).toHaveLength(7)

    sockets.at(-1)!.open()
    expect(m.getSnapshot()).toMatchObject({ relayState: 'OPEN', reconnectAttempt: 0 })
    sockets.at(-1)!.drop()
    expect([...timers.pending.values()][0]!.ms).toBe(500)

    m.setSimulatedOffline(true)
    expect(timers.pending.size).toBe(0)
    expect(m.getSnapshot()).toMatchObject({ relayState: 'OFFLINE', reconnectAttempt: 0 })
    timers.fireAll()
    expect(sockets).toHaveLength(7) // no reconnect while offline
    expect(sockets.at(-1)!.closed).toBe(true)

    m.setSimulatedOffline(false) // back online: connect at once, no backoff
    expect(sockets).toHaveLength(8)
    expect(m.getSnapshot().relayState).toBe('CONNECTING')
  })

  test('HELLO_SYNC first, then the outbox push; an empty RELAY_ACK keeps the outbox', async () => {
    const { m, db, sockets } = fakeRelayManager()
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db)
    await m.start()
    sockets[0]!.open()
    await m.whenIdle()
    expect(sockets[0]!.sent.map((msg) => msg.type)).toEqual(['HELLO_SYNC', 'PUSH_BINARY_DELTAS'])
    expect(sockets[0]!.sent[0]).toMatchObject({ role: 'FIELD', knownEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId] })
    expect(sockets[0]!.sent[1]).toMatchObject({ byteLength: 28 })

    await m.flush() // already in flight: no duplicate push
    expect(sockets[0]!.sent).toHaveLength(2)

    sockets[0]!.receive({ type: 'RELAY_ACK', acceptedEventIds: [], totalStoredEvents: 0 })
    await m.whenIdle()
    expect(m.getSnapshot().outboxEventCount).toBe(1)
    await m.flush() // rejected batch is retried
    expect(sockets[0]!.sent.map((msg) => msg.type)).toEqual(['HELLO_SYNC', 'PUSH_BINARY_DELTAS', 'PUSH_BINARY_DELTAS'])

    sockets[0]!.receive({ type: 'RELAY_ACK', acceptedEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId], totalStoredEvents: 1 })
    await m.whenIdle()
    expect(m.getSnapshot()).toMatchObject({ outboxEventCount: 0, lastSyncedByteCount: 28, totalSentBytes: 28 })
  })

  test('malformed relay messages are ignored without storing anything', async () => {
    const { m, db, sockets } = fakeRelayManager()
    await m.start()
    sockets[0]!.open()
    const good = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN])
    const corrupted = new Uint8Array(good)
    corrupted[5] = corrupted[5]! ^ 0x01
    for (const message of [
      'not json',
      'null',
      { type: 'DELTA_BATCH', packetsBase64: '@@@@', byteLength: 3, eventCount: 1 },
      { type: 'DELTA_BATCH', packetsBase64: bytesToBase64(good), byteLength: 99, eventCount: 1 },
      { type: 'DELTA_BATCH', packetsBase64: bytesToBase64(good.subarray(0, 27)), byteLength: 27, eventCount: 1 },
      { type: 'DELTA_BATCH', packetsBase64: bytesToBase64(corrupted), byteLength: 28, eventCount: 1 },
      { type: 'SOMETHING_ELSE' },
    ]) {
      sockets[0]!.receive(message)
    }
    await m.whenIdle()
    expect(await eventCount(db)).toBe(0)
    expect(m.getSnapshot().lastError).not.toBeNull()

    sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(good), byteLength: 28, eventCount: 1 })
    await m.whenIdle()
    expect(await eventCount(db)).toBe(1)
  })

  test('a custom ingest funnel receives every remote frame with its transport', async () => {
    const calls: { bytes: number; via: TransportChannel }[] = []
    const { m, db, sockets } = fakeRelayManager({
      ingest: async (frames, via) => {
        calls.push({ bytes: frames.byteLength, via })
        return appendEvents([frames], { via, enqueueOutbox: false }, db)
      },
    })
    await m.start()
    sockets[0]!.open()
    const batch = encodeBatchToBytes(DEMO_SCENARIO_EVENTS)
    sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(batch), byteLength: 84, eventCount: 3 })
    await m.whenIdle()
    expect(calls).toEqual([{ bytes: 84, via: 'WEBSOCKET_LAN_LTE' }])
    expect(m.getSnapshot().totalReceivedBytes).toBe(84)
  })
})

/* ============================================================================
 * BroadcastChannel edge cases
 * ========================================================================== */

describe('BroadcastChannel edge cases', () => {
  test('malformed or foreign bus messages are ignored', async () => {
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    await hq.start()
    const intruder = new BroadcastChannel(channelName)
    const good = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN])
    const corrupted = new Uint8Array(good)
    corrupted[9] = corrupted[9]! ^ 0x10
    for (const message of [
      null,
      'FRAMES',
      { v: 2, kind: 'FRAMES', from: 'x', to: null, bytes: good },
      { v: 1, kind: 'FRAMES', from: 'x', to: null, bytes: good.subarray(0, 27) },
      { v: 1, kind: 'FRAMES', from: 'x', to: null, bytes: Array.from(good) },
      { v: 1, kind: 'FRAMES', from: 'x', to: 'someone-else', bytes: good },
      { v: 1, kind: 'FRAMES', from: 'x', to: null, bytes: corrupted },
      { v: 1, kind: 'HELLO', from: 'x', knownEventIds: 'all' },
      { v: 1, kind: 'ACK', from: 'x', to: 7, eventIds: [] },
    ]) {
      intruder.postMessage(message)
    }
    await settle()
    await hq.whenIdle()
    expect(await eventCount(hqDb)).toBe(0)

    intruder.postMessage({ v: 1, kind: 'FRAMES', from: 'x', to: null, bytes: good })
    await waitFor(async () => (await eventCount(hqDb)) === 1)
    intruder.close()
  })

  test('a stopped manager no longer syncs', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    const field = manager({ db: fieldDb, role: 'FIELD' })
    await hq.start()
    await field.start()
    hq.stop()
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.flush()
    await settle()
    expect(await eventCount(hqDb)).toBe(0)
    expect(field.getSnapshot().outboxEventCount).toBe(1)
  })

  test('start -> stop -> start (React StrictMode remount) reopens the bus and syncs again', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    const field = manager({ db: fieldDb, role: 'FIELD' })
    await hq.start()
    hq.stop()
    await hq.start()
    await field.start()
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.flush()
    await settle()
    expect(await eventCount(hqDb)).toBe(1)
    expect(field.getSnapshot().outboxEventCount).toBe(0)
  })
})

/* ============================================================================
 * Telemetry and reset
 * ========================================================================== */

describe('telemetry and reset', () => {
  test('subscribers are notified and can unsubscribe', async () => {
    const m = manager({ db: routeDb('field'), role: 'FIELD', createBroadcastChannel: null })
    let calls = 0
    const unsubscribe = m.subscribe(() => calls++)
    m.setSimulatedOffline(true)
    expect(calls).toBe(1)
    expect(m.getSnapshot().simulatedOffline).toBe(true)
    unsubscribe()
    m.setSimulatedOffline(false)
    expect(calls).toBe(1)
    expect(m.getSnapshot()).toMatchObject({ role: 'FIELD', relayState: 'DISABLED', broadcastEnabled: false })
  })

  test('resetDemo clears both route databases and the relay', async () => {
    const relay = startRelay()
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    await appendEvents(DEMO_SCENARIO_EVENTS, {}, fieldDb)
    await appendEvents([HQ_DISPATCH], {}, hqDb)
    const hq = manager({ db: hqDb, role: 'HQ', relayUrl: relay.url })
    const field = manager({ db: fieldDb, role: 'FIELD', simulatedOffline: true })
    await hq.start()
    await field.start()
    await waitFor(async () => (await relayStoredEvents(relay)) === 1)
    expect(field.getSnapshot().outboxEventCount).toBe(3)

    const result = await hq.resetDemo([hqDb, fieldDb])
    expect(result).toEqual({ relayReset: true })
    expect(await eventCount(hqDb)).toBe(0)
    expect(await eventCount(fieldDb)).toBe(0)
    expect(await relayStoredEvents(relay)).toBe(0)
    expect(hq.getSnapshot()).toMatchObject({ outboxEventCount: 0, lastSyncedByteCount: 0, lastTransportUsed: null })
    // The RESET notice refreshes the other tab's badge even though it is "offline".
    await waitFor(() => field.getSnapshot().outboxEventCount === 0)
  })

  test('resetDemoEverywhere tolerates a missing or unreachable relay', async () => {
    const hqDb = routeDb('hq')
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, hqDb)
    expect(await resetDemoEverywhere({ dbs: [hqDb] })).toEqual({ relayReset: false })
    expect(await eventCount(hqDb)).toBe(0)
    const failingFetch = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    expect(await resetDemoEverywhere({ dbs: [hqDb], relayUrl: 'ws://127.0.0.1:1', fetch: failingFetch })).toEqual({
      relayReset: false,
    })
  })
})

/* ============================================================================
 * API for the BreakerSync implementation (T10b)
 * ========================================================================== */

describe('BreakerSync API', () => {
  /** What a listener saw, minus the event objects (compared by id). */
  const summary = (incoming: IncomingFrames) => ({
    byteLength: incoming.bytes.byteLength,
    via: incoming.via,
    inserted: incoming.inserted.map((e) => e.eventId).sort(),
    duplicates: [...incoming.duplicateEventIds],
    rejected: incoming.rejected.length,
  })

  test('the manager satisfies BreakerSyncTransport; aliases are the same functions', () => {
    const m = manager({ db: routeDb('field'), role: 'FIELD', createBroadcastChannel: null })
    const port: BreakerSyncTransport = m
    expect(port.sendOutbox).toBe(m.flush)
    expect(port.trigger2gBlip).toBe(m.triggerTwoSecond2gBlip)
    expect(port.getSnapshot()).toMatchObject({ simulatedOffline: false, lastSyncedByteCount: 0, lastTransportUsed: null })
  })

  test('incoming frames from another tab: once per new batch, never for local events', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    const field = manager({ db: fieldDb, role: 'FIELD', simulatedOffline: true })
    const atHq: IncomingFrames[] = []
    const atField: IncomingFrames[] = []
    hq.subscribeIncomingFrames((incoming) => atHq.push(incoming))
    field.subscribeIncomingFrames((incoming) => atField.push(incoming))
    await hq.start()
    await field.start()

    await appendEvents([DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC], {}, fieldDb)
    await field.sendOutbox()
    await settle()
    expect(atHq).toEqual([]) // offline: nothing left the field tab
    expect(hq.getSnapshot().totalReceivedBytes).toBe(0)

    const blip = await field.trigger2gBlip(150)
    expect(blip).toEqual({ sentBytes: 56, receivedBytes: 0, transportsUsed: ['BROADCAST_CHANNEL'] })
    await hq.whenIdle()
    expect(atHq.map(summary)).toEqual([
      {
        byteLength: 56,
        via: 'BROADCAST_CHANNEL',
        inserted: ids([DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC]),
        duplicates: [],
        rejected: 0,
      },
    ])
    // `bytes` are the exact wire frames, in the same order as `inserted`.
    expect(atHq[0]!.bytes).toEqual(encodeBatchToBytes(atHq[0]!.inserted))
    expect(atField).toEqual([]) // the sender never hears its own events
  })

  test('a batch of pure duplicates is not reported; a mixed batch reports only the new event', async () => {
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], { via: 'QR_AIRGAP' }, hqDb)
    const hq = manager({ db: hqDb, role: 'HQ' })
    const field = manager({ db: fieldDb, role: 'FIELD' })
    const atHq: IncomingFrames[] = []
    hq.subscribeIncomingFrames((incoming) => atHq.push(incoming))
    await hq.start()
    await field.start()

    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.sendOutbox()
    await waitFor(() => field.getSnapshot().outboxEventCount === 0) // HQ acked the duplicate
    await hq.whenIdle()
    expect(atHq).toEqual([])

    await appendEvents([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT], {}, fieldDb)
    await field.sendOutbox()
    await waitFor(() => atHq.length === 1)
    expect(summary(atHq[0]!)).toMatchObject({
      inserted: [DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId],
      via: 'BROADCAST_CHANNEL',
    })
  })

  test('incoming frames from the real relay report WEBSOCKET_LAN_LTE', async () => {
    const relay = startRelay()
    const fieldDb = routeDb('field')
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ', relayUrl: relay.url, createBroadcastChannel: null })
    const field = manager({ db: fieldDb, role: 'FIELD', relayUrl: relay.url, createBroadcastChannel: null })
    const atHq: IncomingFrames[] = []
    hq.subscribeIncomingFrames((incoming) => atHq.push(incoming))
    await hq.start()
    await field.start()
    await waitFor(() => hq.getSnapshot().relayState === 'OPEN' && field.getSnapshot().relayState === 'OPEN')

    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, fieldDb)
    await field.sendOutbox()
    await waitFor(() => atHq.length === 1)
    expect(summary(atHq[0]!)).toEqual({
      byteLength: 28,
      via: 'WEBSOCKET_LAN_LTE',
      inserted: [DEMO_EVENT_1_GPZ_DOWN.eventId],
      duplicates: [],
      rejected: 0,
    })
    expect(hq.getSnapshot()).toMatchObject({ lastSyncedByteCount: 28, lastTransportUsed: 'WEBSOCKET_LAN_LTE' })
  })

  test('unsubscribe stops notifications; a throwing listener does not block sync or other listeners', async () => {
    const { m, db, sockets } = fakeRelayManager()
    const seen: string[] = []
    const unsubscribe = m.subscribeIncomingFrames(() => seen.push('first'))
    m.subscribeIncomingFrames(() => {
      throw new Error('listener boom')
    })
    m.subscribeIncomingFrames(() => seen.push('third'))
    await m.start()
    sockets[0]!.open()

    const one = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN])
    sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(one), byteLength: 28, eventCount: 1 })
    await m.whenIdle()
    expect(seen).toEqual(['first', 'third'])
    expect(m.getSnapshot().lastError).toBe('listener boom')
    expect(await eventCount(db)).toBe(1)

    unsubscribe()
    const two = encodeBatchToBytes([DEMO_EVENT_2A_PUMP_OPTIMISTIC])
    sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(two), byteLength: 28, eventCount: 1 })
    await m.whenIdle()
    expect(seen).toEqual(['first', 'third', 'third'])
    expect(await eventCount(db)).toBe(2)
  })

  test('frames queued when the tab goes offline are dropped and not reported', async () => {
    const hqDb = routeDb('hq')
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let ingestCalls = 0
    const hq = manager({
      db: hqDb,
      role: 'HQ',
      ingest: async (frames, via) => {
        if (++ingestCalls === 1) await gate // hold the queue on the first batch
        return appendEvents([frames], { via, enqueueOutbox: false }, hqDb)
      },
    })
    const atHq: IncomingFrames[] = []
    hq.subscribeIncomingFrames((incoming) => atHq.push(incoming))
    await hq.start()
    const peer = new BroadcastChannel(channelName)
    try {
      const frames = (event: BreakerEvent) => ({ v: 1, kind: 'FRAMES', from: 'peer', to: null, bytes: encodeBatchToBytes([event]) })
      peer.postMessage(frames(DEMO_EVENT_1_GPZ_DOWN))
      await waitFor(() => ingestCalls === 1)
      peer.postMessage(frames(DEMO_EVENT_2A_PUMP_OPTIMISTIC)) // accepted while online, then queued
      await settle(30)
      hq.setSimulatedOffline(true)
      release()
      await hq.whenIdle()
    } finally {
      peer.close()
    }
    expect(ingestCalls).toBe(1)
    expect(ids(await getAllEvents(hqDb))).toEqual([DEMO_EVENT_1_GPZ_DOWN.eventId])
    expect(atHq.map((incoming) => incoming.inserted.map((e) => e.eventId))).toEqual([[DEMO_EVENT_1_GPZ_DOWN.eventId]])
  })

  test('a mixed bus batch reports the rejected frame and still ACKs, even if a listener throws', async () => {
    const hqDb = routeDb('hq')
    const hq = manager({ db: hqDb, role: 'HQ' })
    const atHq: IncomingFrames[] = []
    hq.subscribeIncomingFrames(() => {
      throw new Error('listener boom')
    })
    hq.subscribeIncomingFrames((incoming) => atHq.push(incoming))
    await hq.start()

    const good = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN])
    const corrupted = encodeBatchToBytes([DEMO_EVENT_2A_PUMP_OPTIMISTIC])
    corrupted[9] = corrupted[9]! ^ 0x10
    const mixed = new Uint8Array(2 * PACKET_BYTE_LENGTH)
    mixed.set(good, 0)
    mixed.set(corrupted, PACKET_BYTE_LENGTH)

    const peer = new BroadcastChannel(channelName)
    const acks: unknown[] = []
    peer.onmessage = (event: MessageEvent) => {
      const msg = event.data as { kind?: unknown; to?: unknown; eventIds?: unknown }
      if (msg.kind === 'ACK' && msg.to === 'peer') acks.push(msg.eventIds)
    }
    try {
      peer.postMessage({ v: 1, kind: 'FRAMES', from: 'peer', to: null, bytes: mixed })
      await waitFor(() => acks.length === 1)
    } finally {
      peer.close()
    }
    expect(acks).toEqual([[DEMO_EVENT_1_GPZ_DOWN.eventId]])
    expect(atHq).toHaveLength(1)
    expect(summary(atHq[0]!)).toMatchObject({ byteLength: 56, inserted: [DEMO_EVENT_1_GPZ_DOWN.eventId], rejected: 1 })
    // The listener error is reported after the rejection notice.
    expect(hq.getSnapshot().lastError).toBe('listener boom')
  })

  test('rejected frames name the source in lastError', async () => {
    const { m, sockets } = fakeRelayManager()
    await m.start()
    sockets[0]!.open()
    const corrupted = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN])
    corrupted[9] = corrupted[9]! ^ 0x10
    sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(corrupted), byteLength: 28, eventCount: 1 })
    await m.whenIdle()
    expect(m.getSnapshot().lastError).toStartWith('Relay frames rejected: ')
  })

  test('an async listener that rejects is caught and shown as lastError', async () => {
    const { m, db, sockets } = fakeRelayManager()
    m.subscribeIncomingFrames(async () => {
      await Bun.sleep(1)
      throw new Error('async boom')
    })
    await m.start()
    sockets[0]!.open()
    const one = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN])
    sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(one), byteLength: 28, eventCount: 1 })
    await m.whenIdle()
    await waitFor(() => m.getSnapshot().lastError === 'async boom')
    expect(await eventCount(db)).toBe(1)
  })

  test('a throwing telemetry subscriber never blocks the sync queue', async () => {
    const { m, db, sockets } = fakeRelayManager()
    m.subscribe(() => {
      throw new Error('ui boom')
    })
    await m.start()
    sockets[0]!.open()
    for (const event of [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC]) {
      const bytes = encodeBatchToBytes([event])
      sockets[0]!.receive({ type: 'DELTA_BATCH', packetsBase64: bytesToBase64(bytes), byteLength: 28, eventCount: 1 })
    }
    await m.whenIdle()
    expect(await eventCount(db)).toBe(2)
    expect(m.getSnapshot().totalReceivedBytes).toBe(56)
  })
})
