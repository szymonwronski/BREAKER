import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_EMERGENCY_ASSETS,
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  DEMO_SCENARIO_EVENTS,
  PACKET_BYTE_LENGTH,
  WARSAW_MCZK_INSTANCE,
  REQUESTABLE_RESOURCES,
  decodeBatchFromBytes,
  decodeEventFromBytes,
  decodeRequestSet,
  encodeBatchToBytes,
  encodeEventToBytes,
  encodeRequestSet,
  type BreakerEvent,
  type HybridLogicalClock,
  type ReconciledNodeState,
} from '../../../contracts/index.ts'
import {
  createConflictResolveEvent,
  createFieldEvent,
  decodeDispatchMeta,
  encodeDispatchMeta,
  observeHlc,
  reconcileEventLog,
  tickHlc,
} from '../crdt.ts'

const NODES = WARSAW_MCZK_INSTANCE.nodes
const T0 = Date.parse('2026-12-05T17:00:00Z')
const HQ_HLC: HybridLogicalClock = { wallTimeMs: T0 + 20 * 60_000, logicalCounter: 0, actorId: 1 }

const reconcile = (events: readonly BreakerEvent[]) => reconcileEventLog(NODES, events, DEFAULT_EMERGENCY_ASSETS)

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]]
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]),
  )
}

/** Deterministic PRNG (mulberry32) so shuffles are reproducible. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** All orderings must produce byte-identical serialized state (incl. key order). */
function expectOrderIndependent(events: readonly BreakerEvent[]): Record<string, ReconciledNodeState> {
  const baseline = reconcile(events)
  const serialized = JSON.stringify(baseline)
  for (const perm of permutations(events)) {
    expect(JSON.stringify(reconcile(perm))).toBe(serialized)
  }
  return baseline
}

function report(params: {
  node?: number
  status: BreakerEvent['status']
  buffer: number
  parent?: number
  actor: number
  minute: number
}): BreakerEvent {
  return createFieldEvent({
    nodeNumericId: params.node ?? 2,
    status: params.status,
    bufferMinutes: params.buffer,
    parentHash: params.parent ?? 0,
    hlc: { wallTimeMs: T0 + params.minute * 60_000, logicalCounter: 0, actorId: params.actor },
  }).event
}

function dispatch(assetNumericId: number, eta: number, parent: number): BreakerEvent {
  return createFieldEvent({
    eventType: 'DISPATCH_INTERVENTION',
    nodeNumericId: 2,
    status: 'DOWN',
    bufferMinutes: 360,
    parentHash: parent,
    payloadMeta: encodeDispatchMeta(assetNumericId, eta),
    hlc: { ...HQ_HLC, logicalCounter: assetNumericId },
  }).event
}

