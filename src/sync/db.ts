/**
 * BREAKER — Local-First IndexedDB Store
 *
 * Persists the append-only 28 B CRDT event log and the unsynced outbox.
 * Every transport (WebSocket, BroadcastChannel, QR, VHF radio code, local UI)
 * funnels into `appendEvents`, an idempotent set union by `eventId`.
 */

import Dexie, { type DexieOptions, type Table } from 'dexie'
import {
  PACKET_BYTE_LENGTH,
  decodeEventFromBytes,
  encodeEventToBytes,
  type BreakerEvent,
  type TransportChannel,
} from '../../contracts/index.ts'

export type StoredEventRow = BreakerEvent & {
  /** The exact 28-byte wire frame, ready to be re-sent without re-encoding. */
  readonly bytes: Uint8Array
  readonly receivedVia: TransportChannel
  readonly receivedAtMs: number
}

export interface OutboxRow {
  readonly eventId: string
  readonly createdAtMs: number
}

export interface MetaRow {
  readonly key: 'customTopology'
  readonly value: unknown
}

export class BreakerDexieDb extends Dexie {
  // `declare`: a real class field would overwrite the tables Dexie assigns during `stores()`.
  declare events: Table<StoredEventRow, string>
  declare outbox: Table<OutboxRow, string>
  declare meta: Table<MetaRow, string>

  constructor(name = 'breaker', options?: DexieOptions) {
    super(name, options)
    this.version(1).stores({
      events: '&eventId, nodeNumericId, [hlc.wallTimeMs+hlc.logicalCounter]',
      outbox: '&eventId, createdAtMs',
      meta: '&key',
    })
  }
}

let sharedDb: BreakerDexieDb | null = null

/** Lazily created app-wide database, so importing this module never touches IndexedDB. */
export function getBreakerDb(): BreakerDexieDb {
  sharedDb ??= new BreakerDexieDb()
  return sharedDb
}

/* ---------------------------------------------------------------- ingestion */

export interface AppendOptions {
  /** Transport the input arrived on (default `LOCAL_ORIGIN`). */
  readonly via?: TransportChannel
  /** Queue newly stored events for upload. Defaults to true only for `LOCAL_ORIGIN`. */
  readonly enqueueOutbox?: boolean
  readonly nowMs?: number
}

export interface RejectedInput {
  /** Position in the input once multi-frame buffers are split into single frames. */
  readonly index: number
  readonly reason: string
}

export interface AppendResult {
  readonly inserted: readonly BreakerEvent[]
  readonly duplicateEventIds: readonly string[]
  readonly rejected: readonly RejectedInput[]
}

