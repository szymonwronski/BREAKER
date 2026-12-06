import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

const FIELD_DIR = resolve(import.meta.dir, '..')

// DOM globals must exist before React / Testing Library load (AGENTS.md rule 8).
GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const router = await import('react-router-dom')
const { BreakerSyncProvider } = await import('../../sync/BreakerSyncProvider.tsx')
const { createMemoryBreakerSync } = await import('../../sync/memoryBreakerSync.ts')
const { applyDemoUi, demoScenario } = await import('../../sync/demoScenario.ts')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { BrkSprites } = await import('../../ui/BrkSprites.tsx')
const { FieldPage } = await import('../FieldPage.tsx')
const { ChaosToolbar } = await import('../ChaosToolbar.tsx')

import type { BreakerEvent } from '../../../contracts/index.ts'
import type { DemoStep } from '../../sync/demoScenario.ts'

afterEach(() => {
  rtl.cleanup()
  useUiStore.getState().resetUi()
})

afterAll(async () => {
  await GlobalRegistrator.unregister()
})

function renderField(options: {
  readonly path?: string
  readonly step?: DemoStep
  readonly simulatedOffline?: boolean
  readonly initialView?: 'list' | 'report' | 'outbox' | 'mission'
  readonly initialCrewMenuOpen?: boolean
  /** Replaces the scenario's event log, e.g. to reopen the page on a log saved before a reload. */
  readonly events?: readonly BreakerEvent[]
} = {}) {
  const step = options.step ?? 0
  const scenario = demoScenario(step, 'FIELD')
  applyDemoUi(scenario)

  const withEvents = options.events === undefined ? scenario : { ...scenario, events: options.events }
  const initial =
    options.simulatedOffline === undefined
      ? withEvents
      : { ...withEvents, simulatedOffline: options.simulatedOffline }

  const impl = createMemoryBreakerSync({ role: 'FIELD', initial })
  const entry = options.path ?? `/field?step=${step}`

  const routes = [
    {
      path: '/field',
      element: (
        <FieldPage
          initialView={options.initialView}
          initialCrewMenuOpen={options.initialCrewMenuOpen}
        />
      ),
    },
    {
      path: '/field/node/:id',
      element: <FieldPage />,
    },
  ]

  const memoryRouter = router.createMemoryRouter(routes, { initialEntries: [entry] })

  const utils = rtl.render(
    <BreakerSyncProvider implementation={impl}>
      <BrkSprites />
      <router.RouterProvider router={memoryRouter} />
    </BreakerSyncProvider>,
  )

  return { ...utils, store: impl.store, memoryRouter }
}

describe('FieldPage OLED terminal (field-0)', () => {
  test('renders route-field on OLED #000 with zero text inputs and live zone tabs', () => {
    const { container } = renderField({ step: 0 })

    const root = rtl.within(container).getByTestId('route-field')
    expect(root.className).toContain('bg-oled')
    expect(container.querySelectorAll('input, textarea')).toHaveLength(0)

    const tabs = container.querySelectorAll('[data-component="ZoneTab"]')
    expect(tabs).toHaveLength(3)
    expect(tabs[0]?.getAttribute('data-state')).toBe('selected')
    expect(tabs[0]?.textContent).toContain('Praga-Północ')
    expect(tabs[0]?.textContent).toContain('(8)')
    expect(tabs[1]?.textContent).toContain('(6)')
    expect(tabs[2]?.textContent).toContain('(8)')

    expect(container.querySelectorAll('[data-component="FacilityRow"]')).toHaveLength(8)

    // Switch to Targówek -> 6 facilities
    rtl.fireEvent.click(tabs[1]!)
    expect(tabs[1]?.getAttribute('data-state')).toBe('selected')
    expect(container.querySelectorAll('[data-component="FacilityRow"]')).toHaveLength(6)
    expect(useUiStore.getState().selectedZone).toBe('TARGOWEK')
  })

  test('CrewSwitcher renders 24x24 avatar and switches activeCrewId across all 4 silos (#101..#104)', () => {
    const { container } = renderField({ step: 0 })

    const switcher = container.querySelector('[data-component="CrewSwitcher"]')!
    expect(switcher.getAttribute('data-state')).toBe('closed')
    expect(switcher.textContent).toContain('Brygada #102')
    const topAvatar = switcher.querySelector<HTMLImageElement>('[data-component="CrewAvatar"]')!
    expect(topAvatar).toBeTruthy()
    expect(topAvatar.width).toBe(24)
    expect(topAvatar.height).toBe(24)

    rtl.fireEvent.click(switcher)
    expect(switcher.getAttribute('data-state')).toBe('open')
    const options = container.querySelectorAll('[data-component="CrewOption"]')
    expect(options).toHaveLength(4)
    expect(options[1]?.getAttribute('data-state')).toBe('selected')
    // Every crew option has a 48x48 pixelated avatar with zero fallback boxes
    for (const opt of options) {
      const img = opt.querySelector<HTMLImageElement>('[data-component="CrewAvatar"]')!
      expect(img).toBeTruthy()
      expect(img.width).toBe(48)
      expect(img.height).toBe(48)
      expect(Boolean(img.getAttribute('src'))).toBe(true)
    }

    // Select Dyżurny SOR #104
    rtl.fireEvent.click(options[3]!)
    expect(useUiStore.getState().activeCrewId).toBe(104)
    expect(switcher.getAttribute('data-state')).toBe('closed')
    expect(switcher.textContent).toContain('Dyżurny SOR #104')

    // HQ route link is present
    const hqLink = container.querySelector<HTMLAnchorElement>('[data-component="HqRouteLink"]')!
    expect(hqLink.getAttribute('href')).toBe('/hq')
  })
})