describe('AC-05: demo scenario, all 3! = 6 arrival orders', () => {
  test('every permutation yields identical reconciled state', () => {
    expect(permutations(DEMO_SCENARIO_EVENTS)).toHaveLength(6)
    expectOrderIndependent(DEMO_SCENARIO_EVENTS)
  })

  test('pompownia-praga is disputed: 0m pessimistic vs 40m optimistic', () => {
    const pump = reconcile(DEMO_SCENARIO_EVENTS)['pompownia-praga']!
    expect(pump.effectiveStatus).toBe('DOWN')
    expect(pump.overriddenBufferMinutes).toBe(0)
    expect(pump.latestHeadHash).toBe(DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.crc32)
    expect(pump.dispute).not.toBeNull()
    expect(pump.dispute!).toMatchObject({
      nodeId: 'pompownia-praga',
      nodeNumericId: 2,
      pessimisticStatus: 'DOWN',
      pessimisticBufferMinutes: 0,
      optimisticStatus: 'BACKUP',
      optimisticBufferMinutes: 40,
      downstreamRiskDeltaMinutes: 40,
    })
    expect(pump.dispute!.competingEvents.map((e) => e.eventId).sort()).toEqual(
      [DEMO_EVENT_2A_PUMP_OPTIMISTIC.eventId, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId].sort(),
    )
  })

  test('basement crew generator request is active', () => {
    expect(reconcile(DEMO_SCENARIO_EVENTS)['pompownia-praga']!.activeRequests).toEqual([
      {
        resource: 'MOBILE_GENERATOR',
        requestedByActorId: 102,
        eventId: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId,
        hlcWallTimeMs: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.hlc.wallTimeMs,
      },
    ])
  })

  test('GPZ Praga is DOWN without dispute; untouched nodes keep defaults', () => {
    const states = reconcile(DEMO_SCENARIO_EVENTS)
    expect(Object.keys(states)).toEqual(NODES.map((n) => n.id))
    expect(states['gpz-praga-polnoc']).toMatchObject({
      effectiveStatus: 'DOWN',
      overriddenBufferMinutes: 0,
      latestHeadHash: DEMO_EVENT_1_GPZ_DOWN.crc32,
      dispute: null,
    })
    expect(states['szpital-praski-dializy']).toEqual({
      nodeId: 'szpital-praski-dializy',
      nodeNumericId: NODES.find((n) => n.id === 'szpital-praski-dializy')!.numericId,
      effectiveStatus: 'UP',
      overriddenBufferMinutes: null,
      activeRequests: [],
      dispatchedAssetIds: [],
      latestHeadHash: 0,
      dispute: null,
    })
  })

  test('duplicates and 50 seeded shuffles are idempotent', () => {
    const baseline = JSON.stringify(reconcile(DEMO_SCENARIO_EVENTS))
    const rand = seededRandom(2026)
    for (let i = 0; i < 50; i++) {
      const withDupes = [...DEMO_SCENARIO_EVENTS, ...DEMO_SCENARIO_EVENTS.slice(0, 1 + (i % 3))]
      expect(JSON.stringify(reconcile(shuffle(withDupes, rand)))).toBe(baseline)
    }
  })

  test('AC-10: frames round-tripped through the 28-byte batch codec reconcile identically', () => {
    const wire = encodeBatchToBytes(DEMO_SCENARIO_EVENTS)
    expect(wire.byteLength).toBe(3 * PACKET_BYTE_LENGTH)
    expect(reconcile(decodeBatchFromBytes(wire))).toEqual(reconcile(DEMO_SCENARIO_EVENTS))
  })
})

describe('clock skew safety (no Last-Write-Wins)', () => {
  test('naive LWW would pick the skewed 40m patrol report; reconciler keeps 0m', () => {
    const pumpEvents = [DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT]
    const lwwWinner = [...pumpEvents].sort((a, b) => b.hlc.wallTimeMs - a.hlc.wallTimeMs)[0]!
    expect(lwwWinner.bufferMinutes).toBe(40)

    const pump = reconcile(pumpEvents)['pompownia-praga']!
    expect(pump.overriddenBufferMinutes).toBe(0)
    expect(pump.effectiveStatus).toBe('DOWN')
  })

  test('outcome does not change when either clock is skewed by hours', () => {
    const early = report({ status: 'BACKUP', buffer: 40, actor: 103, minute: -600 })
    const late = report({ status: 'DOWN', buffer: 0, actor: 102, minute: 600 })
    const skewedTheOtherWay = report({ status: 'BACKUP', buffer: 40, actor: 103, minute: 600 })
    const lateDownEarly = report({ status: 'DOWN', buffer: 0, actor: 102, minute: -600 })
    for (const pair of [[early, late], [skewedTheOtherWay, lateDownEarly]]) {
      const pump = reconcile(pair)['pompownia-praga']!
      expect(pump.dispute).toMatchObject({ pessimisticBufferMinutes: 0, optimisticBufferMinutes: 40 })
    }
  })
})

