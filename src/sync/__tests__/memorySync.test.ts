import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  WARSAW_MCZK_INSTANCE,
} from '../../../contracts/index.ts'
import { deriveBreakerState } from '../breakerCore.ts'
import { encodeOutboxQrPayload, radioCodeForEvent } from '../qr.ts'

// DOM globals must be registered before React / Testing Library load (AGENTS.md §8).
GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { createMemoryStore, createMemoryBreakerSync } = await import('../memoryBreakerSync.ts')
const { applyDemoUi, demoScenario, parseDemoStep } = await import('../demoScenario.ts')
const {
  RELAY_SESSION_STORAGE_KEY,
  ROOM_SESSION_STORAGE_KEY,
  createBreakerSync,
  resolveRelayUrl,
  roleForPath,
} = await import('../createBreakerSync.ts')
const { BreakerSyncProvider } = await import('../BreakerSyncProvider.tsx')
const { useBreakerSync } = await import('../useBreakerSync.ts')
const { buildMapModel } = await import('../../hq/map/mapModel.ts')

type Store = ReturnType<typeof createMemoryStore>
type Step = Parameters<typeof demoScenario>[0]

const RADIO_CODE = 'BRK1-N002-G000-90D5'
const PUMP = 'pompownia-praga'
const OSIR = 'schron-osir-targowek'
const HOSPITAL = 'szpital-praski-dializy'
const LTE = 'lte-praga-centralna'
const POZ = 'przychodnia-jagiellonska'
const SP50 = 'schron-sp50-praga'
const PLAN = ['gen-mobilny-1->pompownia-praga', 'gen-mobilny-2->lte-praga-centralna']

/** What a screen would see: the store's log derived with the current UI state. */
function view(store: Store) {
  const snapshot = store.getSnapshot()
  const ui = useUiStore.getState()
  const derived = deriveBreakerState({
    instance: snapshot.instance,
    events: snapshot.events,
    scrubberMinute: ui.scrubberMinute,
    zoneFilter: ui.selectedZone,
  })
  return { ...snapshot, ...derived }
}

type View = ReturnType<typeof view>

const failsAt = (v: View, id: string, result: 'simulationResult' | 'previewResult' | 'catalogBaselineResult' = 'simulationResult') =>
  v[result].nodeForecasts[id]!.failsAtMinute

const planOf = (placements: View['optimalPlan']['placements']) => placements.map((p) => `${p.assetId}->${p.targetNodeId}`).sort()

function load(step: Step, role: 'HQ' | 'FIELD' = 'HQ') {
  const scenario = demoScenario(step, role)
  applyDemoUi(scenario)
  return createMemoryStore({ role, initial: scenario })
}

/** Runs a transition plus the recomputation a screen would trigger, and returns how long it took. */
async function timed(store: Store, transition: () => unknown): Promise<number> {
  const t0 = performance.now()
  await transition()
  view(store)
  return performance.now() - t0
}

beforeAll(() => {
  // Warm up the JIT before any timing (same budget method as scripts/spike.ts).
  for (let i = 0; i < 20; i++) view(load(8))
})

afterEach(() => {
  rtl.cleanup()
  useUiStore.getState().resetUi()
  useUiStore.setState({ activeCrewId: 102 })
})

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

