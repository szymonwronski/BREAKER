/**
 * BREAKER — Local-First IndexedDB Store
 *
 * Persists the append-only 28 B CRDT event log, the unsynced outbox and the
 * on-premise topology override. Every transport (WebSocket, BroadcastChannel,
 * QR, VHF radio code, local UI) funnels into `appendEvents`, an idempotent set
 * union by `eventId`.
 */

import Dexie, { type DexieOptions, type Table } from 'dexie'
import {
  PACKET_BYTE_LENGTH,
  STATUS_SEVERITY,
  WARSAW_MCZK_INSTANCE,
  decodeEventFromBytes,
  encodeEventToBytes,
  type AdministrativeInstance,
  type BreakerEvent,
  type EdgeProvenance,
  type InfrastructureNode,
  type LogicGate,
  type NodeSilhouette,
  type NodeType,
  type ResourceKind,
  type TransportChannel,
  type ZoneId,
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

/**
 * Atomically replaces uncommitted local outbox draft events with a new combined event frame.
 * Used only when a crew toggles status + resource on the same node while offline so the outbox
 * stays clean without duplicate draft spam.
 */
export async function replaceOutboxDraftEvents(
  supersededEventIds: readonly string[],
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
    if (supersededEventIds.length > 0) {
      await db.outbox.bulkDelete([...supersededEventIds])
      await db.events.bulkDelete([...supersededEventIds])
    }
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

/* -------------------------------------------------------------------- reset */

/** Wipes the event log and outbox back to the nominal baseline. An imported topology is kept. */
export async function resetDemoEvents(db: BreakerDexieDb = getBreakerDb()): Promise<void> {
  await db.transaction('rw', db.events, db.outbox, async () => {
    await db.events.clear()
    await db.outbox.clear()
  })
}

/* -------------------------------------------------------- topology override */

export type TopologyParseResult =
  | { readonly ok: true; readonly instance: AdministrativeInstance }
  | { readonly ok: false; readonly errors: readonly string[] }

// `Record<Union, true>` makes `tsc` fail here if a contract union gains a member.
const LEVELS: Record<AdministrativeInstance['level'], true> = { MCZK_CITY: true, PCZK_COUNTY: true }
const ZONE_IDS: Record<ZoneId, true> = { PRAGA_POLNOC: true, TARGOWEK: true, SRODMIESCIE: true }
const NODE_TYPES: Record<NodeType, true> = {
  SUBSTATION_GPZ: true,
  WATER_PUMP: true,
  TELECOM_LTE: true,
  MEDICAL: true,
  SHELTER: true,
  DISTRICT_HEATING: true,
  BACKUP_SOURCE: true,
}
const SILHOUETTES: Record<NodeSilhouette, true> = {
  HEXAGON: true,
  DIAMOND: true,
  TRIANGLE: true,
  SQUARE_CROSS: true,
  OCTAGON: true,
  CIRCLE_BOLT: true,
}
const RESOURCES: Record<ResourceKind, true> = { POWER: true, WATER: true, COMMS: true, HEAT: true }
const GATES: Record<LogicGate, true> = { AND: true, OR: true }
const PROVENANCES: Record<EdgeProvenance, true> = {
  OSM_ZONAL_MODEL: true,
  OPERATOR_GIS_CIM: true,
  FIELD_VERIFIED: true,
}

type JsonObject = Record<string, unknown>
type Report = (path: string, message: string) => void

const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const isMember = (v: unknown, set: object): boolean => typeof v === 'string' && Object.hasOwn(set, v)
const isNumberIn = (v: unknown, min: number, max: number): boolean =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max

function requireText(obj: JsonObject, keys: readonly string[], path: string, report: Report) {
  for (const key of keys) {
    if (!isText(obj[key])) report(`${path}${key}`, 'expected a non-empty string')
  }
}

function requireMember(obj: JsonObject, key: string, set: object, path: string, report: Report) {
  if (!isMember(obj[key], set)) {
    report(`${path}${key}`, `expected one of ${Object.keys(set).join(', ')}, got ${JSON.stringify(obj[key])}`)
  }
}

function requireNumber(obj: JsonObject, key: string, min: number, max: number, path: string, report: Report) {
  if (!isNumberIn(obj[key], min, max)) {
    const range = max === Infinity ? `>= ${min}` : `in ${min}..${max}`
    report(`${path}${key}`, `expected a number ${range}, got ${JSON.stringify(obj[key])}`)
  }
}

function requireList(obj: JsonObject, key: string, path: string, report: Report): unknown[] {
  const value = obj[key]
  if (Array.isArray(value) && value.length > 0) return value
  report(`${path}${key}`, 'expected a non-empty array')
  return []
}

/** Returns the declared zone IDs. */
function checkZones(root: JsonObject, report: Report): Set<unknown> {
  const declared = new Set<unknown>()
  requireList(root, 'zones', '', report).forEach((zone, i) => {
    const path = `zones[${i}].`
    if (!isObject(zone)) return report(`zones[${i}]`, 'expected an object')
    requireMember(zone, 'id', ZONE_IDS, path, report)
    requireText(zone, ['name'], path, report)
    requireNumber(zone, 'centerLat', -90, 90, path, report)
    requireNumber(zone, 'centerLng', -180, 180, path, report)
    if (declared.has(zone.id)) report(`${path}id`, `duplicate zone ${JSON.stringify(zone.id)}`)
    declared.add(zone.id)
  })
  return declared
}

function checkRule(rule: unknown, path: string, ownId: unknown, nodeIds: Set<unknown>, report: Report) {
  if (!isObject(rule)) return report(path, 'expected an object')
  const prefix = `${path}.`
  requireText(rule, ['ruleId'], prefix, report)
  requireMember(rule, 'resource', RESOURCES, prefix, report)
  requireMember(rule, 'gate', GATES, prefix, report)
  requireMember(rule, 'provenance', PROVENANCES, prefix, report)
  requireNumber(rule, 'localBufferMinutes', 0, Infinity, prefix, report)
  if (rule.notes !== undefined && typeof rule.notes !== 'string') report(`${prefix}notes`, 'expected a string')
  requireList(rule, 'inputNodeIds', prefix, report).forEach((inputId, i) => {
    const inputPath = `${prefix}inputNodeIds[${i}]`
    if (!nodeIds.has(inputId)) report(inputPath, `unknown node ${JSON.stringify(inputId)}`)
    else if (inputId === ownId) report(inputPath, 'a node cannot depend on itself')
  })
}

function checkNodes(root: JsonObject, zones: Set<unknown>, report: Report) {
  const nodes = requireList(root, 'nodes', '', report)
  const nodeIds = new Set<unknown>(nodes.filter(isObject).map((n) => n.id).filter(isText))
  const seenIds = new Set<unknown>()
  const seenNumericIds = new Set<unknown>()

  nodes.forEach((node, i) => {
    if (!isObject(node)) return report(`nodes[${i}]`, 'expected an object')
    const path = `nodes[${i}].`
    requireText(node, ['id', 'name', 'shortLabel'], path, report)
    if (seenIds.has(node.id)) report(`${path}id`, `duplicate node id ${JSON.stringify(node.id)}`)
    seenIds.add(node.id)

    // uint16 on the wire; 0 is not a valid node.
    requireNumber(node, 'numericId', 1, 65535, path, report)
    if (typeof node.numericId === 'number' && !Number.isInteger(node.numericId)) {
      report(`${path}numericId`, 'expected an integer')
    }
    if (seenNumericIds.has(node.numericId)) report(`${path}numericId`, `duplicate numericId ${node.numericId}`)
    seenNumericIds.add(node.numericId)

    if (!zones.has(node.zone)) report(`${path}zone`, `zone ${JSON.stringify(node.zone)} is not declared in zones`)
    requireMember(node, 'type', NODE_TYPES, path, report)
    requireMember(node, 'silhouette', SILHOUETTES, path, report)
    requireMember(node, 'defaultStatus', STATUS_SEVERITY, path, report)
    requireNumber(node, 'lat', -90, 90, path, report)
    requireNumber(node, 'lng', -180, 180, path, report)
    requireNumber(node, 'peopleAffected', 0, Infinity, path, report)
    requireNumber(node, 'criticalityWeight', 1, 100, path, report)
    for (const flag of ['canReceiveMobileGenerator', 'canReceiveWaterTanker']) {
      if (typeof node[flag] !== 'boolean') report(`${path}${flag}`, 'expected true or false')
    }

    if (!Array.isArray(node.dependencies)) return report(`${path}dependencies`, 'expected an array')
    node.dependencies.forEach((rule, j) => checkRule(rule, `${path}dependencies[${j}]`, node.id, nodeIds, report))
  })
}

/** Depth-first search for a dependency loop, which would feed a cascade back into itself. */
function findDependencyCycle(nodes: readonly InfrastructureNode[]): string[] | null {
  const inputs = new Map(nodes.map((n) => [n.id, n.dependencies.flatMap((r) => r.inputNodeIds)]))
  const cleared = new Set<string>()
  const trail: string[] = []

  const visit = (id: string): string[] | null => {
    const loopStart = trail.indexOf(id)
    if (loopStart !== -1) return [...trail.slice(loopStart), id]
    if (cleared.has(id)) return null
    trail.push(id)
    for (const next of inputs.get(id) ?? []) {
      const cycle = visit(next)
      if (cycle) return cycle
    }
    trail.pop()
    cleared.add(id)
    return null
  }

  for (const node of nodes) {
    const cycle = visit(node.id)
    if (cycle) return cycle
  }
  return null
}

/** Checks untrusted data against the `AdministrativeInstance` contract. */
export function validateAdministrativeInstance(value: unknown): TopologyParseResult {
  if (!isObject(value)) return { ok: false, errors: ['$: expected a JSON object (AdministrativeInstance)'] }
  const errors: string[] = []
  const report: Report = (path, message) => void errors.push(`${path}: ${message}`)

  requireText(value, ['instanceId', 'name', 'topologyVersion', 'lastUpdatedIso'], '', report)
  if (isText(value.lastUpdatedIso) && Number.isNaN(Date.parse(value.lastUpdatedIso))) {
    report('lastUpdatedIso', 'expected an ISO-8601 date')
  }
  requireMember(value, 'level', LEVELS, '', report)
  checkNodes(value, checkZones(value, report), report)
  if (errors.length > 0) return { ok: false, errors }

  const instance = value as unknown as AdministrativeInstance
  const cycle = findDependencyCycle(instance.nodes)
  if (cycle) return { ok: false, errors: [`nodes: dependency cycle ${cycle.join(' -> ')}`] }
  return { ok: true, instance }
}

const BYTE_ORDER_MARK = 0xfeff

/**
 * Validates and persists a custom topology (GIS/CIM export), fully offline.
 * On failure the previously active topology stays in place. Events are untouched.
 */
export async function importCustomTopologyJson(
  rawJson: string,
  db: BreakerDexieDb = getBreakerDb(),
): Promise<TopologyParseResult> {
  let parsed: unknown
  try {
    // Windows editors often prepend a byte-order mark that `JSON.parse` refuses.
    parsed = JSON.parse(rawJson.charCodeAt(0) === BYTE_ORDER_MARK ? rawJson.slice(1) : rawJson)
  } catch (err) {
    return { ok: false, errors: [`$: not valid JSON (${errorMessage(err)})`] }
  }
  const result = validateAdministrativeInstance(parsed)
  if (result.ok) await db.meta.put({ key: 'customTopology', value: result.instance })
  return result
}

/** The imported topology if a valid one is stored, otherwise the bundled Warsaw instance. */
export async function getActiveInstance(db: BreakerDexieDb = getBreakerDb()): Promise<AdministrativeInstance> {
  const row = await db.meta.get('customTopology')
  if (!row) return WARSAW_MCZK_INSTANCE
  const result = validateAdministrativeInstance(row.value)
  return result.ok ? result.instance : WARSAW_MCZK_INSTANCE
}

export async function clearCustomTopology(db: BreakerDexieDb = getBreakerDb()): Promise<void> {
  await db.meta.delete('customTopology')
}