describe('AC-06: causal conflict resolution', () => {
  const dispute = reconcile(DEMO_SCENARIO_EVENTS)['pompownia-praga']!.dispute!

  test('resolving to crew #102 emits one 28-byte CONFLICT_RESOLVE closing both branches', () => {
    const chain = createConflictResolveEvent({
      dispute,
      chosenEventId: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId,
      hlc: HQ_HLC,
    })
    expect(chain).toHaveLength(1)
    const { event, bytes } = chain[0]!
    expect(bytes.byteLength).toBe(PACKET_BYTE_LENGTH)
    expect(decodeEventFromBytes(bytes)).toEqual(event)
    expect(event).toMatchObject({
      eventType: 'CONFLICT_RESOLVE',
      nodeNumericId: 2,
      status: 'DOWN',
      bufferMinutes: 0,
      requestedResource: 'MOBILE_GENERATOR',
      parentHash: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.crc32,
      payloadMeta: DEMO_EVENT_2A_PUMP_OPTIMISTIC.crc32,
    })

    const pump = expectOrderIndependent([...DEMO_SCENARIO_EVENTS, event])['pompownia-praga']!
    expect(pump.dispute).toBeNull()
    expect(pump.effectiveStatus).toBe('DOWN')
    expect(pump.overriddenBufferMinutes).toBe(0)
    expect(pump.latestHeadHash).toBe(event.crc32)
    // Request survives the resolve and stays attributed to the original basement crew.
    expect(pump.activeRequests).toEqual([
      {
        resource: 'MOBILE_GENERATOR',
        requestedByActorId: 102,
        eventId: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId,
        hlcWallTimeMs: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.hlc.wallTimeMs,
      },
    ])
  })

  test('resolving to patrol #103 adopts BACKUP 40m and drops the request', () => {
    const [resolve] = createConflictResolveEvent({
      dispute,
      chosenEventId: DEMO_EVENT_2A_PUMP_OPTIMISTIC.eventId,
      hlc: HQ_HLC,
    })
    const pump = reconcile([...DEMO_SCENARIO_EVENTS, resolve!.event])['pompownia-praga']!
    expect(pump).toMatchObject({ effectiveStatus: 'BACKUP', overriddenBufferMinutes: 40, dispute: null })
    expect(pump.activeRequests).toEqual([])
  })

  test('rejects a chosen event that is not a competing leaf', () => {
    expect(() =>
      createConflictResolveEvent({ dispute, chosenEventId: DEMO_EVENT_1_GPZ_DOWN.eventId, hlc: HQ_HLC }),
    ).toThrow(/not a competing leaf/)
  })

  test('3-way fork needs a 2-event chain; partial delivery keeps the dispute', () => {
    const a = report({ status: 'DOWN', buffer: 30, actor: 101, minute: 1 })
    const b = report({ status: 'BACKUP', buffer: 10, actor: 102, minute: 2 })
    const c = report({ status: 'UP', buffer: 90, actor: 103, minute: 3 })

    const forked = reconcile([a, b, c])['pompownia-praga']!
    expect(forked.dispute!.competingEvents).toHaveLength(3)
    // SPEC §1.3: bounds are independent per field, not "worst event wins".
    expect(forked.dispute).toMatchObject({
      pessimisticStatus: 'DOWN',
      pessimisticBufferMinutes: 10,
      optimisticStatus: 'UP',
      optimisticBufferMinutes: 90,
      downstreamRiskDeltaMinutes: 80,
    })
    expect(forked.effectiveStatus).toBe('DOWN')
    expect(forked.overriddenBufferMinutes).toBe(10)

    const chain = createConflictResolveEvent({ dispute: forked.dispute!, chosenEventId: b.eventId, hlc: HQ_HLC })
    expect(chain).toHaveLength(2)
    const [r1, r2] = chain.map((c) => c.event) as [BreakerEvent, BreakerEvent]
    expect(r2.parentHash).toBe(r1.crc32)
    expect(r1.parentHash).toBe(b.crc32)
    expect(r2.hlc.logicalCounter).toBeGreaterThan(r1.hlc.logicalCounter)

    const partial = reconcile([a, b, c, r1])['pompownia-praga']!
    expect(partial.dispute!.competingEvents).toHaveLength(2)

    const resolved = expectOrderIndependent([a, b, c, r1, r2])['pompownia-praga']!
    expect(resolved).toMatchObject({
      effectiveStatus: 'BACKUP',
      overriddenBufferMinutes: 10,
      latestHeadHash: r2.crc32,
      dispute: null,
    })
  })
})