interface Frame {
  readonly event: BreakerEvent
  readonly bytes: Uint8Array
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function frameFromBytes(view: Uint8Array): Frame {
  // Copy: persisting a subarray would structured-clone its whole parent buffer.
  const bytes = new Uint8Array(view)
  return { bytes, event: decodeEventFromBytes(bytes) }
}

function frameFromEvent(claimed: BreakerEvent): Frame {
  const { bytes, event: encoded } = encodeEventToBytes(claimed)
  if (encoded.eventId !== claimed.eventId || encoded.crc32 !== claimed.crc32) {
    throw new Error(`Event ${claimed.eventId} fails its CRC-32 check (recomputed ${encoded.eventId})`)
  }
  const event = decodeEventFromBytes(bytes)
  // The encoder silently maps unknown enum values to code 0 (`UP`) and masks oversized IDs.
  if (
    event.eventType !== claimed.eventType ||
    event.status !== claimed.status ||
    event.requestedResource !== claimed.requestedResource ||
    event.nodeNumericId !== claimed.nodeNumericId
  ) {
    throw new Error(`Event ${claimed.eventId} has fields that do not fit the 28-byte wire format`)
  }
  return { bytes, event }
}

function parseInput(input: ReadonlyArray<Uint8Array | BreakerEvent>) {
  const frames: Frame[] = []
  const rejected: RejectedInput[] = []
  let index = 0
  const attempt = (parse: () => Frame) => {
    try {
      frames.push(parse())
    } catch (err) {
      rejected.push({ index, reason: errorMessage(err) })
    }
    index++
  }

  for (const item of input) {
    if (!(item instanceof Uint8Array)) {
      attempt(() => frameFromEvent(item))
    } else if (item.byteLength === 0 || item.byteLength % PACKET_BYTE_LENGTH !== 0) {
      attempt(() => {
        throw new Error(
          `Invalid buffer size ${item.byteLength} B (expected a positive multiple of ${PACKET_BYTE_LENGTH} B)`,
        )
      })
    } else {
      for (let offset = 0; offset < item.byteLength; offset += PACKET_BYTE_LENGTH) {
        attempt(() => frameFromBytes(item.subarray(offset, offset + PACKET_BYTE_LENGTH)))
      }
    }
  }
  return { frames, rejected }
}

/**
 * Idempotently stores events given as `BreakerEvent` objects and/or buffers of
 * N × 28 B frames. A corrupted entry is reported in `rejected` without dropping
 * the rest; existing rows are never overwritten.
 */
export async function appendEvents(
  input: ReadonlyArray<Uint8Array | BreakerEvent>,
  options: AppendOptions = {},
  db: BreakerDexieDb = getBreakerDb(),
): Promise<AppendResult> {
  const via = options.via ?? 'LOCAL_ORIGIN'
  const enqueue = options.enqueueOutbox ?? via === 'LOCAL_ORIGIN'
  const nowMs = options.nowMs ?? Date.now()
  const { frames, rejected } = parseInput(input)

  const duplicateEventIds: string[] = []
  const unique = new Map<string, Frame>()
  for (const frame of frames) {
    if (unique.has(frame.event.eventId)) duplicateEventIds.push(frame.event.eventId)
    else unique.set(frame.event.eventId, frame)
  }

  const inserted = await db.transaction('rw', db.events, db.outbox, async () => {
    const candidates = [...unique.values()]
    const existing = await db.events.bulkGet(candidates.map((f) => f.event.eventId))
    const fresh: Frame[] = []
    candidates.forEach((frame, i) => {
      if (existing[i]) duplicateEventIds.push(frame.event.eventId)
      else fresh.push(frame)
    })

    await db.events.bulkAdd(
      fresh.map(({ event, bytes }) => ({ ...event, bytes, receivedVia: via, receivedAtMs: nowMs })),
    )
    if (enqueue) {
      await db.outbox.bulkPut(fresh.map(({ event }) => ({ eventId: event.eventId, createdAtMs: nowMs })))
    }
    return fresh.map((f) => f.event)
  })

  return { inserted, duplicateEventIds, rejected }
}

/* ------------------------------------------------------------------ queries */

/** All stored events in HLC order (ties broken by `eventId`), without storage-only fields. */
export async function getAllEvents(db: BreakerDexieDb = getBreakerDb()): Promise<BreakerEvent[]> {
  const rows = await db.events.orderBy('[hlc.wallTimeMs+hlc.logicalCounter]').toArray()
  return rows.map((row) => decodeEventFromBytes(row.bytes))
}

/** For `HELLO_SYNC.knownEventIds`, so the relay only sends missing deltas. */
export async function getKnownEventIds(db: BreakerDexieDb = getBreakerDb()): Promise<string[]> {
  return db.events.toCollection().primaryKeys()
}

/* ------------------------------------------------------------------- outbox */

export interface UnsyncedPackets {
  readonly eventIds: readonly string[]
  readonly events: readonly BreakerEvent[]
  /** Concatenated N × 28 B frames, oldest queued first. */
  readonly bytes: Uint8Array
  readonly byteLength: number
}

export async function getUnsyncedPackets(db: BreakerDexieDb = getBreakerDb()): Promise<UnsyncedPackets> {
  const rows = await db.transaction('r', db.events, db.outbox, async () => {
    const queued = await db.outbox.orderBy('createdAtMs').toArray()
    return db.events.bulkGet(queued.map((q) => q.eventId))
  })
  const stored = rows.filter((row) => row !== undefined)
  const bytes = new Uint8Array(stored.length * PACKET_BYTE_LENGTH)
  stored.forEach((row, i) => bytes.set(row.bytes, i * PACKET_BYTE_LENGTH))
  const events = stored.map((row) => decodeEventFromBytes(row.bytes))
  return { eventIds: events.map((e) => e.eventId), events, bytes, byteLength: bytes.byteLength }
}

/** Removes acknowledged events from the outbox only; the event log keeps them. Returns the number removed. */
export async function markSynced(
  eventIds: readonly string[],
  db: BreakerDexieDb = getBreakerDb(),
): Promise<number> {
  return db.outbox.where('eventId').anyOf([...eventIds]).delete()
}