describe('?step= scenarios on /hq (docs/DEMO.md numbers)', () => {
  test('only a single digit selects a step', () => {
    expect([0, 3, 9].map((n) => parseDemoStep(`?step=${n}`))).toEqual([0, 3, 9])
    for (const search of ['', '?mem=1', '?step=', '?step=10', '?step=-1', '?step=3.5', '?step=abc']) {
      expect({ search, step: parseDemoStep(search) }).toEqual({ search, step: null })
    }
  })

  test.each([0, 1] as const)('step %i: HQ has received nothing yet', (step) => {
    const v = view(load(step))
    expect(v.events).toHaveLength(0)
    expect(v.simulationResult.urgencyQueue).toHaveLength(0)
    expect(v.optimalPlan.placements).toHaveLength(0)
    expect(useUiStore.getState().selectedNodeId).toBe(step === 0 ? HOSPITAL : null)
  })

  test.each([2, 3] as const)('step %i: the GPZ cascade after the 28 B blip', (step) => {
    const v = view(load(step))
    expect([PUMP, OSIR, HOSPITAL, LTE].map((id) => failsAt(v, id))).toEqual([18, 55, 65, 82])
    expect(v.simulationResult.commsBlackoutHorizonMinute).toBe(82)
    expect(planOf(v.optimalPlan.placements)).toEqual(PLAN)
    expect(v.telemetry.lastSyncedByteCount).toBe(28)
    expect(useUiStore.getState().scrubberMinute).toBe(step === 3 ? 90 : 0)
    expect(v.simulationResult.evaluatedAtMinute).toBe(step === 3 ? 90 : 0)
  })

  test('step 4: only the patrol report has arrived, so HQ still believes 40 minutes', () => {
    const v = view(load(4))
    expect(v.conflicts).toHaveLength(0)
    expect(failsAt(v, PUMP)).toBe(40)
    expect(failsAt(v, HOSPITAL)).toBe(87)
  })

  test.each([5, 6] as const)('step %i: the basement report conflicts and the hospital drops to 47', (step) => {
    const v = view(load(step))
    expect(v.conflicts.map((c) => c.nodeId)).toEqual([PUMP])
    expect(failsAt(v, HOSPITAL)).toBe(47)
    expect(failsAt(v, HOSPITAL, 'catalogBaselineResult')).toBe(65)
    expect(v.simulationResult.nodeForecasts[HOSPITAL]!.optimisticFailsAtMinute).toBe(87)
    expect(failsAt(v, LTE)).toBe(82)
    expect(planOf(v.optimalPlan.placements)).toEqual(PLAN)
    expect(v.telemetry.lastTransportUsed).toBe('QR_AIRGAP')
    expect(useUiStore.getState().activeDrawer).toBe(step === 5 ? 'AIRGAP_IN' : 'CONFLICT')
  })

  test('step 7: resolved, previewing the plan: what is saved, delayed and out of reach', () => {
    const v = view(load(7))
    expect(v.conflicts).toHaveLength(0)
    expect(failsAt(v, HOSPITAL)).toBe(47)
    expect(planOf(v.optimalPlan.placements)).toEqual(PLAN)
    expect(v.optimalPlan.placements.map((p) => p.arrivalMarginMinutes)).toEqual([33, 63])
    expect([HOSPITAL, LTE, POZ, SP50, OSIR].map((id) => failsAt(v, id, 'previewResult'))).toEqual([null, null, 95, 120, 55])
    expect(v.previewResult.commsBlackoutHorizonMinute).toBeNull()
    expect(v.simulationResult.commsBlackoutHorizonMinute).toBe(82)
    expect(useUiStore.getState().isPlanOpen).toBe(true)
  })

  test.each([8, 9] as const)('step %i: dispatched, the blackout is gone and the margins survive', (step) => {
    const v = view(load(step))
    expect([HOSPITAL, LTE].map((id) => failsAt(v, id))).toEqual([null, null])
    expect(failsAt(v, OSIR)).toBe(55)
    expect(v.simulationResult.commsBlackoutHorizonMinute).toBeNull()
    expect(planOf(v.dispatchedPlacements)).toEqual(PLAN)
    expect(v.dispatchedPlacements.map((p) => [p.etaMinutes, p.etaMinutes + p.arrivalMarginMinutes, p.arrivalMarginMinutes])).toEqual([
      [14, 47, 33],
      [19, 82, 63],
    ])
    expect(v.optimalPlan.placements).toHaveLength(0)
    expect(v.telemetry.lastSyncedByteCount).toBe(56)
    expect(useUiStore.getState().scrubberMinute).toBe(step === 9 ? 240 : 0)
    expect(v.simulationResult.nodeForecasts[HOSPITAL]!.statusAtScrubber).not.toBe('DOWN')
  })

  test('scenarios are deterministic', () => {
    expect(demoScenario(9, 'HQ').events.map((e) => e.eventId)).toEqual(demoScenario(9, 'HQ').events.map((e) => e.eventId))
  })
})