describe('causal DAG edge cases', () => {
  test('linear chain A -> B -> C has no dispute and settles on C in any order', () => {
    const a = report({ status: 'BACKUP', buffer: 60, actor: 102, minute: 1 })
    const b = report({ status: 'CRITICAL', buffer: 20, actor: 102, minute: 2, parent: a.crc32 })
    const c = report({ status: 'UP', buffer: 0, actor: 101, minute: 3, parent: b.crc32 })
    const pump = expectOrderIndependent([a, b, c])['pompownia-praga']!
    expect(pump).toMatchObject({ effectiveStatus: 'UP', latestHeadHash: c.crc32, dispute: null })
  })

  test('a field report building on one branch does not hide the dispute', () => {
    const onTopOfPatrol = report({
      status: 'BACKUP',
      buffer: 35,
      actor: 103,
      minute: 16,
      parent: DEMO_EVENT_2A_PUMP_OPTIMISTIC.crc32,
    })
    const pump = expectOrderIndependent([...DEMO_SCENARIO_EVENTS, onTopOfPatrol])['pompownia-praga']!
    expect(pump.dispute!.competingEvents.map((e) => e.eventId).sort()).toEqual(
      [onTopOfPatrol.eventId, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId].sort(),
    )
    expect(pump.dispute).toMatchObject({ pessimisticBufferMinutes: 0, optimisticBufferMinutes: 35 })
  })

  test('an event whose parent has not arrived yet is a plain single leaf', () => {
    const orphan = report({ status: 'CRITICAL', buffer: 12, actor: 102, minute: 5, parent: 0xdeadbeef })
    const pump = reconcile([orphan])['pompownia-praga']!
    expect(pump).toMatchObject({ effectiveStatus: 'CRITICAL', overriddenBufferMinutes: 12, dispute: null })
  })

  test('malformed log where every event is closed falls back to treating all as competing', () => {
    const base = DEMO_EVENT_2A_PUMP_OPTIMISTIC
    const x: BreakerEvent = { ...base, eventId: 'ev-x', crc32: 1, parentHash: 2, bufferMinutes: 40 }
    const y: BreakerEvent = { ...base, eventId: 'ev-y', crc32: 2, parentHash: 1, status: 'DOWN', bufferMinutes: 0 }
    const pump = reconcile([x, y])['pompownia-praga']!
    expect(pump.dispute!.competingEvents).toHaveLength(2)
    expect(pump.effectiveStatus).toBe('DOWN')
  })

  test('events for unknown node IDs are ignored without throwing', () => {
    const ghost = report({ node: 999, status: 'DOWN', buffer: 0, actor: 101, minute: 1 })
    expect(reconcile([...DEMO_SCENARIO_EVENTS, ghost])).toEqual(reconcile(DEMO_SCENARIO_EVENTS))
  })

  test('empty inputs', () => {
    const states = reconcile([])
    expect(Object.values(states).every((s) => s.dispute === null && s.overriddenBufferMinutes === null)).toBe(true)
    expect(reconcileEventLog([], DEMO_SCENARIO_EVENTS)).toEqual({})
  })
})

describe('side-channel events', () => {
  test('dispatch during a conflict keeps the dispute and records the asset', () => {
    const d = dispatch(1, 14, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.crc32)
    const pump = expectOrderIndependent([...DEMO_SCENARIO_EVENTS, d])['pompownia-praga']!
    expect(pump.dispute).not.toBeNull()
    expect(pump.latestHeadHash).toBe(DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.crc32)
    expect(pump.dispatchedAssetIds).toEqual(['gen-mobilny-1'])
  })

  test('asset IDs fall back to asset-<n> without an asset list and are deduplicated', () => {
    const d1 = dispatch(2, 19, 0)
    const d1Again = createFieldEvent({
      eventType: 'DISPATCH_INTERVENTION',
      nodeNumericId: 2,
      status: 'DOWN',
      bufferMinutes: 360,
      parentHash: 0,
      payloadMeta: encodeDispatchMeta(2, 19),
      hlc: { ...HQ_HLC, wallTimeMs: HQ_HLC.wallTimeMs + 1 },
    }).event
    const states = reconcileEventLog(NODES, [d1, d1Again, dispatch(7, 5, 0)])
    expect(states['pompownia-praga']!.dispatchedAssetIds).toEqual(['asset-2', 'asset-7'])
    expect(states['pompownia-praga']!.effectiveStatus).toBe('UP')
  })

  test('EDGE_OVERRIDE events do not affect reconciled state', () => {
    const edge = createFieldEvent({
      eventType: 'EDGE_OVERRIDE',
      nodeNumericId: 2,
      status: 'UP',
      bufferMinutes: 0,
      parentHash: DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.crc32,
      payloadMeta: 1,
      hlc: HQ_HLC,
    }).event
    expect(reconcile([...DEMO_SCENARIO_EVENTS, edge])).toEqual(reconcile(DEMO_SCENARIO_EVENTS))
  })

  test('dispatch meta packs asset ID and ETA into one uint32', () => {
    const meta = encodeDispatchMeta(65535, 65535)
    expect(meta).toBe(0xffffffff)
    expect(decodeDispatchMeta(encodeDispatchMeta(1, 14))).toEqual({ numericAssetId: 1, etaMinutes: 14 })
    expect(() => encodeDispatchMeta(65536, 1)).toThrow(RangeError)
    expect(() => encodeDispatchMeta(1, -1)).toThrow(RangeError)
  })
})

