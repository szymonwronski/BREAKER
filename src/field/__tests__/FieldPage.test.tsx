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
} = {}) {
  const step = options.step ?? 0
  const scenario = demoScenario(step, 'FIELD')
  applyDemoUi(scenario)

  const initial =
    options.simulatedOffline === undefined
      ? scenario
      : { ...scenario, simulatedOffline: options.simulatedOffline }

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

  test('CrewSwitcher switches activeCrewId between #101, #102 and #103', () => {
    const { container } = renderField({ step: 0 })

    const switcher = container.querySelector('[data-component="CrewSwitcher"]')!
    expect(switcher.getAttribute('data-state')).toBe('closed')
    expect(switcher.textContent).toContain('Brygada #102')

    rtl.fireEvent.click(switcher)
    expect(switcher.getAttribute('data-state')).toBe('open')
    const options = container.querySelectorAll('[data-component="CrewOption"]')
    expect(options).toHaveLength(3)
    expect(options[1]?.getAttribute('data-state')).toBe('selected')

    rtl.fireEvent.click(options[0]!)
    expect(useUiStore.getState().activeCrewId).toBe(101)
    expect(switcher.getAttribute('data-state')).toBe('closed')
    expect(switcher.textContent).toContain('Brygada #101')
  })
})

describe('ReportSheet 2-tap fault and resource queueing (field-1)', () => {
  test('2-tap fault + generator request queues 28 B packets and produces BRK1-N002-G000-90D5', async () => {
    const { container, store } = renderField({ step: 0, simulatedOffline: true })

    // Tap 1: open Pompownia Praga
    const pumpRow = [...container.querySelectorAll('[data-component="FacilityRow"]')].find((el) =>
      el.textContent?.includes('Pompownia Praga'),
    )
    expect(pumpRow).toBeTruthy()
    rtl.fireEvent.click(pumpRow!)

    expect(container.querySelector('[data-component="ReportSheet"]')).toBeTruthy()
    expect(container.textContent).toContain('Węzeł #002')

    // Tap 2: Awaria 0m -> immediately queues 1 x 28 B
    const downBtn = [...container.querySelectorAll('[data-component="StatusOption"]')].find((el) =>
      el.textContent?.includes('Awaria'),
    )
    expect(downBtn).toBeTruthy()
    await rtl.act(async () => {
      rtl.fireEvent.click(downBtn!)
    })

    expect(store.getSnapshot().outboxEventIds).toHaveLength(1)
    expect(container.querySelector('[data-component="OutboxStatus"]')?.textContent).toContain('Offline · 1 × 28 B')
    expect(container.querySelector('[data-component="StatusReadout"]')?.textContent).toContain(
      'Zapisano lokalnie (IndexedDB) · 28 B',
    )

    // Tap resource tile: Agregat -> queues 2nd 28 B packet (RESOURCE_REQUEST MOBILE_GENERATOR)
    const genTile = [...container.querySelectorAll('[data-component="ResourceTile"]')].find((el) =>
      el.textContent?.includes('Agregat'),
    )
    expect(genTile).toBeTruthy()
    await rtl.act(async () => {
      rtl.fireEvent.click(genTile!)
    })

    expect(store.getSnapshot().outboxEventIds).toHaveLength(2)
    expect(genTile?.getAttribute('data-state')).toBe('selected')
    expect(container.querySelector('[data-component="OutboxStatus"]')?.textContent).toContain('Offline · 2 × 28 B')

    // Open Outbox modal -> shows 2 pakiety (56 B), QR data URL and exact radio code BRK1-N002-G000-90D5
    const outboxBtn = container.querySelector('[data-component="OpenOutboxButton"]')!
    rtl.fireEvent.click(outboxBtn)

    const modal = container.querySelector('[data-component="OutboxModal"]')!
    expect(modal.getAttribute('data-state')).toBe('queued')
    expect(modal.textContent).toContain('Outbox offline // 2 pakiety (56 B)')

    const qrImg = container.querySelector('[data-component="QrCode"] img')
    expect(qrImg?.getAttribute('src')).toStartWith('data:image/svg+xml;base64,')

    const keycaps = container.querySelector('[data-component="RadioCodeKeycaps"]')!
    expect(keycaps.getAttribute('data-state')).toBe('ready')
    expect(keycaps.getAttribute('aria-label')).toBe('Kod radiowy BRK1-N002-G000-90D5')
    expect(keycaps.textContent).toBe('BRK1N002G00090D5')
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
})

describe('MissionBanner and PinnedMissionStrip (field-3)', () => {
  test('renders active mission at ?step=8 and confirms hookup with 28 B UP report', async () => {
    const { container, store } = renderField({ step: 8 })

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

    // Returns to facility list
    expect(container.querySelector('[data-component="FacilityList"]')).toBeTruthy()
  })

  test('PinnedMissionStrip shows on facility list and opens MissionCard on click', () => {
    const { container } = renderField({ step: 8, initialView: 'list' })

    const strip = container.querySelector('[data-component="PinnedMissionStrip"]')!
    expect(strip.getAttribute('data-state')).toBe('active')
    expect(strip.textContent).toContain('Agregat #1 → Pompownia Praga (14m)')

    rtl.fireEvent.click(container.querySelector('[data-component="OpenMissionButton"]')!)
    expect(container.querySelector('[data-component="MissionCard"]')).toBeTruthy()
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

    // 3. Blip 2G (2s) flushes outbox immediately
    await rtl.act(async () => {
      rtl.fireEvent.click(container.querySelector('[data-component="ChaosTriggerBlip"]')!)
    })
    expect(impl.store.getSnapshot().outboxEventIds).toHaveLength(0)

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