describe('ReportSheet 2-tap fault, coalescing, Na zapasie button and conflict strip (field-1)', () => {
  test('2-tap fault + generator request coalesces uncommitted draft into 1 clean 28 B packet (BRK1-N002-G000-90D5)', async () => {
    const { container, store } = renderField({ step: 0, simulatedOffline: true })

    // Tap 1: open Pompownia Praga
    const pumpRow = [...container.querySelectorAll('[data-component="FacilityRow"]')].find((el) =>
      el.textContent?.includes('Pompownia Praga'),
    )
    expect(pumpRow).toBeTruthy()
    rtl.fireEvent.click(pumpRow!)

    expect(container.querySelector('[data-component="ReportSheet"]')).toBeTruthy()
    expect(container.textContent).toContain('Węzeł #002')
    // Top-bar QR button remains visible in report view
    expect(container.querySelector('[data-component="OutboxQrButton"]')).toBeTruthy()

    // Tap 2: Awaria 0m -> queues 1 x 28 B
    const downBtn = [...container.querySelectorAll('[data-component="StatusOption"]')].find((el) =>
      el.textContent?.includes('Awaria'),
    )
    expect(downBtn).toBeTruthy()
    await rtl.act(async () => {
      rtl.fireEvent.click(downBtn!)
    })

    expect(store.getSnapshot().outboxEventIds).toHaveLength(1)
    expect(container.querySelector('[data-component="OutboxStatus"]')?.textContent).toContain('OFFLINE · 1×28 B')
    expect(container.querySelector('[data-component="OutboxCountBadge"]')?.textContent).toBe('1')
    expect(container.querySelector('[data-component="StatusReadout"]')?.textContent).toContain(
      'Zapisano lokalnie (IndexedDB) · 28 B',
    )

    // Tap resource tile: Agregat -> coalesces draft cleanly into 1 x 28 B packet (RESOURCE_REQUEST MOBILE_GENERATOR)
    const genTile = [...container.querySelectorAll('[data-component="ResourceTile"]')].find((el) =>
      el.textContent?.includes('Agregat'),
    )
    expect(genTile).toBeTruthy()
    await rtl.act(async () => {
      rtl.fireEvent.click(genTile!)
    })

    expect(store.getSnapshot().outboxEventIds).toHaveLength(1)
    expect(genTile?.getAttribute('data-state')).toBe('selected')
    expect(container.querySelector('[data-component="OutboxStatus"]')?.textContent).toContain('OFFLINE · 1×28 B')

    // Open Outbox modal -> shows 1 pakiet (28 B), QR data URL and exact radio code BRK1-N002-G000-90D5
    const outboxBtn = container.querySelector('[data-component="OpenOutboxButton"]')!
    rtl.fireEvent.click(outboxBtn)

    const modal = container.querySelector('[data-component="OutboxModal"]')!
    expect(modal.getAttribute('data-state')).toBe('queued')
    expect(modal.textContent).toContain('Outbox offline // 1 pakiet (28 B)')
    // Single close button (redundant bottom close button removed)
    expect(modal.querySelectorAll('[data-component="CloseButton"]')).toHaveLength(1)

    const qrImg = container.querySelector('[data-component="QrCode"] img')
    expect(qrImg?.getAttribute('src')).toStartWith('data:image/svg+xml;base64,')

    const keycaps = container.querySelector('[data-component="RadioCodeKeycaps"]')!
    expect(keycaps.getAttribute('data-state')).toBe('ready')
    expect(keycaps.getAttribute('aria-label')).toBe('Kod radiowy BRK1-N002-G000-90D5')
    expect(keycaps.textContent).toBe('BRK1N002G00090D5')
  })

  test('clickable Na zapasie label selects BACKUP with 30m default and ReportConflictStrip shows on dispute', async () => {
    const { container, store } = renderField({
      path: '/field/node/pompownia-praga?step=0',
      step: 0,
      simulatedOffline: true,
    })

    const backupBtn = container.querySelector('[data-component="BackupStatusButton"]')!
    await rtl.act(async () => {
      rtl.fireEvent.click(backupBtn)
    })
    expect(backupBtn.getAttribute('data-state')).toBe('selected')
    expect(store.getSnapshot().events.at(-1)?.status).toBe('BACKUP')
    expect(store.getSnapshot().events.at(-1)?.bufferMinutes).toBe(30)

    // Inject a parallel conflicting event to verify ReportConflictStrip
    const { DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT } = await import(
      '../../../contracts/index.ts'
    )
    await rtl.act(async () => {
      await store.actions.ingestEvents(
        [DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
        'QR_AIRGAP',
        { enqueueOutbox: false },
      )
    })
    const strip = container.querySelector('[data-component="ReportConflictStrip"]')!
    expect(strip).toBeTruthy()
    expect(strip.textContent).toContain('Konflikt CRDT')
  })

  test('supports /field/node/:id direct route, buffer presets, and BackToListButton', async () => {
    const { container, store } = renderField({
      path: '/field/node/pompownia-praga?step=1',
      step: 1,
      simulatedOffline: true,
    })

    expect(container.querySelector('[data-component="ReportSheet"]')).toBeTruthy()

    const chip30 = [...container.querySelectorAll('[data-component="BufferPresetChip"]')].find(
      (el) => el.textContent === '30m',
    )
    await rtl.act(async () => {
      rtl.fireEvent.click(chip30!)
    })
    expect(chip30?.getAttribute('data-state')).toBe('selected')
    expect(store.getSnapshot().events.at(-1)?.status).toBe('BACKUP')
    expect(store.getSnapshot().events.at(-1)?.bufferMinutes).toBe(30)

    const backBtn = container.querySelector('[data-component="BackToListButton"]')!
    rtl.fireEvent.click(backBtn)
    expect(container.querySelector('[data-component="FacilityList"]')).toBeTruthy()
  })
})

describe('QrOutboxModal (field-2)', () => {
  test('opens at ?step=4 with BRK1-N002-G000-90D5 and clears outbox on MarkSyncedButton', async () => {
    const { container, store } = renderField({ step: 4 })

    const modal = container.querySelector('[data-component="OutboxModal"]')!
    expect(modal.getAttribute('data-state')).toBe('queued')
    expect(modal.textContent).toContain('Outbox offline // 1 pakiet (28 B)')
    expect(container.querySelector('[data-component="RadioCodeKeycaps"]')?.getAttribute('aria-label')).toBe(
      'Kod radiowy BRK1-N002-G000-90D5',
    )

    const markSynced = container.querySelector('[data-component="MarkSyncedButton"]')!
    await rtl.act(async () => {
      rtl.fireEvent.click(markSynced)
    })

    expect(store.getSnapshot().outboxEventIds).toHaveLength(0)
    expect(container.querySelector('[data-component="FacilityList"]')).toBeTruthy()
  })

  test('hides MarkSyncedButton when outbox is empty and steps through multiple queued VHF radio codes', async () => {
    const { container, store } = renderField({ step: 0, simulatedOffline: true, initialView: 'outbox' })
    expect(container.querySelector('[data-component="MarkSyncedButton"]')).toBeNull()

    // Queue 2 distinct nodes offline -> pager appears and steps Pakiet 1 / 2 -> 2 / 2
    await rtl.act(async () => {
      await store.actions.requestResource({
        nodeId: 'pompownia-praga',
        resource: 'MOBILE_GENERATOR',
        status: 'DOWN',
        bufferMinutes: 0,
        actorId: 102,
      })
      await store.actions.reportNodeStatus({
        nodeId: 'lte-praga-centralna',
        status: 'BACKUP',
        bufferMinutes: 45,
        actorId: 102,
      })
    })

    expect(container.querySelector('[data-component="MarkSyncedButton"]')).toBeTruthy()
    expect(container.querySelector('[data-component="RadioPacketCounter"]')?.textContent).toBe('Pakiet 1 / 2')
    const firstCode = container.querySelector('[data-component="RadioCodeKeycaps"]')?.getAttribute('aria-label')
    expect(firstCode).toBe('Kod radiowy BRK1-N002-G000-90D5')

    rtl.fireEvent.click(container.querySelector('[data-component="RadioPacketNext"]')!)
    expect(container.querySelector('[data-component="RadioPacketCounter"]')?.textContent).toBe('Pakiet 2 / 2')
    const secondCode = container.querySelector('[data-component="RadioCodeKeycaps"]')?.getAttribute('aria-label')
    expect(secondCode).not.toBe(firstCode)
    expect(secondCode).toContain('Kod radiowy BRK1-N005-')

    rtl.fireEvent.click(container.querySelector('[data-component="RadioPacketPrev"]')!)
    expect(container.querySelector('[data-component="RadioPacketCounter"]')?.textContent).toBe('Pakiet 1 / 2')
  })
})

describe('MissionBanner and PinnedMissionStrip (field-3)', () => {
  test('renders active mission with BackToListButton and confirms hookup with toast + cleared mission strip', async () => {
    const { container, store } = renderField({ step: 8 })

    expect(container.querySelector('[data-component="BackToListButton"]')).toBeTruthy()
    const card = container.querySelector('[data-component="MissionCard"]')!
    expect(card.getAttribute('data-state')).toBe('active')
    expect(card.textContent).toContain('Rozkaz dyspozycyjny // HQ')
    expect(card.textContent).toContain('Pompownia Praga')
    expect(card.textContent).toContain('Agregat #1 (250 kVA)')
    expect(card.textContent).toContain('14m')
    expect(card.textContent).toContain('47m')
    expect(card.textContent).toContain('+33m')

    const runwayCells = card.querySelectorAll('[data-component="Runway"] > span')
    expect(runwayCells).toHaveLength(24)

    const countBefore = store.getSnapshot().events.length
    const confirmBtn = container.querySelector('[data-component="ConfirmHookupButton"]')!
    await rtl.act(async () => {
      rtl.fireEvent.click(confirmBtn)
    })

    const events = store.getSnapshot().events
    expect(events).toHaveLength(countBefore + 1)
    const hookupEvent = events.at(-1)!
    expect(hookupEvent.nodeNumericId).toBe(2)
    expect(hookupEvent.status).toBe('UP')
    expect(hookupEvent.bufferMinutes).toBe(360)

    // Returns to facility list with clear confirmation toast
    expect(container.querySelector('[data-component="FacilityList"]')).toBeTruthy()
    const toast = container.querySelector('[data-component="HookupConfirmedBanner"]')!
    expect(toast).toBeTruthy()
    expect(toast.textContent).toContain('PODPIĘCIE POTWIERDZONE · 28 B')
  })

  test('PinnedMissionStrip shows on facility list, opens MissionCard, and BackToListButton returns to list', () => {
    const { container } = renderField({ step: 8, initialView: 'list' })

    const strip = container.querySelector('[data-component="PinnedMissionStrip"]')!
    expect(strip.getAttribute('data-state')).toBe('active')
    expect(strip.textContent).toContain('Agregat #1 → Pompownia Praga (14m)')

    rtl.fireEvent.click(container.querySelector('[data-component="OpenMissionButton"]')!)
    expect(container.querySelector('[data-component="MissionCard"]')).toBeTruthy()

    rtl.fireEvent.click(container.querySelector('[data-component="BackToListButton"]')!)
    expect(container.querySelector('[data-component="FacilityList"]')).toBeTruthy()
  })

  test('confirming hookup dismisses PinnedMissionStrip even offline or with a prior conflict', async () => {
    const { DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT } = await import(
      '../../../contracts/index.ts'
    )
    const { container, store } = renderField({ step: 8, simulatedOffline: true, initialView: 'mission' })
    await rtl.act(async () => {
      await store.actions.ingestEvents(
        [DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
        'QR_AIRGAP',
        { enqueueOutbox: false },
      )
    })

    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ConfirmHookupButton"]')!)
    })

    expect(container.querySelector('[data-component="HookupConfirmedBanner"]')?.textContent).toContain(
      'PODPIĘCIE POTWIERDZONE · 28 B',
    )
    // Primary mission (Agregat #1 -> Pompownia Praga) is cleared even though offline / conflicted
    const strip = container.querySelector('[data-component="PinnedMissionStrip"]')
    expect(strip?.textContent ?? '').not.toContain('Agregat #1 → Pompownia Praga')
  })

  test('shows PinnedMissionStrip and MissionBanner when only upstream GPZ is DOWN (target node still UP)', async () => {
    const { DEMO_EVENT_1_GPZ_DOWN, WARSAW_MCZK_INSTANCE, DEFAULT_EMERGENCY_ASSETS } = await import(
      '../../../contracts/index.ts'
    )
    const { deriveBreakerState } = await import('../../sync/breakerCore.ts')

    // Only GPZ Praga is DOWN; Pompownia Praga and LTE Praga keep reconciled effectiveStatus === 'UP'.
    const { container, store } = renderField({ step: 2, simulatedOffline: false, initialView: 'list' })
    const derived = deriveBreakerState({
      instance: WARSAW_MCZK_INSTANCE,
      events: [DEMO_EVENT_1_GPZ_DOWN],
      assets: DEFAULT_EMERGENCY_ASSETS,
    })
    expect(derived.reconciledStates['pompownia-praga']?.effectiveStatus).toBe('UP')
    expect(derived.optimalPlan.placements.length).toBeGreaterThan(0)

    await rtl.act(async () => {
      await store.actions.dispatchPlan(derived.optimalPlan)
    })

    // The new order opens the mission card at once; back on the list it stays pinned.
    expect(container.querySelector('[data-component="MissionCard"]')).toBeTruthy()
    rtl.fireEvent.click(container.querySelector('[data-component="BackToListButton"]')!)
    const strip = container.querySelector('[data-component="PinnedMissionStrip"]')
    expect(strip).toBeTruthy()
    expect(strip?.textContent).toContain('Aktywny rozkaz')

    rtl.fireEvent.click(container.querySelector('[data-component="OpenMissionButton"]')!)
    expect(container.querySelector('[data-component="MissionCard"]')).toBeTruthy()

    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ConfirmHookupButton"]')!)
    })
    expect(container.querySelector('[data-component="HookupConfirmedBanner"]')?.textContent).toContain(
      'PODPIĘCIE POTWIERDZONE · 28 B',
    )
  })
})