describe('createFieldEvent (AC-04)', () => {
  test('produces an exact 28-byte frame that decodes back identically', () => {
    const { event, bytes } = createFieldEvent({
      nodeNumericId: 2,
      status: 'DOWN',
      requestedResource: 'MOBILE_GENERATOR',
      bufferMinutes: 0,
      parentHash: 0,
      hlc: { wallTimeMs: T0, logicalCounter: 3, actorId: 102 },
    })
    expect(bytes.byteLength).toBe(PACKET_BYTE_LENGTH)
    expect(decodeEventFromBytes(bytes)).toEqual(event)
    expect(event.eventType).toBe('RESOURCE_REQUEST')
    expect(report({ status: 'UP', buffer: 0, actor: 1, minute: 0 }).eventType).toBe('STATUS_REPORT')
  })

  test('rejects out-of-range fields instead of silently clamping', () => {
    const base = { nodeNumericId: 2, status: 'UP' as const, bufferMinutes: 0, parentHash: 0, hlc: HQ_HLC }
    expect(() => createFieldEvent({ ...base, bufferMinutes: 70_000 })).toThrow(RangeError)
    expect(() => createFieldEvent({ ...base, bufferMinutes: 1.5 })).toThrow(RangeError)
    expect(() => createFieldEvent({ ...base, nodeNumericId: 0 })).toThrow(RangeError)
    expect(() => createFieldEvent({ ...base, hlc: { ...HQ_HLC, actorId: 0 } })).toThrow(RangeError)
  })
})

describe('Hybrid Logical Clock', () => {
  test('tickHlc starts at the wall clock and never moves backwards', () => {
    const first = tickHlc(null, T0, 102)
    expect(first).toEqual({ wallTimeMs: T0, logicalCounter: 0, actorId: 102 })
    const sameMs = tickHlc(first, T0, 102)
    expect(sameMs).toEqual({ wallTimeMs: T0, logicalCounter: 1, actorId: 102 })
    const clockJumpedBack = tickHlc(sameMs, T0 - 60_000, 102)
    expect(clockJumpedBack).toEqual({ wallTimeMs: T0, logicalCounter: 2, actorId: 102 })
    expect(tickHlc(clockJumpedBack, T0 + 5, 102)).toEqual({ wallTimeMs: T0 + 5, logicalCounter: 0, actorId: 102 })
  })

  test('8-bit counter overflow borrows 1 ms to stay strictly monotonic', () => {
    expect(tickHlc({ wallTimeMs: T0, logicalCounter: 255, actorId: 1 }, T0, 1)).toEqual({
      wallTimeMs: T0 + 1,
      logicalCounter: 0,
      actorId: 1,
    })
  })

  test('observeHlc adopts a skewed-ahead remote clock so the next local event orders after it', () => {
    const skewedRemote = { wallTimeMs: T0 + 5 * 60_000, logicalCounter: 4, actorId: 103 }
    const local = { wallTimeMs: T0, logicalCounter: 9, actorId: 1 }
    expect(observeHlc(local, skewedRemote, T0 + 1000, 1)).toEqual({
      wallTimeMs: skewedRemote.wallTimeMs,
      logicalCounter: 5,
      actorId: 1,
    })
    expect(observeHlc(null, skewedRemote, T0, 1)).toEqual({
      wallTimeMs: skewedRemote.wallTimeMs,
      logicalCounter: 5,
      actorId: 1,
    })
  })

  test('observeHlc uses the physical clock when it is ahead of both', () => {
    const remote = { wallTimeMs: T0, logicalCounter: 7, actorId: 103 }
    expect(observeHlc({ wallTimeMs: T0, logicalCounter: 2, actorId: 1 }, remote, T0 + 10, 1)).toEqual({
      wallTimeMs: T0 + 10,
      logicalCounter: 0,
      actorId: 1,
    })
  })

  test('observeHlc on equal walls takes max counter + 1', () => {
    const remote = { wallTimeMs: T0, logicalCounter: 7, actorId: 103 }
    expect(observeHlc({ wallTimeMs: T0, logicalCounter: 2, actorId: 1 }, remote, T0 - 50, 1)).toEqual({
      wallTimeMs: T0,
      logicalCounter: 8,
      actorId: 1,
    })
    expect(observeHlc({ wallTimeMs: T0, logicalCounter: 12, actorId: 1 }, remote, T0, 1).logicalCounter).toBe(13)
  })
})

