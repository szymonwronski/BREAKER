import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { WARSAW_MCZK_INSTANCE } from '../../../contracts/index.ts'

GlobalRegistrator.register({ url: 'http://localhost/' })
const rtl = await import('@testing-library/react')
const { BreakerSyncProvider } = await import('../../sync/BreakerSyncProvider.tsx')
const { createBreakerSync } = await import('../../sync/createBreakerSync.ts')
const { useBreakerSync } = await import('../../sync/useBreakerSync.ts')
const { useUiStore } = await import('../../store/useUiStore.ts')
const { TopologyImportModal } = await import('../TopologyImportModal.tsx')

// The render container, not the global `document`: other test files re-register the DOM globals.
let root: HTMLElement
afterEach(async () => {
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
      <TopologyImportModal />
    </BreakerSyncProvider>,
  )
  root = view.container
  return seen
}

async function pick(name: string, content: string) {
  const input = root.querySelector('[data-testid="topology-file-input"]') as HTMLInputElement
  const file = new File([content], name, { type: 'application/json' })
  await rtl.act(async () => {
    rtl.fireEvent.change(input, { target: { files: [file] } })
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const modal = () => root.querySelector('[data-component="TopologyImportModal"]')!
const apply = () => root.querySelector('[data-component="ApplyTopologyButton"]') as HTMLButtonElement

describe('TopologyImportModal', () => {
  test('starts empty with the apply button locked', () => {
    renderStep(6)
    expect(modal().getAttribute('data-state')).toBe('empty')
    expect(root.querySelector('[data-component="SchemaValidation"]')).toBeNull()
    expect(apply().disabled).toBe(true)
  })

  test('a valid file is validated and shows the node count', async () => {
    renderStep(6)
    await pick('topologia-praga.json', JSON.stringify(WARSAW_MCZK_INSTANCE))
    expect(modal().getAttribute('data-state')).toBe('validated')
    const validation = root.querySelector('[data-component="SchemaValidation"]')!
    expect(validation.getAttribute('data-state')).toBe('valid')
    expect(validation.textContent).toContain(`Zweryfikowano: ${WARSAW_MCZK_INSTANCE.nodes.length}`)
    expect(root.textContent).toContain('topologia-praga.json')
    expect(apply().disabled).toBe(false)
  })

  test('malformed JSON is rejected and cannot be applied', async () => {
    renderStep(6)
    await pick('zepsute.json', '{ not json')
    expect(modal().getAttribute('data-state')).toBe('invalid')
    expect(root.querySelector('[data-component="SchemaValidation"]')!.getAttribute('data-state')).toBe('invalid')
    expect(apply().disabled).toBe(true)
  })

  test('apply activates the topology, wipes the log and closes', async () => {
    const seen = renderStep(6)
    useUiStore.getState().setActiveDrawer('TOPOLOGY_IMPORT')
    expect(seen.current!.events.length).toBeGreaterThan(0)
    await pick('topologia-praga.json', JSON.stringify(WARSAW_MCZK_INSTANCE))
    await rtl.act(async () => {
      rtl.fireEvent.click(apply())
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(seen.current!.events.length).toBe(0)
    expect(useUiStore.getState().activeDrawer).toBe('NONE')
  })

  test('cancel closes without touching the log', async () => {
    const seen = renderStep(6)
    useUiStore.getState().setActiveDrawer('TOPOLOGY_IMPORT')
    const before = seen.current!.events.length
    rtl.fireEvent.click(root.querySelector('[data-component="ModalCancel"]')!)
    expect(useUiStore.getState().activeDrawer).toBe('NONE')
    expect(seen.current!.events.length).toBe(before)
  })

  test('PCZK Kłodzko offline preset validates cleanly (8 nodes, 0 errors), applies, and Warsaw preset restores', async () => {
    const seen = renderStep(6)
    useUiStore.getState().setActiveDrawer('TOPOLOGY_IMPORT')
    expect(root.querySelector('[data-component="DownloadSampleJsonButton"]')).toBeTruthy()

    rtl.fireEvent.click(root.querySelector('[data-component="LoadKlodzkoPresetButton"]')!)
    expect(modal().getAttribute('data-state')).toBe('validated')
    const validation = root.querySelector('[data-component="SchemaValidation"]')!
    expect(validation.getAttribute('data-state')).toBe('valid')
    expect(validation.textContent).toContain('Zweryfikowano: 8 węzłów · 0 chmury')
    expect(apply().disabled).toBe(false)

    await rtl.act(async () => {
      rtl.fireEvent.click(apply())
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(seen.current!.instance.instanceId).toBe('pczk-klodzko')
    expect(seen.current!.instance.level).toBe('PCZK_COUNTY')
    expect(seen.current!.instance.nodes).toHaveLength(8)

    // Restore Warsaw preset
    rtl.fireEvent.click(root.querySelector('[data-component="LoadWarsawPresetButton"]')!)
    expect(root.querySelector('[data-component="SchemaValidation"]')?.textContent).toContain('Zweryfikowano: 22 węzły')
    await rtl.act(async () => {
      rtl.fireEvent.click(apply())
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(seen.current!.instance.instanceId).toBe('mczk-warszawa')
  })
})