describe('HQ dispatch arriving over sync opens the mission card (room relay)', () => {
  /** The frames HQ sends when it dispatches the plan it sees for this event log. */
  async function hqDispatchFrames(events: readonly BreakerEvent[]): Promise<Uint8Array[]> {
    const { WARSAW_MCZK_INSTANCE, DEFAULT_EMERGENCY_ASSETS } = await import('../../../contracts/index.ts')
    const { buildDispatchEvents, deriveBreakerState } = await import('../../sync/breakerCore.ts')
    const derived = deriveBreakerState({ instance: WARSAW_MCZK_INSTANCE, events, assets: DEFAULT_EMERGENCY_ASSETS })
    expect(derived.optimalPlan.placements.length).toBeGreaterThan(0)
    const lastWallMs = Math.max(...events.map((ev) => ev.hlc.wallTimeMs))
    let counter = 0
    return buildDispatchEvents({
      plan: derived.optimalPlan,
      instance: WARSAW_MCZK_INSTANCE,
      reconciledStates: derived.reconciledStates,
      assets: DEFAULT_EMERGENCY_ASSETS,
      nextHlc: () => ({ wallTimeMs: lastWallMs + 60_000, logicalCounter: counter++, actorId: 1 }),
    }).map((encoded) => encoded.bytes)
  }

  test('a crew on the QR / radio outbox screen is switched to the order', async () => {
    const { container, store } = renderField({ step: 2, simulatedOffline: false, initialView: 'outbox' })
    expect(container.querySelector('[data-component="MissionCard"]')).toBeNull()
    expect(container.querySelector('[data-component="PinnedMissionStrip"]')).toBeNull()

    const frames = await hqDispatchFrames(store.getSnapshot().events)
    await rtl.act(async () => {
      await store.actions.ingestEvents(frames, 'WEBSOCKET_LAN_LTE', { enqueueOutbox: false })
    })

    const card = container.querySelector('[data-component="MissionCard"]')!
    expect(card.getAttribute('data-state')).toBe('active')
    expect(card.textContent).toContain('Rozkaz dyspozycyjny // HQ')
  })

  test('a crew in the middle of a report, with the crew menu open, is switched to the order', async () => {
    const { container, store } = renderField({
      step: 2,
      simulatedOffline: false,
      path: '/field/node/pompownia-praga?step=2',
    })
    expect(container.querySelector('[data-component="ReportSheet"]')).toBeTruthy()
    rtl.fireEvent.click(container.querySelector('[data-component="CrewSwitcher"]')!)
    expect(container.querySelector('[data-component="CrewSwitcherMenu"]')).toBeTruthy()
    expect(container.querySelector('[data-component="MissionCard"]')).toBeNull()

    const frames = await hqDispatchFrames(store.getSnapshot().events)
    await rtl.act(async () => {
      await store.actions.ingestEvents(frames, 'WEBSOCKET_LAN_LTE', { enqueueOutbox: false })
    })

    expect(container.querySelector('[data-component="MissionCard"]')).toBeTruthy()
    expect(container.querySelector('[data-component="CrewSwitcherMenu"]')).toBeNull()
  })

  test('after a reload, an order the crew already hooked up neither reopens nor stays pinned', async () => {
    const first = renderField({ step: 8 })
    await rtl.act(async () => {
      rtl.fireEvent.click(first.container.querySelector('[data-component="ConfirmHookupButton"]')!)
    })
    const savedLog = first.store.getSnapshot().events
    rtl.cleanup()

    // F5: local UI memory is gone, the event log is not.
    const { container } = renderField({ step: 8, initialView: 'list', events: savedLog })
    expect(container.querySelector('[data-component="MissionCard"]')).toBeNull()
    const strip = container.querySelector('[data-component="PinnedMissionStrip"]')
    expect(strip?.textContent ?? '').not.toContain('Agregat #1 → Pompownia Praga')
  })
})

