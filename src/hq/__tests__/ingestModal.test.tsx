import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const { BreakerSyncProvider } = await import('../../sync/BreakerSyncProvider.tsx')
const { createBreakerSync } = await import('../../sync/createBreakerSync.ts')
const { useBreakerSync } = await import('../../sync/useBreakerSync.ts')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { AirGapIngestModal } = await import('../AirGapIngestModal.tsx')

// The render container, not the global `document`: other test files re-register the DOM globals.
let root: HTMLElement
afterEach(async () => {
  // Let the camera start-up promise and any pending ingest land before the DOM goes away.
  await rtl.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  rtl.cleanup()
})
afterAll(async () => {
  await GlobalRegistrator.unregister()
})
beforeEach(() => useUiStore.getState().resetUi())

function renderStep(step: number) {
  const implementation = createBreakerSync({ protocol: 'http:', hostname: 'localhost', pathname: '/hq', search: `?step=${step}` })
  const seen: { current: ReturnType<typeof useBreakerSync> | null } = { current: null }
  function Probe() {
    seen.current = useBreakerSync()
    return null
  }
  const view = rtl.render(
    <BreakerSyncProvider implementation={implementation}>
      <Probe />
      <AirGapIngestModal />
    </BreakerSyncProvider>,
  )
  root = view.container
  return seen
}

/** Fires inside an async `act`, so React flushes the awaited ingest without its scheduler (each test file re-registers the DOM globals, so React's scheduler may still belong to an earlier file's window). */
async function click(selector: string) {
  await rtl.act(async () => {
    rtl.fireEvent.click(root.querySelector(selector)!)
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const modal = () => root.querySelector('[data-component="AirGapIngestModal"]')!
const segment = (i: number) => root.querySelectorAll('[data-component="RadioCodeSegment"]')[i] as HTMLInputElement

function typeCode(parts: readonly string[]) {
  parts.forEach((value, i) => rtl.fireEvent.change(segment(i), { target: { value } }))
}

describe('AirGapIngestModal (HQ · 4)', () => {
  test('starts in the scanning state with both channels and the offline meta', () => {
    renderStep(5)
    expect(modal().getAttribute('data-state')).toBe('scanning')
    expect(modal().textContent).toContain('Kanał 1 // skaner optyczny QR (jsQR)')
    expect(modal().textContent).toContain('Kanał 2 // kod radiowy VHF / TETRA (CRC-16)')
    expect(modal().textContent).toContain('[ BEZ SIECI · 0 CHMURY ]')
    expect(root.querySelectorAll('[data-component="RadioCodeSegment"]').length).toBe(4)
    expect((root.querySelector('[data-component="AppendToCrdtLogButton"]') as HTMLButtonElement).disabled).toBe(true)
  })

  test('says why when there is no camera, instead of staying blank', async () => {
    renderStep(5)
    await rtl.waitFor(() => expect(root.querySelector('[data-component="StatusReadout"]')!.textContent).toContain('Kamera niedostępna'))
  })

  test('a valid radio code shows the checksum bar and the decoded report', () => {
    renderStep(4)
    typeCode(['BRK1', 'N002', 'G000', '90D5'])
    expect(modal().getAttribute('data-state')).toBe('radio-verified')
    const bar = root.querySelector('[data-component="ChecksumBar"]')!
    expect(bar.getAttribute('data-state')).toBe('valid')
    expect(bar.textContent).toContain('Suma kontrolna CRC-16: poprawna')
    expect(bar.textContent).toContain('#002')
    expect((root.querySelector('[data-component="AppendToCrdtLogButton"]') as HTMLButtonElement).disabled).toBe(false)
  })

  test('typing the whole code into the first box spreads it over the four', () => {
    renderStep(4)
    rtl.fireEvent.change(segment(0), { target: { value: 'BRK1-N002-G000-90D5' } })
    expect([0, 1, 2, 3].map((i) => segment(i).value)).toEqual(['BRK1', 'N002', 'G000', '90D5'])
    expect(modal().getAttribute('data-state')).toBe('radio-verified')
  })

  test('a wrong checksum is flagged and cannot be appended', () => {
    renderStep(4)
    typeCode(['BRK1', 'N002', 'G000', '0000'])
    expect(root.querySelector('[data-component="ChecksumBar"]')!.getAttribute('data-state')).toBe('invalid')
    expect(modal().getAttribute('data-state')).toBe('scanning')
    expect((root.querySelector('[data-component="AppendToCrdtLogButton"]') as HTMLButtonElement).disabled).toBe(true)
  })

  test('the radio code BRK1-N002-G000-90D5 ingests and opens the conflict', async () => {
    const seen = renderStep(4)
    expect(seen.current!.conflicts.length).toBe(0)
    typeCode(['BRK1', 'N002', 'G000', '90D5'])
    await click('[data-component="AppendToCrdtLogButton"]')
    await rtl.waitFor(() =>
      expect(root.querySelector('[data-component="IngestResultBadge"]')?.textContent).toContain('ODEBRANO 1 PAKIET · 28 B · CRC-16 OK'),
    )
    expect(seen.current!.conflicts.length).toBe(1)
    // The badge is readable first; the drawer follows after a beat.
    expect(useUiStore.getState().activeDrawer).not.toBe('CONFLICT')
    await rtl.waitFor(() => expect(useUiStore.getState().activeDrawer).toBe('CONFLICT'), { timeout: 2000 })
  })

  test('the test frame ingests the basement report over the QR path', async () => {
    const seen = renderStep(4)
    await click('[data-component="LoadTestFrameButton"]')
    await rtl.waitFor(() => expect(root.querySelector('[data-component="IngestResultBadge"]')?.textContent).toContain('CRC-32 OK'))
    expect(seen.current!.conflicts.length).toBe(1)
    expect(modal().getAttribute('data-state')).toBe('success')
  })

  test('close returns the drawer to NONE', () => {
    renderStep(5)
    useUiStore.getState().setActiveDrawer('AIRGAP_IN')
    rtl.fireEvent.click(root.querySelector('[data-component="ModalClose"]')!)
    expect(useUiStore.getState().activeDrawer).toBe('NONE')
  })
})