describe('a facility can need several resources at once (request sets)', () => {
  const needs = (resources: BreakerEvent['requestedResource'][], parent = 0, actor = 102, minute = 5) =>
    createFieldEvent({
      nodeNumericId: 4,
      status: 'BACKUP',
      bufferMinutes: 30,
      requestedResources: resources,
      parentHash: parent,
      hlc: { wallTimeMs: T0 + minute * 60_000, logicalCounter: 0, actorId: actor },
    })

  test('generator + tanker + crew travel in one 28-byte frame and all become active requests', () => {
    const { event, bytes } = needs(['REPAIR_CREW', 'MOBILE_GENERATOR', 'WATER_TANKER'])
    expect(bytes.byteLength).toBe(PACKET_BYTE_LENGTH)
    expect(event.eventType).toBe('RESOURCE_REQUEST')
    // The most urgent need sits in the status byte (what the radio code and old readers see).
    expect(event.requestedResource).toBe('MOBILE_GENERATOR')
    expect(decodeRequestSet(decodeEventFromBytes(bytes))).toEqual(['MOBILE_GENERATOR', 'WATER_TANKER', 'REPAIR_CREW'])

    const state = reconcile([event])['szpital-praski-dializy']!
    expect(state.activeRequests.map((r) => r.resource)).toEqual(['MOBILE_GENERATOR', 'WATER_TANKER', 'REPAIR_CREW'])
    expect(new Set(state.activeRequests.map((r) => r.requestedByActorId))).toEqual(new Set([102]))
  })

  test('a single need stays byte-identical to a v1 frame (payloadMeta 0)', () => {
    const viaSet = needs(['WATER_TANKER'])
    const legacy = createFieldEvent({
      nodeNumericId: 4,
      status: 'BACKUP',
      bufferMinutes: 30,
      requestedResource: 'WATER_TANKER',
      parentHash: 0,
      hlc: viaSet.event.hlc,
    })
    expect(viaSet.event.payloadMeta).toBe(0)
    expect([...viaSet.bytes]).toEqual([...legacy.bytes])
    expect(encodeRequestSet([])).toEqual({ requestedResource: 'NONE', payloadMeta: 0 })
    expect(encodeRequestSet(['NONE', 'DIESEL_FUEL', 'DIESEL_FUEL'])).toEqual({ requestedResource: 'DIESEL_FUEL', payloadMeta: 0 })
  })

  test('every subset of the 4 needs round-trips through the wire codec', () => {
    for (let mask = 0; mask < 1 << REQUESTABLE_RESOURCES.length; mask++) {
      const set = REQUESTABLE_RESOURCES.filter((_, i) => (mask & (1 << i)) !== 0)
      const { bytes } = needs([...set].reverse())
      expect(decodeRequestSet(decodeEventFromBytes(bytes))).toEqual(set)
    }
  })

  test('payloadMeta is a request set only on status / request frames and only with known bits', () => {
    const base = { requestedResource: 'DIESEL_FUEL' as const }
    expect(decodeRequestSet({ ...base, eventType: 'DISPATCH_INTERVENTION', payloadMeta: 0b0101 })).toEqual(['DIESEL_FUEL'])
    expect(decodeRequestSet({ ...base, eventType: 'CONFLICT_RESOLVE', payloadMeta: 0b1111 })).toEqual(['DIESEL_FUEL'])
    expect(decodeRequestSet({ ...base, eventType: 'STATUS_REPORT', payloadMeta: 0xdead_0005 })).toEqual(['DIESEL_FUEL'])
    expect(decodeRequestSet({ requestedResource: 'NONE', eventType: 'STATUS_REPORT', payloadMeta: 0 })).toEqual([])
    expect(() =>
      createFieldEvent({
        nodeNumericId: 4,
        status: 'DOWN',
        bufferMinutes: 0,
        requestedResources: ['MOBILE_GENERATOR', 'WATER_TANKER'],
        payloadMeta: 7,
        parentHash: 0,
        hlc: HQ_HLC,
      }),
    ).toThrow(RangeError)
  })

  test('a newer report without needs clears them; resolving a dispute keeps the winner\'s full set', () => {
    const first = needs(['MOBILE_GENERATOR', 'WATER_TANKER'])
    const cleared = needs([], first.event.crc32, 102, 6)
    expect(reconcile([first.event, cleared.event])['szpital-praski-dializy']!.activeRequests).toEqual([])

    const patrol = createFieldEvent({
      nodeNumericId: 4,
      status: 'BACKUP',
      bufferMinutes: 60,
      parentHash: 0,
      hlc: { wallTimeMs: T0 + 7 * 60_000, logicalCounter: 0, actorId: 103 },
    })
    const disputed = reconcile([first.event, patrol.event])['szpital-praski-dializy']!
    expect(disputed.dispute!.competingEvents).toHaveLength(2)
    const chain = createConflictResolveEvent({ dispute: disputed.dispute!, chosenEventId: first.event.eventId, hlc: HQ_HLC })
    const resolved = expectOrderIndependent([first.event, patrol.event, ...chain.map((c) => c.event)])['szpital-praski-dializy']!
    expect(resolved.dispute).toBeNull()
    expect(resolved.activeRequests).toEqual([
      { resource: 'MOBILE_GENERATOR', requestedByActorId: 102, eventId: first.event.eventId, hlcWallTimeMs: first.event.hlc.wallTimeMs },
      { resource: 'WATER_TANKER', requestedByActorId: 102, eventId: first.event.eventId, hlcWallTimeMs: first.event.hlc.wallTimeMs },
    ])
  })
})

