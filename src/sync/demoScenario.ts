/**
 * BREAKER — `?step=0..9`: the event log and UI as they stand after click n of `docs/DEMO.md`. Used for
 * parity screenshots, rehearsals and deck screenshots. HQ and the field terminal differ until things
 * sync. The field terminal is crew #101 for clicks 1–3, then the #102 phone; it stays offline until
 * the dispatch and keeps the GPZ report in its log so its facility list shows the storm.
 */

import {
  DEFAULT_EMERGENCY_ASSETS,
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  PACKET_BYTE_LENGTH,
  WARSAW_MCZK_INSTANCE,
  type BreakerEvent,
  type HybridLogicalClock,
} from '../../contracts/index.ts'
import { useUiStore, type UiState } from '../store/useUiStore.ts'
import { HQ_ACTOR_ID, buildDispatchEvents, buildResolveEvents, deriveBreakerState } from './breakerCore.ts'
import type { BreakerRole } from './breakerSync.types.ts'
import { reconcileEventLog } from './crdt.ts'
import type { MemoryInitialState } from './memoryBreakerSync.ts'

export type DemoStep = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

type DemoUi = Partial<
  Pick<UiState, 'scrubberMinute' | 'activeDrawer' | 'isHoveringIntervention' | 'isPlanOpen' | 'selectedNodeId' | 'activeCrewId'>
>

export interface DemoScenario extends MemoryInitialState {
  readonly ui: DemoUi
}

/** `null` unless the query holds exactly one digit in `step`. */
export function parseDemoStep(search: string): DemoStep | null {
  const raw = new URLSearchParams(search).get('step')
  return raw !== null && /^[0-9]$/.test(raw) ? (Number(raw) as DemoStep) : null
}

const GPZ = DEMO_EVENT_1_GPZ_DOWN
const PATROL = DEMO_EVENT_2A_PUMP_OPTIMISTIC
const BASEMENT = DEMO_EVENT_2B_PUMP_DEAD_CONFLICT

/** 18:00; the GPZ report is stamped 18:04. */
const T0_MS = GPZ.hlc.wallTimeMs - 4 * 60_000
const hqClock = (minute: number, logicalCounter: number): HybridLogicalClock => ({
  wallTimeMs: T0_MS + minute * 60_000,
  logicalCounter,
  actorId: HQ_ACTOR_ID,
})

/** Click 6: HQ confirms the basement crew's report (18:18). */
function resolvedLog(): readonly BreakerEvent[] {
  const log = [GPZ, PATROL, BASEMENT]
  const states = reconcileEventLog(WARSAW_MCZK_INSTANCE.nodes, log, DEFAULT_EMERGENCY_ASSETS)
  const chain = buildResolveEvents(states, 'pompownia-praga', BASEMENT.eventId, hqClock(18, 0))
  return [...log, ...chain.map((c) => c.event)]
}

/** Click 8: HQ dispatches the plan the solver recommends at that moment (18:21). */
function dispatchedLog(): readonly BreakerEvent[] {
  const log = resolvedLog()
  const { optimalPlan, reconciledStates } = deriveBreakerState({ instance: WARSAW_MCZK_INSTANCE, events: log })
  let counter = 0
  const dispatches = buildDispatchEvents({
    plan: optimalPlan,
    instance: WARSAW_MCZK_INSTANCE,
    reconciledStates,
    assets: DEFAULT_EMERGENCY_ASSETS,
    nextHlc: () => hqClock(21, counter++),
  })
  return [...log, ...dispatches.map((d) => d.event)]
}

function hqLink(step: DemoStep): MemoryInitialState {
  const link = (events: readonly BreakerEvent[], packets: number, via: MemoryInitialState['lastTransportUsed']) => ({
    events,
    outboxEventIds: [],
    simulatedOffline: false,
    lastSyncedByteCount: packets * PACKET_BYTE_LENGTH,
    lastTransportUsed: via,
  })
  if (step <= 1) return link([], 0, null)
  if (step <= 3) return link([GPZ], 1, 'BROADCAST_CHANNEL')
  if (step === 4) return link([GPZ, PATROL], 1, 'BROADCAST_CHANNEL')
  if (step <= 6) return link([GPZ, PATROL, BASEMENT], 1, 'QR_AIRGAP')
  if (step === 7) return link(resolvedLog(), 1, 'BROADCAST_CHANNEL')
  return link(dispatchedLog(), 2, 'BROADCAST_CHANNEL')
}

function fieldLink(step: DemoStep): MemoryInitialState {
  const offline = (events: readonly BreakerEvent[], queued: readonly BreakerEvent[], sentPackets: number) => ({
    events,
    outboxEventIds: queued.map((e) => e.eventId),
    simulatedOffline: true,
    lastSyncedByteCount: sentPackets * PACKET_BYTE_LENGTH,
    lastTransportUsed: sentPackets > 0 ? ('BROADCAST_CHANNEL' as const) : null,
  })
  if (step === 0) return offline([], [], 0)
  if (step === 1) return offline([GPZ], [GPZ], 0)
  if (step <= 3) return offline([GPZ], [], 1)
  if (step <= 7) return offline([GPZ, BASEMENT], [BASEMENT], 1)
  // Back online: the dispatch (and everything missed) arrives.
  return {
    events: dispatchedLog(),
    outboxEventIds: [],
    simulatedOffline: false,
    lastSyncedByteCount: 2 * PACKET_BYTE_LENGTH,
    lastTransportUsed: 'BROADCAST_CHANNEL',
  }
}

function uiFor(step: DemoStep): DemoUi {
  switch (step) {
    case 0:
      return { selectedNodeId: 'szpital-praski-dializy' }
    case 1:
    case 2:
      return { activeCrewId: 101 }
    case 3:
      return { activeCrewId: 101, scrubberMinute: 90 }
    case 4:
      return { activeCrewId: 102 }
    case 5:
      return { activeDrawer: 'AIRGAP_IN' }
    case 6:
      return { activeDrawer: 'CONFLICT' }
    case 7:
      return { isPlanOpen: true }
    case 9:
      return { scrubberMinute: 240 }
    default:
      return {}
  }
}

export function demoScenario(step: DemoStep, role: BreakerRole): DemoScenario {
  return { ...(role === 'HQ' ? hqLink(step) : fieldLink(step)), ui: uiFor(step) }
}

/** Puts the UI store into the scenario's state, from a clean slate. */
export function applyDemoUi(scenario: DemoScenario): void {
  useUiStore.getState().resetUi()
  useUiStore.setState({ activeCrewId: 102, ...scenario.ui })
}