describe('?step= scenarios on /field', () => {
  test.each([
    [0, 0, 0, true],
    [1, 1, 1, true],
    [2, 1, 0, true],
    [3, 1, 0, true],
    [4, 2, 1, true],
    [5, 2, 1, true],
    [6, 2, 1, true],
    [7, 2, 1, true],
    [8, 6, 0, false],
    [9, 6, 0, false],
  ] as const)('step %i: %i events, %i queued, offline %p', (step, events, queued, offline) => {
    const v = view(load(step, 'FIELD'))
    expect([v.events.length, v.outboxEventIds.length, v.telemetry.simulatedOffline]).toEqual([events, queued, offline])
    expect(v.telemetry.outboxByteLength).toBe(queued * 28)
  })

  test('steps 1-3 are crew 101; step 4 holds the basement report with its radio code; step 8 has the mission', () => {
    for (const step of [1, 2, 3] as const) {
      load(step, 'FIELD')
      expect({ step, crew: useUiStore.getState().activeCrewId }).toEqual({ step, crew: 101 })
    }
    const basement = view(load(4, 'FIELD'))
    expect(useUiStore.getState().activeCrewId).toBe(102)
    expect(basement.outboxEventIds).toEqual([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId])
    expect(radioCodeForEvent(DEMO_EVENT_2B_PUMP_DEAD_CONFLICT)).toMatchObject({ ok: true, code: RADIO_CODE })
    const mission = view(load(8, 'FIELD')).dispatchedPlacements.find((p) => p.targetNodeId === PUMP)!
    expect([mission.assetId, mission.etaMinutes, mission.arrivalMarginMinutes]).toEqual(['gen-mobilny-1', 14, 33])
  })
})