describe('ChaosToolbar presets and hotkeys (stage-chaos-and-import)', () => {
  test('Shift+C toggles toolbar and every preset triggers its sync action', async () => {
    const impl = createMemoryBreakerSync({
      role: 'FIELD',
      initial: {
        events: [],
        outboxEventIds: [],
        simulatedOffline: true,
        lastSyncedByteCount: 0,
        lastTransportUsed: null,
      },
    })

    const { container } = rtl.render(
      <BreakerSyncProvider implementation={impl}>
        <BrkSprites />
        <ChaosToolbar />
      </BreakerSyncProvider>,
    )

    expect(container.querySelector('[data-component="ChaosBar"]')).toBeNull()

    // Shift+C opens toolbar
    rtl.fireEvent.keyDown(window, { key: 'C', shiftKey: true })
    expect(container.querySelector('[data-component="ChaosBar"]')?.getAttribute('data-state')).toBe('open')

    // 1. Awaria GPZ
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerGpz"]')!)
    })
    expect(impl.store.getSnapshot().events).toHaveLength(1)
    expect(impl.store.getSnapshot().outboxEventIds).toHaveLength(1)

    // 2. Konflikt #103/#102
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerConflict"]')!)
    })
    expect(impl.store.getSnapshot().events).toHaveLength(3)

    // 3. Awaria 2× GPZ (Praga + Żerań) trips gpz-zeran as well
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerCompoundGpz"]')!)
    })
    expect(impl.store.getSnapshot().events.some((ev) => ev.nodeNumericId === 9 && ev.status === 'DOWN')).toBe(true)

    // 4. Blip 2G (2s) flushes outbox immediately and renders explicit status confirmation
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerBlip"]')!)
    })
    expect(impl.store.getSnapshot().outboxEventIds).toHaveLength(0)
    expect(container.querySelector('[data-component="ChaosBlipStatus"]')).toBeTruthy()

    // 4. Tryb offline toggles simulatedOffline
    const offlineBtn = container.querySelector('[data-component="ChaosTriggerOffline"]')!
    expect(offlineBtn.getAttribute('data-state')).toBe('active')
    rtl.fireEvent.click(offlineBtn)
    expect(impl.store.getSnapshot().telemetry.simulatedOffline).toBe(false)
    expect(offlineBtn.getAttribute('data-state')).toBe('default')

    // Shift+R resets demo
    await rtl.act(async () => {
      rtl.fireEvent.keyDown(window, { key: 'R', shiftKey: true })
    })
    expect(impl.store.getSnapshot().events).toHaveLength(0)

    // Reset button also works
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerGpz"]')!)
    })
    expect(impl.store.getSnapshot().events).toHaveLength(1)
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosReset"]')!)
    })
    expect(impl.store.getSnapshot().events).toHaveLength(0)
  })
})

