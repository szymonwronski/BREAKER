// Must stay first: Dexie snapshots the IndexedDB globals when it is first imported.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import Dexie from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  DEMO_SCENARIO_EVENTS,
  PACKET_BYTE_LENGTH,
  decodeBatchFromBytes,
  decodeEventFromBytes,
  encodeBatchToBytes,
  encodeEventToBytes,
  type BreakerEvent,
  type TransportChannel,
} from '../../../contracts/index.ts'
import {
  BreakerDexieDb,
  appendEvents,
  getAllEvents,
  getBreakerDb,
  getKnownEventIds,
  getUnsyncedPackets,
  markSynced,
} from '../db.ts'

const EPOCH = Date.parse('2026-12-05T17:00:00Z')

let idb: IDBFactory
let db: BreakerDexieDb
let dbCounter = 0
let dbName: string

const openDb = () => new BreakerDexieDb(dbName, { indexedDB: idb, IDBKeyRange })

beforeEach(() => {
  idb = new IDBFactory()
  dbName = `breaker-test-${++dbCounter}`
  db = openDb()
})

afterEach(() => db.close())

function makeEvent(i: number, overrides: Partial<Omit<BreakerEvent, 'eventId' | 'crc32'>> = {}) {
  return encodeEventToBytes({
    protocolVersion: 1,
    eventType: 'STATUS_REPORT',
    nodeNumericId: (i % 22) + 1,
    status: 'BACKUP',
    requestedResource: 'NONE',
    bufferMinutes: i % 240,
    hlc: { wallTimeMs: EPOCH + i * 1000, logicalCounter: i % 256, actorId: 101 },
    parentHash: 0,
    payloadMeta: 0,
    ...overrides,
  }).event
}

const ids = (events: readonly BreakerEvent[]) => events.map((e) => e.eventId)

describe('appendEvents idempotency', () => {
  test('stores the demo events once, even when ingested twice', async () => {
    const first = await appendEvents(DEMO_SCENARIO_EVENTS, {}, db)
    const second = await appendEvents(DEMO_SCENARIO_EVENTS, {}, db)

    expect(ids(first.inserted)).toEqual(ids(DEMO_SCENARIO_EVENTS))
    expect(first.duplicateEventIds).toEqual([])
    expect(second.inserted).toEqual([])
    expect(second.duplicateEventIds).toEqual(ids(DEMO_SCENARIO_EVENTS))
    expect(second.rejected).toEqual([])
    expect(await db.events.count()).toBe(3)
  })

  test('treats an event object and its 28 B frame as the same event', async () => {
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db)
    const again = await appendEvents([encodeEventToBytes(DEMO_EVENT_1_GPZ_DOWN).bytes], {}, db)

    expect(again.inserted).toEqual([])
    expect(await db.events.count()).toBe(1)
  })

  test('de-duplicates repeats inside a single batch', async () => {
    const frame = encodeEventToBytes(DEMO_EVENT_1_GPZ_DOWN).bytes
    const result = await appendEvents([DEMO_EVENT_1_GPZ_DOWN, frame, DEMO_EVENT_1_GPZ_DOWN], {}, db)

    expect(result.inserted).toHaveLength(1)
    expect(result.duplicateEventIds).toHaveLength(2)
    expect(await db.events.count()).toBe(1)
  })

  test('concurrent appends of the same event store a single row', async () => {
    const results = await Promise.all([
      appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db),
      appendEvents([DEMO_EVENT_1_GPZ_DOWN], { via: 'BROADCAST_CHANNEL' }, db),
    ])

    expect(results.flatMap((r) => r.inserted)).toHaveLength(1)
    expect(await db.events.count()).toBe(1)
  })

  test('splits an N × 28 B buffer into rows that each own an exact 28 B frame (AC-04)', async () => {
    const batch = encodeBatchToBytes(DEMO_SCENARIO_EVENTS)
    const result = await appendEvents([batch], {}, db)
    expect(result.inserted).toEqual([...DEMO_SCENARIO_EVENTS])

    for (const row of await db.events.toArray()) {
      expect(row.bytes.byteLength).toBe(PACKET_BYTE_LENGTH)
      expect(row.bytes.buffer.byteLength).toBe(PACKET_BYTE_LENGTH)
      expect(decodeEventFromBytes(row.bytes).eventId).toBe(row.eventId)
    }
  })

  test('copies frames out of a Node Buffer instead of keeping a view', async () => {
    const buffer = Buffer.from(encodeBatchToBytes(DEMO_SCENARIO_EVENTS))
    await appendEvents([buffer], {}, db)

    expect((await db.events.toArray()).map((r) => r.bytes.buffer.byteLength)).toEqual([28, 28, 28])
  })
})