describe('memory store actions', () => {
  test('the whole click path, QR in the middle, each transition under 10 ms', async () => {
    const store = createMemoryStore()
    const times: number[] = []
    const step = async (transition: () => unknown) => void times.push(await timed(store, transition))

    await step(() => store.actions.ingestEvents([DEMO_EVENT_1_GPZ_DOWN], 'BROADCAST_CHANNEL'))
    expect([PUMP, OSIR, HOSPITAL, LTE].map((id) => failsAt(view(store), id))).toEqual([18, 55, 65, 82])
    await step(() => useUiStore.getState().setScrubberMinute(90))
    await step(() => store.actions.ingestEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC], 'BROADCAST_CHANNEL'))
    const qr = encodeOutboxQrPayload([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT])
    if (!qr.ok) throw new Error(qr.error)
    await step(async () => expect((await store.actions.ingestQrPayload(qr.payload)).ok).toBe(true))
    expect(failsAt(view(store), HOSPITAL)).toBe(47)

    const basement = view(store).conflicts[0]!.competingEvents.find((e) => e.status === 'DOWN')!
    await step(async () => expect(await store.actions.resolveConflict(PUMP, basement.eventId)).toHaveLength(1))
    expect(view(store).conflicts).toHaveLength(0)
    expect(planOf(view(store).optimalPlan.placements)).toEqual(PLAN)

    await step(async () => expect(await store.actions.dispatchPlan(view(store).optimalPlan)).toHaveLength(2))
    expect(view(store).simulationResult.commsBlackoutHorizonMinute).toBeNull()
    expect(failsAt(view(store), HOSPITAL)).toBeNull()
    expect(store.getSnapshot().telemetry).toMatchObject({ lastSyncedByteCount: 56, outboxEventCount: 0 })

    await step(() => store.actions.resetDemo())
    expect(store.getSnapshot().events).toHaveLength(0)
    expect(useUiStore.getState().scrubberMinute).toBe(0)

    // Each time covers the action and the one recomputation a screen would trigger.
    expect(times).toHaveLength(7)
    expect(times.filter((ms) => ms >= 10)).toEqual([])
  })

  test('radio path (NOTES §1.1): the VHF code alone moves Szpital Praski to 47, and dispatch rescues it', async () => {
    const store = load(4)
    const result = await store.actions.ingestRadioCode(RADIO_CODE)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.event.parentHash).toBe(0)
    expect(view(store).conflicts.map((c) => c.nodeId)).toEqual([PUMP])
    expect(failsAt(view(store), HOSPITAL)).toBe(47)
    expect(planOf(view(store).optimalPlan.placements)).toEqual(PLAN)
    await store.actions.dispatchPlan(view(store).optimalPlan)
    expect(failsAt(view(store), HOSPITAL)).toBeNull()
    expect(view(store).simulationResult.commsBlackoutHorizonMinute).toBeNull()
  })

  test('bad radio codes and QR payloads are refused without touching the log', async () => {
    const store = createMemoryStore()
    expect((await store.actions.ingestRadioCode('BRK1-N002-G000-0000')).ok).toBe(false)
    expect((await store.actions.ingestQrPayload('not a payload')).ok).toBe(false)
    expect(store.getSnapshot().events).toHaveLength(0)
  })

  test('offline reports queue 28 B each; a blip sends them and goes offline again', async () => {
    const store = createMemoryStore({ role: 'FIELD' })
    store.actions.setSimulatedOffline(true)
    const report = await store.actions.reportNodeStatus({ nodeId: PUMP, status: 'DOWN', bufferMinutes: 0 })
    expect(report.hlc.actorId).toBe(102)
    const request = await store.actions.requestResource({ nodeId: PUMP, resource: 'MOBILE_GENERATOR' })
    expect(request).toMatchObject({ eventType: 'RESOURCE_REQUEST', status: 'DOWN', parentHash: report.crc32 })
    expect(store.getSnapshot().telemetry).toMatchObject({ outboxEventCount: 2, outboxByteLength: 56, lastSyncedByteCount: 0 })

    const blip = await store.actions.trigger2gBlip(0)
    expect(blip).toEqual({ sentBytes: 56, receivedBytes: 0, transportsUsed: ['BROADCAST_CHANNEL'] })
    expect(store.getSnapshot().telemetry).toMatchObject({ outboxEventCount: 0, simulatedOffline: true, blipActive: false })

    await store.actions.reportNodeStatus({ nodeId: LTE, status: 'BACKUP', bufferMinutes: 30 })
    expect(await store.actions.markOutboxSynced()).toBe(1)
    await store.actions.reportNodeStatus({ nodeId: LTE, status: 'DOWN', bufferMinutes: 0 })
    store.actions.setSimulatedOffline(false)
    expect(store.getSnapshot().outboxEventIds).toHaveLength(0)
    expect(store.getSnapshot().events).toHaveLength(4)
  })

  test('a blip on an online link still shows as a blip', async () => {
    const store = createMemoryStore()
    const done = store.actions.trigger2gBlip(5)
    expect(store.getSnapshot().telemetry.blipActive).toBe(true)
    expect(await done).toEqual({ sentBytes: 0, receivedBytes: 0, transportsUsed: [] })
    expect(store.getSnapshot().telemetry).toMatchObject({ blipActive: false, simulatedOffline: false })
  })

  test('dispatching the same plan twice adds nothing the second time', async () => {
    const store = load(7)
    const plan = view(store).optimalPlan
    expect(await store.actions.dispatchPlan(plan)).toHaveLength(2)
    expect(await store.actions.dispatchPlan(plan)).toHaveLength(0)
    expect(view(store).dispatchedPlacements).toHaveLength(2)
  })

  test('online reports are delivered at once; duplicates and corrupt frames are reported, not stored', async () => {
    const store = createMemoryStore()
    await store.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'DOWN', bufferMinutes: 0 })
    expect(store.getSnapshot().telemetry).toMatchObject({ outboxEventCount: 0, lastSyncedByteCount: 28 })

    await store.actions.ingestEvents([DEMO_EVENT_1_GPZ_DOWN], 'BROADCAST_CHANNEL')
    const again = await store.actions.ingestEvents(
      [DEMO_EVENT_1_GPZ_DOWN, new Uint8Array(27), new Uint8Array(28), { ...DEMO_EVENT_2A_PUMP_OPTIMISTIC, bufferMinutes: 1 }],
      'QR_AIRGAP',
    )
    expect(again.inserted).toHaveLength(0)
    expect(again.duplicateEventIds).toEqual([DEMO_EVENT_1_GPZ_DOWN.eventId])
    expect(again.rejected.map((r) => r.index)).toEqual([1, 2, 3])
    expect(store.getSnapshot().events).toHaveLength(2)
    await expect(store.actions.reportNodeStatus({ nodeId: 'nope', status: 'UP', bufferMinutes: 0 })).rejects.toThrow('nope')
    await expect(store.actions.resolveConflict(PUMP, 'x')).rejects.toThrow('no active CRDT dispute')
  })

  test('a new local event sorts after a scenario log even if the device clock is behind it', async () => {
    const scenario = demoScenario(8, 'HQ')
    const store = createMemoryStore({ initial: scenario, now: () => 0 })
    const event = await store.actions.reportNodeStatus({ nodeId: PUMP, status: 'UP', bufferMinutes: 0 })
    expect(store.getSnapshot().events.at(-1)!.eventId).toBe(event.eventId)
  })

  test('topology: validate changes nothing, import swaps the instance and clears the log, bad files keep both', async () => {
    const store = load(8)
    const custom = JSON.stringify({ ...WARSAW_MCZK_INSTANCE, instanceId: 'pczk-klodzko', level: 'PCZK_COUNTY' })
    expect(store.actions.validateTopologyJson(custom).ok).toBe(true)
    expect(store.getSnapshot().instance.instanceId).toBe('mczk-warszawa')
    expect((await store.actions.importTopologyJson('{bad')).ok).toBe(false)
    expect(store.getSnapshot().events.length).toBeGreaterThan(0)
    expect((await store.actions.importTopologyJson(`${String.fromCharCode(0xfeff)}${custom}`)).ok).toBe(true)
    expect(store.getSnapshot().instance.instanceId).toBe('pczk-klodzko')
    expect(store.getSnapshot().events).toHaveLength(0)
  })
})