describe('Safety-First buffer bound ignores UP leaves (they carry no buffer)', () => {
  test('BACKUP 40m vs a concurrent "Sprawny" (UP 0m) stays BACKUP 40m, not a T+0 failure', () => {
    const backup = report({ status: 'BACKUP', buffer: 40, actor: 103, minute: 9 })
    const healthy = report({ status: 'UP', buffer: 0, actor: 102, minute: 10 })
    const state = expectOrderIndependent([backup, healthy])['pompownia-praga']!
    expect(state.dispute).toMatchObject({
      pessimisticStatus: 'BACKUP',
      pessimisticBufferMinutes: 40,
      optimisticStatus: 'UP',
      optimisticBufferMinutes: 40,
    })
    expect(state.overriddenBufferMinutes).toBe(40)
  })

  test('only UP leaves: the buffer bound still comes from them (the engine ignores it for UP)', () => {
    const a = report({ status: 'UP', buffer: 0, actor: 101, minute: 1 })
    const b = report({ status: 'UP', buffer: 360, actor: 102, minute: 2 })
    expect(reconcile([a, b])['pompownia-praga']).toMatchObject({ effectiveStatus: 'UP', overriddenBufferMinutes: 0 })
  })

  test('a malformed foreign frame with payloadMeta bits still reconciles (no request set read)', () => {
    const foreign = encodeEventToBytes({
      protocolVersion: 1,
      eventType: 'STATUS_REPORT',
      nodeNumericId: 2,
      status: 'DOWN',
      requestedResource: 'NONE',
      bufferMinutes: 0,
      hlc: HQ_HLC,
      parentHash: 0,
      payloadMeta: 0xffff_ffff,
    }).event
    expect(reconcile([foreign])['pompownia-praga']!.activeRequests).toEqual([])
  })
})