describe('appendEvents with corrupted or malformed input', () => {
  test('rejects a bit-flipped frame without dropping the rest of the batch', async () => {
    const batch = encodeBatchToBytes(DEMO_SCENARIO_EVENTS)
    const target = PACKET_BYTE_LENGTH + 4
    batch[target] = (batch[target] ?? 0) ^ 0x01

    const result = await appendEvents([batch], {}, db)

    expect(ids(result.inserted)).toEqual([DEMO_EVENT_1_GPZ_DOWN.eventId, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId])
    expect(result.rejected).toHaveLength(1)
    expect(result.rejected[0]?.index).toBe(1)
    expect(result.rejected[0]?.reason).toContain('CRC-32')
    expect(await db.events.count()).toBe(2)
  })

  test('rejects buffers that are not a positive multiple of 28 B', async () => {
    const result = await appendEvents([new Uint8Array(27), new Uint8Array(29), new Uint8Array(0)], {}, db)

    expect(result.inserted).toEqual([])
    expect(result.rejected.map((r) => r.index)).toEqual([0, 1, 2])
    expect(result.rejected.every((r) => r.reason.includes('Invalid buffer size'))).toBe(true)
    expect(await db.events.count()).toBe(0)
  })

  test('rejects an event object whose fields no longer match its CRC-32', async () => {
    const tampered: BreakerEvent = { ...DEMO_EVENT_2B_PUMP_DEAD_CONFLICT, status: 'UP' }
    const result = await appendEvents([tampered], {}, db)

    expect(result.rejected[0]?.reason).toContain('CRC-32')
    expect(await db.events.count()).toBe(0)
  })

  test('never lets an unknown status silently become UP', async () => {
    const smuggled = makeEvent(1, { status: 'EXPLODED' as BreakerEvent['status'] })
    const result = await appendEvents([smuggled], {}, db)

    expect(result.rejected[0]?.reason).toContain('wire format')
    expect(await db.events.count()).toBe(0)
  })

  test('rejects an unsupported protocol version', async () => {
    const future = makeEvent(1, { protocolVersion: 2 as 1 })
    const result = await appendEvents([future], {}, db)

    expect(result.rejected[0]?.reason).toContain('Unsupported protocol version')
  })

  test('survives garbage entries next to a valid one', async () => {
    const result = await appendEvents(
      [null as unknown as BreakerEvent, {} as BreakerEvent, DEMO_EVENT_1_GPZ_DOWN],
      {},
      db,
    )

    expect(result.rejected.map((r) => r.index)).toEqual([0, 1])
    expect(ids(result.inserted)).toEqual([DEMO_EVENT_1_GPZ_DOWN.eventId])
  })

  test('treats an empty input as a no-op', async () => {
    expect(await appendEvents([], {}, db)).toEqual({ inserted: [], duplicateEventIds: [], rejected: [] })
  })
})

describe('multi-transport parity (AC-10)', () => {
  test('identical frames from every transport converge to the same log', async () => {
    const batch = encodeBatchToBytes(DEMO_SCENARIO_EVENTS)
    const channels: TransportChannel[] = ['WEBSOCKET_LAN_LTE', 'BROADCAST_CHANNEL', 'QR_AIRGAP', 'RADIO_VOICE_CODE']
    for (const via of channels) await appendEvents([batch], { via }, db)

    const reference = new BreakerDexieDb(`${dbName}-reference`, { indexedDB: idb, IDBKeyRange })
    await appendEvents(DEMO_SCENARIO_EVENTS, {}, reference)

    expect(await getAllEvents(db)).toEqual(await getAllEvents(reference))
    expect((await db.events.toArray()).every((r) => r.receivedVia === 'WEBSOCKET_LAN_LTE')).toBe(true)
    reference.close()
  })
})

