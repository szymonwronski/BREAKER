/**
 * BREAKER — End-to-End 3-Minute Demo Acceptance Suite (`docs/DEMO.md` Clicks 1–9)
 *
 * Runs the exact stage click path through the REAL Dexie + BroadcastChannel
 * `BreakerSync` provider (`breaker-hq` and `breaker-field` isolated per NOTES §6.1),
 * exercising both Act II air-gap channels (static QR + 19-char VHF radio code)
 * in stage order (Click 6 resolve BEFORE Clicks 7–8 plan & dispatch).
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { createElement } from 'react'
import {
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  PACKET_BYTE_LENGTH,
} from '../../contracts/index.ts'
import { encodeOutboxQrPayload, pickRadioCodeEvent, radioCodeForEvent } from '../sync/qr.ts'
import type { BroadcastChannelLike } from '../sync/transport.ts'

if (!GlobalRegistrator.isRegistered) {
  GlobalRegistrator.register({ url: 'http://localhost/' })
}

const rtl = await import('@testing-library/react')
const { useUiStore } = await import('../store/useUiStore.ts')
const { createDexieBreakerSync } = await import('../sync/dexieBreakerSync.ts')
const { BreakerSyncProvider } = await import('../sync/BreakerSyncProvider.tsx')
const { useBreakerSync } = await import('../sync/useBreakerSync.ts')

import type { BreakerSync } from '../sync/breakerSync.types.ts'

/** In-process BroadcastChannel hub connecting /hq and /field tabs without global state leakage. */
function createBusHub() {
  const peers = new Set<{
    onmessage: ((event: { data: unknown }) => void) | null
    closed: boolean
  }>()

  return (): BroadcastChannelLike => {
    const channel = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      closed: false,
      postMessage(data: unknown) {
        if (channel.closed) return
        queueMicrotask(() => {
          for (const peer of peers) {
            if (peer !== channel && !peer.closed) {
              peer.onmessage?.({ data })
            }
          }
        })
      },
      close() {
        channel.closed = true
        peers.delete(channel)
      },
    }
    peers.add(channel)
    return channel
  }
}

beforeAll(() => {
  if (!GlobalRegistrator.isRegistered) {
    GlobalRegistrator.register({ url: 'http://localhost/' })
  }
})

afterEach(() => {
  rtl.cleanup()
  useUiStore.getState().setPlaying60x(false)
  useUiStore.getState().resetUi()
})

afterAll(async () => {
  if (GlobalRegistrator.isRegistered) {
    await GlobalRegistrator.unregister()
  }
})

function mountTwoRoutes() {
  const dbOptions = { indexedDB: new IDBFactory(), IDBKeyRange }
  const createBroadcastChannel = createBusHub()
  const baseTime = Date.parse('2026-12-05T17:04:00Z') // 18:04 CET
  let tick = 0
  const now = () => baseTime + tick++ * 1000

  const hqImpl = createDexieBreakerSync({
    role: 'HQ',
    dbOptions,
    createBroadcastChannel,
    simulatedOffline: false,
    now,
  })
  const fieldImpl = createDexieBreakerSync({
    role: 'FIELD',
    dbOptions,
    createBroadcastChannel,
    simulatedOffline: true, // Phone starts offline (Act I Click 1)
    now,
  })

  let hq!: BreakerSync
  let field!: BreakerSync

  function Capture({ onValue }: { readonly onValue: (v: BreakerSync) => void }) {
    onValue(useBreakerSync())
    return null
  }

  rtl.render(
    createElement(
      'div',
      null,
      createElement(BreakerSyncProvider, {
        implementation: hqImpl,
        children: createElement(Capture, {
          onValue: (v) => {
            hq = v
          },
        }),
      }),
      createElement(BreakerSyncProvider, {
        implementation: fieldImpl,
        children: createElement(Capture, {
          onValue: (v) => {
            field = v
          },
        }),
      }),
    ),
  )

  return {
    getHq: () => hq,
    getField: () => field,
  }
}

/**
 * Polls `assertion` while flushing React updates inside `rtl.act`.
 * Earlier test files in the same Bun worker unregister HappyDOM Window #1, which closes the
 * `MessageChannel` cached by React's scheduler — polling inside `act` still flushes commits cleanly.
 */