describe('Polish: several needs, stable zone switch, light-dismiss popovers', () => {
  const tile = (container: HTMLElement, label: string) =>
    [...container.querySelectorAll('[data-component="ResourceTile"]')].find((el) => el.textContent?.includes(label))!

  test('a healthy facility can need generator + water + crew at once: tiles toggle independently, 1 × 28 B, status stays UP', async () => {
    const { decodeRequestSet } = await import('../../../contracts/index.ts')
    const { container, store } = renderField({
      path: '/field/node/pompownia-praga?step=0',
      step: 0,
      simulatedOffline: true,
    })

    for (const label of ['Agregat', 'Cysterna', 'Ekipa']) {
      await rtl.act(async () => {
        rtl.fireEvent.click(tile(container, label))
      })
    }

    // All three tiles stay selected; the draft coalesces into one frame carrying the whole set.
    expect(tile(container, 'Agregat').getAttribute('data-state')).toBe('selected')
    expect(tile(container, 'Cysterna').getAttribute('data-state')).toBe('selected')
    expect(tile(container, 'Ekipa').getAttribute('data-state')).toBe('selected')
    expect(tile(container, 'Paliwo').getAttribute('data-state')).not.toBe('selected')
    expect(container.querySelector('[data-component="NeedsCount"]')?.textContent).toBe('3 / 4')
    expect(store.getSnapshot().outboxEventIds).toHaveLength(1)

    const last = store.getSnapshot().events.at(-1)!
    // A request never invents a failure: the pump is still reported UP, not CRITICAL / 0m.
    expect(last.status).toBe('UP')
    expect(decodeRequestSet(last)).toEqual(['MOBILE_GENERATOR', 'WATER_TANKER', 'REPAIR_CREW'])

    // Untoggling one need keeps the other two.
    await rtl.act(async () => {
      rtl.fireEvent.click(tile(container, 'Cysterna'))
    })
    expect(decodeRequestSet(store.getSnapshot().events.at(-1)!)).toEqual(['MOBILE_GENERATOR', 'REPAIR_CREW'])
    expect(tile(container, 'Agregat').getAttribute('data-state')).toBe('selected')
    expect(tile(container, 'Cysterna').getAttribute('data-state')).not.toBe('selected')
    expect(store.getSnapshot().outboxEventIds).toHaveLength(1)
  })

  test('changing the status keeps the needs; "Sprawny" closes all of them', async () => {
    const { decodeRequestSet } = await import('../../../contracts/index.ts')
    const { container, store } = renderField({
      path: '/field/node/pompownia-praga?step=0',
      step: 0,
      simulatedOffline: true,
    })
    const option = (label: string) =>
      [...container.querySelectorAll('[data-component="StatusOption"]')].find((el) => el.textContent?.includes(label))!

    await rtl.act(async () => {
      rtl.fireEvent.click(option('Awaria'))
    })
    for (const label of ['Agregat', 'Paliwo']) {
      await rtl.act(async () => {
        rtl.fireEvent.click(tile(container, label))
      })
    }
    let last = store.getSnapshot().events.at(-1)!
    expect(last.status).toBe('DOWN')
    expect(last.bufferMinutes).toBe(0)
    expect(decodeRequestSet(last)).toEqual(['MOBILE_GENERATOR', 'DIESEL_FUEL'])

    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="BackupStatusButton"]')!)
    })
    last = store.getSnapshot().events.at(-1)!
    expect(last.status).toBe('BACKUP')
    expect(last.bufferMinutes).toBe(30)
    expect(decodeRequestSet(last)).toEqual(['MOBILE_GENERATOR', 'DIESEL_FUEL'])

    await rtl.act(async () => {
      rtl.fireEvent.click(option('Sprawny'))
    })
    last = store.getSnapshot().events.at(-1)!
    expect(last.status).toBe('UP')
    expect(decodeRequestSet(last)).toEqual([])
    expect(container.querySelector('[data-component="NeedsCount"]')).toBeNull()
    expect(store.getSnapshot().outboxEventIds).toHaveLength(1)
  })

  test('every zone reserves the tallest zone list, so switching zones never changes the page height', () => {
    const { container } = renderField({ step: 0 })
    const heights: string[] = []
    for (const zoneTab of container.querySelectorAll('[data-component="ZoneTab"]')) {
      rtl.fireEvent.click(zoneTab)
      const list = container.querySelector<HTMLElement>('[data-component="FacilityList"]')!
      heights.push(list.style.minHeight)
    }
    // 8 rows × 64 px (Praga-Północ / Śródmieście) also reserved for Targówek's 6.
    expect(heights).toEqual(['32rem', '32rem', '32rem'])
  })

  test('CrewSwitcher menu closes on Escape, on an outside press and on focus moving away; not on an inside press', () => {
    const { container } = renderField({ step: 0 })
    const switcher = container.querySelector('[data-component="CrewSwitcher"]')!

    rtl.fireEvent.click(switcher)
    expect(switcher.getAttribute('data-state')).toBe('open')
    rtl.fireEvent.pointerDown(container.querySelector('[data-component="CrewSwitcherMenu"]')!)
    expect(switcher.getAttribute('data-state')).toBe('open')
    rtl.fireEvent.keyDown(window, { key: 'Escape' })
    expect(switcher.getAttribute('data-state')).toBe('closed')

    rtl.fireEvent.click(switcher)
    rtl.fireEvent.pointerDown(container.querySelector('[data-component="ZoneTab"]')!)
    expect(switcher.getAttribute('data-state')).toBe('closed')

    rtl.fireEvent.click(switcher)
    rtl.fireEvent.focusIn(container.querySelector('[data-component="HqRouteLink"]')!)
    expect(switcher.getAttribute('data-state')).toBe('closed')
  })

  test('ChaosToolbar closes on an outside press or Escape and stays open for presses inside it', () => {
    const impl = createMemoryBreakerSync({
      role: 'FIELD',
      initial: { events: [], outboxEventIds: [], simulatedOffline: true, lastSyncedByteCount: 0, lastTransportUsed: null },
    })
    const { container } = rtl.render(
      <BreakerSyncProvider implementation={impl}>
        <button type="button" data-testid="outside">
          outside
        </button>
        <ChaosToolbar defaultOpen />
      </BreakerSyncProvider>,
    )
    const bar = () => container.querySelector('[data-component="ChaosBar"]')

    expect(bar()).toBeTruthy()
    rtl.fireEvent.pointerDown(container.querySelector('[data-component="ChaosTriggerOffline"]')!)
    expect(bar()).toBeTruthy()
    rtl.fireEvent.pointerDown(rtl.within(container).getByTestId('outside'))
    expect(bar()).toBeNull()

    rtl.fireEvent.keyDown(window, { key: 'C', shiftKey: true })
    expect(bar()).toBeTruthy()
    rtl.fireEvent.keyDown(window, { key: 'Escape' })
    expect(bar()).toBeNull()
  })

  test('ChaosToolbar 2× GPZ preset does not throw on non-Warsaw topologies (e.g. PCZK Kłodzko)', async () => {
    const { KLODZKO_PCZK_PRESET } = await import('../../hq/klodzkoPreset.ts')
    const impl = createMemoryBreakerSync({ role: 'HQ' })
    const imported = await impl.store.actions.importTopologyJson(JSON.stringify(KLODZKO_PCZK_PRESET))
    expect(imported.ok).toBe(true)

    const { container } = rtl.render(
      <BreakerSyncProvider implementation={impl}>
        <ChaosToolbar defaultOpen />
      </BreakerSyncProvider>,
    )

    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerCompoundGpz"]')!)
    })
    const events = impl.store.getSnapshot().events
    expect(events).toHaveLength(1)
    expect(events[0]?.nodeNumericId).toBe(1) // gpz-klodzko
    expect(events[0]?.status).toBe('DOWN')
  })
})

describe('Field module architectural guards', () => {
  test('src/field components have zero engine/crdt/db imports, zero network URLs, zero raw hex, zero emoji', () => {
    const files = readdirSync(FIELD_DIR).filter((f) => /\.(ts|tsx)$/.test(f))
    expect(files.length).toBeGreaterThanOrEqual(5)

    for (const file of files) {
      const source = readFileSync(join(FIELD_DIR, file), 'utf8')
      expect(source).not.toMatch(/from\s+['"][^'"]*engine\//)
      expect(source).not.toMatch(/from\s+['"][^'"]*sync\/(crdt|db)/)
      expect(source).not.toMatch(/https?:\/\//)
      // Raw hex colors (outside comments) are forbidden; tokens only.
      const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      expect(withoutComments).not.toMatch(/#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b|\[#[0-9a-fA-F]{3,8}\]/)
      // Zero emoji in UI
      expect(source).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })
})