describe('outbox lifecycle', () => {
  test('queues locally created events and not remotely received ones', async () => {
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db)
    await appendEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC], { via: 'WEBSOCKET_LAN_LTE' }, db)

    expect((await getUnsyncedPackets(db)).eventIds).toEqual([DEMO_EVENT_1_GPZ_DOWN.eventId])
  })

  test('lets a caller queue air-gap input for onward relay', async () => {
    await appendEvents([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT], { via: 'QR_AIRGAP', enqueueOutbox: true }, db)

    expect((await getUnsyncedPackets(db)).byteLength).toBe(PACKET_BYTE_LENGTH)
  })

  test('returns N × 28 B frames, oldest queued first', async () => {
    await appendEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC], { nowMs: 2000 }, db)
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], { nowMs: 1000 }, db)

    const unsynced = await getUnsyncedPackets(db)

    expect(unsynced.byteLength).toBe(2 * PACKET_BYTE_LENGTH)
    expect(unsynced.bytes.byteLength).toBe(unsynced.byteLength)
    expect(decodeBatchFromBytes(unsynced.bytes)).toEqual([DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC])
    expect(unsynced.events).toEqual(decodeBatchFromBytes(unsynced.bytes))
  })

  test('markSynced drains only the acknowledged IDs and keeps the event log', async () => {
    await appendEvents(DEMO_SCENARIO_EVENTS, {}, db)

    expect(await markSynced([DEMO_EVENT_1_GPZ_DOWN.eventId], db)).toBe(1)

    expect((await getUnsyncedPackets(db)).byteLength).toBe(2 * PACKET_BYTE_LENGTH)
    expect((await getUnsyncedPackets(db)).eventIds).not.toContain(DEMO_EVENT_1_GPZ_DOWN.eventId)
    expect(await db.events.count()).toBe(3)
  })

  test('markSynced is idempotent and ignores unknown IDs', async () => {
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db)
    await markSynced([DEMO_EVENT_1_GPZ_DOWN.eventId], db)

    expect(await markSynced([DEMO_EVENT_1_GPZ_DOWN.eventId, 'ev-deadbeef-0000'], db)).toBe(0)
    expect(await markSynced([], db)).toBe(0)
  })

  test('re-ingesting a synced event does not queue it again', async () => {
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db)
    await markSynced([DEMO_EVENT_1_GPZ_DOWN.eventId], db)
    await appendEvents([DEMO_EVENT_1_GPZ_DOWN], {}, db)

    expect((await getUnsyncedPackets(db)).byteLength).toBe(0)
  })

  test('an empty outbox yields 0 B', async () => {
    const unsynced = await getUnsyncedPackets(db)

    expect(unsynced.eventIds).toEqual([])
    expect(unsynced.events).toEqual([])
    expect(unsynced.bytes.byteLength).toBe(0)
  })
})

describe('queries and persistence', () => {
  test('returns events in HLC order, so a skewed clock sorts where it claims to be', async () => {
    await appendEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT, DEMO_EVENT_1_GPZ_DOWN], {}, db)

    expect(await getAllEvents(db)).toEqual([
      DEMO_EVENT_1_GPZ_DOWN,
      DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
      DEMO_EVENT_2A_PUMP_OPTIMISTIC,
    ])
  })

  test('orders equal wall times by logical counter', async () => {
    const later = makeEvent(1, { hlc: { wallTimeMs: EPOCH, logicalCounter: 2, actorId: 101 } })
    const earlier = makeEvent(2, { hlc: { wallTimeMs: EPOCH, logicalCounter: 1, actorId: 102 } })
    await appendEvents([later, earlier], {}, db)

    expect(ids(await getAllEvents(db))).toEqual(ids([earlier, later]))
  })

  test('lists every known event ID', async () => {
    await appendEvents(DEMO_SCENARIO_EVENTS, {}, db)

    expect((await getKnownEventIds(db)).sort()).toEqual(ids(DEMO_SCENARIO_EVENTS).sort())
  })

  test('keeps events and outbox across a reopened handle (F5)', async () => {
    await appendEvents(DEMO_SCENARIO_EVENTS, {}, db)
    db.close()
    db = openDb()

    expect(await getAllEvents(db)).toHaveLength(3)
    expect((await getUnsyncedPackets(db)).byteLength).toBe(3 * PACKET_BYTE_LENGTH)
  })
})

describe('shared app database', () => {
  test('getBreakerDb is a lazy singleton used when no db is passed', async () => {
    // Pin the globals in case another test file imported Dexie before `fake-indexeddb/auto` ran.
    Dexie.dependencies.indexedDB = globalThis.indexedDB
    Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange
    const shared = getBreakerDb()
    try {
      expect(getBreakerDb()).toBe(shared)
      expect(shared.name).toBe('breaker')
      await appendEvents([DEMO_EVENT_1_GPZ_DOWN])
      expect(await getAllEvents()).toEqual([DEMO_EVENT_1_GPZ_DOWN])
    } finally {
      await shared.delete()
    }
  })
})