describe('provider and factory', () => {
  test('useBreakerSync() refuses to run without a provider', () => {
    const quiet = console.error
    console.error = () => {}
    try {
      expect(() => rtl.renderHook(() => useBreakerSync())).toThrow('<BreakerSyncProvider>')
    } finally {
      console.error = quiet
    }
  })

  test('inside the provider it follows the log and the scrubber', async () => {
    const implementation = createMemoryBreakerSync()
    const { result } = rtl.renderHook(() => useBreakerSync(), {
      wrapper: ({ children }) => createElement(BreakerSyncProvider, { implementation, children }),
    })
    expect(result.current.simulationResult.urgencyQueue).toHaveLength(0)
    await rtl.act(async () => {
      await result.current.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'DOWN', bufferMinutes: 0 })
    })
    expect(result.current.simulationResult.nodeForecasts[PUMP]!.failsAtMinute).toBe(18)
    rtl.act(() => useUiStore.getState().setScrubberMinute(90))
    expect(result.current.simulationResult.nodeForecasts[PUMP]!.statusAtScrubber).toBe('DOWN')
  })

  test('the factory picks the implementation from the URL', () => {
    sessionStorage.removeItem(RELAY_SESSION_STORAGE_KEY)
    sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY)
    const at = (pathname: string, search = '') => createBreakerSync({ protocol: 'https:', hostname: 'localhost', pathname, search })
    expect(['/', '/hq', '/field', '/field/node/2', '/fieldwork'].map(roleForPath)).toEqual(['HQ', 'HQ', 'FIELD', 'FIELD', 'HQ'])
    expect(at('/hq').kind).toBe('dexie')
    expect(at('/hq', '?step=99').kind).toBe('dexie')
    expect(at('/field', '?mem=1').kind).toBe('memory')
    expect(at('/hq', '?step=6').kind).toBe('memory')
    expect(useUiStore.getState().activeDrawer).toBe('CONFLICT')
  })

  test('resolveRelayUrl respects ?room=, ?relay=, sessionStorage persistence, and safe VITE_RELAY_URL gating', () => {
    sessionStorage.removeItem(RELAY_SESSION_STORAGE_KEY)
    sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY)
    const loc = (pathname: string, search = '') => ({ protocol: 'https:', hostname: 'breaker.local', pathname, search })

    // 1) Explicit option wins over everything
    expect(resolveRelayUrl(loc('/hq', '?relay=wss://query.example&room=bhl'), { relayUrl: 'ws://explicit:8787' })).toBe('ws://explicit:8787')
    expect(resolveRelayUrl(loc('/hq', '?relay=wss://query.example&room=bhl'), { relayUrl: null })).toBeNull()

    // 2) Public deployment safety: VITE_RELAY_URL is NEVER auto-connected without ?room= or ?relay=
    expect(resolveRelayUrl(loc('/hq'), { envRelayUrl: 'wss://env-relay.example.com' })).toBeNull()
    expect(resolveRelayUrl(loc('/field'), { envRelayUrl: 'wss://env-relay.example.com' })).toBeNull()

    // 3) ?room=bhl + VITE_RELAY_URL connects to that room and persists across /field -> /field/node/2 -> /hq
    expect(resolveRelayUrl(loc('/field', '?room=bhl'), { envRelayUrl: 'wss://env-relay.example.com' })).toBe(
      'wss://env-relay.example.com/?room=bhl',
    )
    expect(sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY)).toBe('bhl')
    expect(resolveRelayUrl(loc('/field/node/2'), { envRelayUrl: 'wss://env-relay.example.com' })).toBe(
      'wss://env-relay.example.com/?room=bhl',
    )
    expect(resolveRelayUrl(loc('/hq'), { envRelayUrl: 'wss://env-relay.example.com' })).toBe(
      'wss://env-relay.example.com/?room=bhl',
    )

    // 4) ?room=0 / ?room=off clears sessionStorage and drops back to local mode
    expect(resolveRelayUrl(loc('/hq', '?room=0'), { envRelayUrl: 'wss://env-relay.example.com' })).toBeNull()
    expect(sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY)).toBeNull()
    resolveRelayUrl(loc('/hq', '?room=jury1'), { envRelayUrl: 'wss://env-relay.example.com' })
    expect(resolveRelayUrl(loc('/hq', '?room=off'), { envRelayUrl: 'wss://env-relay.example.com' })).toBeNull()
    expect(sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY)).toBeNull()

    // Invalid room values are ignored and do not connect
    expect(resolveRelayUrl(loc('/hq', '?room=bad/room'), { envRelayUrl: 'wss://env-relay.example.com' })).toBeNull()
    expect(resolveRelayUrl(loc('/hq', '?room=bhl'), { envRelayUrl: '' })).toBeNull()
    sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY)

    // 5) ?relay=wss://... persists in sessionStorage across /field -> /field/node/2 -> /hq
    expect(resolveRelayUrl(loc('/field', '?relay=wss://relay.example.com'))).toBe('wss://relay.example.com')
    expect(sessionStorage.getItem(RELAY_SESSION_STORAGE_KEY)).toBe('wss://relay.example.com')
    expect(resolveRelayUrl(loc('/field/node/2'))).toBe('wss://relay.example.com')
    expect(resolveRelayUrl(loc('/hq'))).toBe('wss://relay.example.com')

    // 6) ?relay=wss://... combined with ?room=bhl appends ?room=bhl and keeps it across routes
    expect(resolveRelayUrl(loc('/field', '?relay=wss://relay.example.com&room=bhl'))).toBe(
      'wss://relay.example.com/?room=bhl',
    )
    expect(resolveRelayUrl(loc('/hq'))).toBe('wss://relay.example.com/?room=bhl')

    // 7) ?relay=0 / ?relay=off clears sessionStorage (both relay and room) and disables relay
    expect(resolveRelayUrl(loc('/hq', '?relay=0'), { envRelayUrl: 'wss://env-relay.example.com' })).toBeNull()
    expect(sessionStorage.getItem(RELAY_SESSION_STORAGE_KEY)).toBeNull()
    expect(sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY)).toBeNull()
    resolveRelayUrl(loc('/hq', '?relay=ws://temp.example:8787'))
    expect(resolveRelayUrl(loc('/hq', '?relay=off'))).toBeNull()
    expect(sessionStorage.getItem(RELAY_SESSION_STORAGE_KEY)).toBeNull()

    // 8) ?relay=1 resolves defaultRelayUrl(location) (with optional ?room=)
    expect(resolveRelayUrl(loc('/hq', '?relay=1'))).toBe('wss://breaker.local:8787')
    expect(resolveRelayUrl(loc('/hq', '?relay=1&room=demo_1'))).toBe('wss://breaker.local:8787/?room=demo_1')
    sessionStorage.removeItem(RELAY_SESSION_STORAGE_KEY)
    sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY)
  })

  test('auto-recall of dispatched assets on grid repair without resurrecting on a new outage (and keeping crew hookup active)', async () => {
    let clockMs = Date.parse('2026-12-06T10:00:00Z')
    const store = createMemoryStore({ role: 'HQ', now: () => (clockMs += 1000) })

    // 1) GPZ DOWN -> dispatchPlan (2 assets active)
    await store.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'DOWN', bufferMinutes: 0 })
    const plan1 = view(store).optimalPlan
    expect(plan1.placements).toHaveLength(2)
    await store.actions.dispatchPlan(plan1)
    expect(view(store).dispatchedPlacements).toHaveLength(2)
    expect(view(store).simulationResult.commsBlackoutHorizonMinute).toBeNull()

    // 2) Crew confirms hookup (UP with bufferMinutes: 360) while GPZ is STILL DOWN -> assets stay active!
    await store.actions.reportNodeStatus({
      nodeId: PUMP,
      status: 'UP',
      bufferMinutes: 360,
      requestedResource: 'NONE',
      actorId: 102,
    })
    expect(view(store).dispatchedPlacements).toHaveLength(2)

    // 3) Grid repaired: GPZ UP (bufferMinutes: 0) -> dispatchedPlacements clears to [], map returns to nominal
    await store.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'UP', bufferMinutes: 0 })
    const afterRepair = view(store)
    expect(afterRepair.dispatchedPlacements).toHaveLength(0)
    expect(afterRepair.simulationResult.commsBlackoutHorizonMinute).toBeNull()
    expect(afterRepair.simulationResult.urgencyQueue).toHaveLength(0)
    const mapAfterRepair = buildMapModel({
      ...afterRepair,
      scrubberMinute: 0,
      isHoveringIntervention: false,
      selectedNodeId: null,
    })
    expect(mapAfterRepair.state).toBe('nominal')

    // 4) Second outage: GPZ DOWN again -> old dispatched assets DO NOT resurrect; solver recommends fresh plan
    await store.actions.reportNodeStatus({ nodeId: 'gpz-praga-polnoc', status: 'DOWN', bufferMinutes: 0 })
    const afterSecondOutage = view(store)
    expect(afterSecondOutage.dispatchedPlacements).toHaveLength(0)
    expect(afterSecondOutage.optimalPlan.placements.length).toBeGreaterThan(0)

    // And re-dispatching the fresh plan succeeds cleanly!
    const redispatched = await store.actions.dispatchPlan(afterSecondOutage.optimalPlan)
    expect(redispatched.length).toBeGreaterThan(0)
    expect(view(store).dispatchedPlacements.length).toBe(redispatched.length)
  })
})