async function waitForSync(assertion: () => void, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() <= deadline) {
    try {
      await rtl.act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      assertion()
      return
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

async function runFullDemoClickPath(airGapChannel: 'QR' | 'RADIO') {
  const { getHq, getField } = mountTwoRoutes()

  // Initial nominal baseline: 22/22 UP
  expect(getHq().instance.nodes).toHaveLength(22)
  expect(getHq().simulationResult.urgencyQueue).toHaveLength(0)
  expect(getHq().simulationResult.commsBlackoutHorizonMinute).toBeNull()

  /* ── ACT I · Click 1: Field Crew #101 offline reports GPZ Praga-Północ DOWN (28 B) ── */
  await rtl.act(async () => {
    await getField().actions.reportNodeStatus({
      nodeId: 'gpz-praga-polnoc',
      status: 'DOWN',
      bufferMinutes: 0,
      requestedResource: 'REPAIR_CREW',
      actorId: 101,
    })
  })

  // Field queued 1 × 28 B locally; HQ database is isolated (NOTES §6.1) and still nominal!
  expect(getField().outboxEvents).toHaveLength(1)
  expect(getField().telemetry.outboxByteLength).toBe(PACKET_BYTE_LENGTH)
  expect(getHq().events).toHaveLength(0)
  expect(getHq().simulationResult.urgencyQueue).toHaveLength(0)

  /* ── ACT I · Click 2: 2s 2G Blip syncs exact 28 B delta to HQ ── */
  await rtl.act(async () => {
    await getField().actions.trigger2gBlip(25)
  })
  await waitForSync(() => {
    expect(getHq().events).toHaveLength(1)
  })

  expect(getField().outboxEvents).toHaveLength(0)
  expect(getHq().telemetry.lastSyncedByteCount).toBe(PACKET_BYTE_LENGTH)

  // AC-02: exact Warsaw Act I cascade timers
  const act1 = getHq().simulationResult
  expect(act1.nodeForecasts['gpz-praga-polnoc']?.failsAtMinute).toBe(0)
  expect(act1.nodeForecasts['pompownia-praga']?.failsAtMinute).toBe(18)
  expect(act1.nodeForecasts['schron-osir-targowek']?.failsAtMinute).toBe(55)
  expect(act1.nodeForecasts['szpital-praski-dializy']?.failsAtMinute).toBe(65)
  expect(act1.nodeForecasts['szpital-praski-dializy']?.bottleneckResource).toBe('WATER')
  expect(act1.nodeForecasts['lte-praga-centralna']?.failsAtMinute).toBe(82)
  expect(act1.commsBlackoutHorizonMinute).toBe(82)
  expect(act1.nodeForecasts['schron-sp50-praga']?.failsAtMinute).toBe(108)
  expect(act1.nodeForecasts['szpital-kopernika']?.failsAtMinute).toBe(113)

  /* ── ACT I · Click 3: Scrub into the future (+90m and +240m), then back to T+0 ── */
  rtl.act(() => {
    useUiStore.getState().setScrubberMinute(90)
  })
  expect(getHq().simulationResult.nodeForecasts['pompownia-praga']?.statusAtScrubber).toBe('DOWN')
  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.statusAtScrubber).toBe('DOWN')
  expect(getHq().simulationResult.nodeForecasts['lte-praga-centralna']?.statusAtScrubber).toBe('DOWN')
  expect(getHq().simulationResult.nodeForecasts['szpital-kopernika']?.statusAtScrubber).toBe('BACKUP')

  rtl.act(() => {
    useUiStore.getState().setScrubberMinute(240)
  })
  expect(getHq().simulationResult.nodeForecasts['szpital-kopernika']?.statusAtScrubber).toBe('DOWN')

  rtl.act(() => {
    useUiStore.getState().setScrubberMinute(0)
  })

  /* ── ACT II · Click 4: Parallel offline conflict (Patrol #103 skewed +5m vs Basement #102) ── */
  // Patrol #103 optimistic report (BACKUP 40m, skewed clock ahead) reaches HQ
  await rtl.act(async () => {
    await getHq().actions.ingestEvents([DEMO_EVENT_2A_PUMP_OPTIMISTIC], 'BROADCAST_CHANNEL', {
      enqueueOutbox: false,
    })
  })
  expect(getHq().conflicts).toHaveLength(0)

  // Basement Crew #102 on airplane-mode /field reports Pompownia Praga DOWN 0m + MOBILE_GENERATOR
  await rtl.act(async () => {
    await getField().actions.requestResource({
      nodeId: 'pompownia-praga',
      resource: 'MOBILE_GENERATOR',
      status: 'DOWN',
      bufferMinutes: 0,
      actorId: 102,
    })
  })
  expect(getField().outboxEvents).toHaveLength(1)

  const qrEncoded = encodeOutboxQrPayload(getField().outboxEvents)
  expect(qrEncoded.ok).toBe(true)
  const urgentRadioEvent = pickRadioCodeEvent(getField().outboxEvents)
  expect(urgentRadioEvent).not.toBeNull()
  const radioEncoded = radioCodeForEvent(urgentRadioEvent!)
  expect(radioEncoded.ok).toBe(true)
  if (radioEncoded.ok) {
    expect(radioEncoded.code).toBe('BRK1-N002-G000-90D5')
  }

  /* ── ACT II · Click 5: HQ Air-Gap Ingest (QR payload OR 19-char VHF radio code) ── */
  if (airGapChannel === 'QR') {
    expect(qrEncoded.ok).toBe(true)
    await rtl.act(async () => {
      const res = await getHq().actions.ingestQrPayload(qrEncoded.ok ? qrEncoded.payload : '')
      expect(res.ok).toBe(true)
    })
    expect(getHq().telemetry.lastTransportUsed).toBe('QR_AIRGAP')
  } else {
    await rtl.act(async () => {
      const res = await getHq().actions.ingestRadioCode('BRK1-N002-G000-90D5')
      expect(res.ok).toBe(true)
      // Operator taps [ OZNACZ JAKO ZSYNCHRONIZOWANE ] after reading the VHF code aloud.
      await getField().actions.markOutboxSynced()
    })
    expect(getHq().telemetry.lastTransportUsed).toBe('RADIO_VOICE_CODE')
  }

  // AC-05 & NOTES §1.1: Pessimistic CRDT flags conflict and pulls Szpital Praski to T+47m (catalog 65m, -18m drift)
  expect(getHq().conflicts).toHaveLength(1)
  const dispute = getHq().conflicts[0]!
  expect(dispute.nodeId).toBe('pompownia-praga')
  expect(dispute.pessimisticStatus).toBe('DOWN')
  expect(dispute.pessimisticBufferMinutes).toBe(0)
  expect(dispute.optimisticStatus).toBe('BACKUP')
  expect(dispute.optimisticBufferMinutes).toBe(40)

  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.failsAtMinute).toBe(47)
  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.optimisticFailsAtMinute).toBe(87)
  expect(getHq().catalogBaselineResult.nodeForecasts['szpital-praski-dializy']?.failsAtMinute).toBe(65)

  /* ── ACT II · Click 6: Resolve conflict BEFORE BREAK CASCADE & ZADYSPOJ (stage order!) ── */
  const basementLeaf = dispute.competingEvents.find((ev) => ev.status === 'DOWN' && ev.bufferMinutes === 0)
  expect(basementLeaf).toBeDefined()

  await rtl.act(async () => {
    const resolved = await getHq().actions.resolveConflict('pompownia-praga', basementLeaf!.eventId)
    expect(resolved).toHaveLength(1)
  })
  expect(getHq().conflicts).toHaveLength(0)
  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.failsAtMinute).toBe(47)

  /* ── ACT III · Click 7: BREAK CASCADE optimal cut-set (<20 ms, physical realism guard) ── */
  const plan = getHq().optimalPlan
  expect(plan.solverComputeTimeMs).toBeLessThan(20)
  expect(plan.placements.map((p) => [p.assetId, p.targetNodeId])).toEqual([
    ['gen-mobilny-1', 'pompownia-praga'],
    ['gen-mobilny-2', 'lte-praga-centralna'],
  ])
  // AC-07: never recommends placing a generator on a 110 kV GPZ substation
  expect(plan.placements.some((p) => p.targetNodeId === 'gpz-praga-polnoc')).toBe(false)
  expect(plan.placements[0]?.arrivalMarginMinutes).toBe(33)
  expect(plan.placements[1]?.arrivalMarginMinutes).toBe(63)
  expect(Math.round(plan.cascadeReductionPercent * 10) / 10).toBe(58.7)
  expect(plan.peopleSaved).toBe(82700)
  expect(plan.savedNodeIds).toContain('szpital-praski-dializy')
  expect(plan.savedNodeIds).toContain('szpital-kopernika')
  expect(plan.savedNodeIds).toContain('lte-praga-centralna')
  expect(plan.newCommsBlackoutMinute).toBeNull()

  // Counterfactual preview delays downstream POZ & SP 50
  expect(getHq().previewResult.nodeForecasts['przychodnia-jagiellonska']?.failsAtMinute).toBe(95)
  expect(getHq().previewResult.nodeForecasts['schron-sp50-praga']?.failsAtMinute).toBe(120)

  /* ── ACT III · Click 8: ZADYSPOJ (56 B) arrests cascade & dispatches mission to /field ── */
  await rtl.act(async () => {
    const dispatched = await getHq().actions.dispatchPlan(plan)
    expect(dispatched).toHaveLength(2)
  })

  // NOTES §1.3: Dispatched assets calm the live cascade & clear GSM blackout
  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.failsAtMinute).toBeNull()
  expect(getHq().simulationResult.nodeForecasts['szpital-kopernika']?.failsAtMinute).toBeNull()
  expect(getHq().simulationResult.nodeForecasts['lte-praga-centralna']?.failsAtMinute).toBeNull()
  expect(getHq().simulationResult.commsBlackoutHorizonMinute).toBeNull()
  // NOTES §9.4: Optimal plan is now spent (empty placements)
  expect(getHq().optimalPlan.placements).toHaveLength(0)

  // /field reconnects and receives the active mission and HQ's resolve from HQ
  await rtl.act(async () => {
    getField().actions.setSimulatedOffline(false)
  })
  await waitForSync(() => {
    expect(getField().dispatchedPlacements.some((p) => p.targetNodeId === 'pompownia-praga')).toBe(true)
    expect(getField().events.some((e) => e.eventType === 'CONFLICT_RESOLVE')).toBe(true)
  })

  /* ── ACT III · Click 9: Scrub to +240m — hospital & LTE remain rescued across 4h horizon ── */
  rtl.act(() => {
    useUiStore.getState().setScrubberMinute(240)
  })
  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.rescuedByIntervention).toBe(true)
  expect(getHq().simulationResult.nodeForecasts['szpital-praski-dializy']?.statusAtScrubber).not.toBe('DOWN')
  expect(getHq().simulationResult.nodeForecasts['lte-praga-centralna']?.rescuedByIntervention).toBe(true)
  expect(getHq().simulationResult.nodeForecasts['lte-praga-centralna']?.statusAtScrubber).not.toBe('DOWN')

  // Field crew taps POTWIERDŹ PODPIĘCIE (28 B) -> restores pump status to UP with boosted buffer
  await rtl.act(async () => {
    await getField().actions.reportNodeStatus({
      nodeId: 'pompownia-praga',
      status: 'UP',
      bufferMinutes: 360,
      requestedResource: 'NONE',
      actorId: 102,
    })
  })
  await waitForSync(() => {
    expect(getHq().reconciledStates['pompownia-praga']?.effectiveStatus).toBe('UP')
  })

  /* ── AC-12: Deterministic <50 ms reset clears both routes back to 18:00 nominal ── */
  const t0 = performance.now()
  await rtl.act(async () => {
    await getHq().actions.resetDemo()
  })
  const resetMs = performance.now() - t0
  expect(resetMs).toBeLessThan(50)
  expect(getHq().events).toHaveLength(0)
  expect(getHq().simulationResult.urgencyQueue).toHaveLength(0)
}

describe('End-to-End docs/DEMO.md Click Path (Clicks 1–9 over real Dexie + transport)', () => {
  test('Act I -> Act II (QR Air-Gap) -> Click 6 Resolve -> Clicks 7–9 BREAK CASCADE & Reset', async () => {
    await runFullDemoClickPath('QR')
  })

  test('Act I -> Act II (VHF Radio BRK1-N002-G000-90D5) -> Click 6 Resolve -> Clicks 7–9 BREAK CASCADE & Reset', async () => {
    await runFullDemoClickPath('RADIO')
  })
})
