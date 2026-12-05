import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { cx, ModalShell, PixelIcon } from '../ui/index.ts'
import { FutureScrubber, ScrubPreviewBanner } from './FutureScrubber.tsx'
import { TelemetryBar } from './TelemetryBar.tsx'
import { TriageRail } from './TriageRail.tsx'

export type RailView = 'nominal' | 'queue' | 'inspector' | 'conflict' | 'plan'

/** Which panel the right rail shows; overlays win over the queue, the queue over nothing. */
// eslint-disable-next-line react-refresh/only-export-components
export function railViewOf(state: {
  readonly activeDrawer: string
  readonly isHoveringIntervention: boolean
  readonly selectedNodeId: string | null
  readonly queueLength: number
}): RailView {
  if (state.activeDrawer === 'CONFLICT') return 'conflict'
  if (state.isHoveringIntervention) return 'plan'
  if (state.selectedNodeId !== null) return 'inspector'
  return state.queueLength === 0 ? 'nominal' : 'queue'
}

// Stand-ins until T11 (WarsawMap) and T12b (overlays) merge; they keep the final data-component names.
function MapSlot() {
  return (
    <div data-component="MapCanvas" data-state="pending" className="absolute top-1/2 left-1/2 -mt-[398px] -ml-[490px] h-[796px] w-[980px]" />
  )
}

function RailOverlaySlot({ component, title, onClose }: { component: string; title: string; onClose: () => void }) {
  return (
    <section data-component={component} data-state="pending" className="flex flex-auto flex-col gap-4 px-7 pt-5.5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 font-mono text-[13px] font-medium uppercase leading-4.5 tracking-[0.04em]">{title}</h2>
        <button
          type="button"
          aria-label="Zamknij"
          onClick={onClose}
          className="flex size-8 flex-none cursor-pointer items-center justify-center border border-line bg-transparent text-text-2"
        >
          <PixelIcon name="close" size={10} />
        </button>
      </div>
    </section>
  )
}

/** `/hq`: top bar, map with the 4 h scrubber, right rail. One page; the screen is derived from state. */
export function HQPage() {
  const { simulationResult } = useBreakerSync()
  const activeDrawer = useUiStore((s) => s.activeDrawer)
  const isHoveringIntervention = useUiStore((s) => s.isHoveringIntervention)
  const selectedNodeId = useUiStore((s) => s.selectedNodeId)
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const setIsHoveringIntervention = useUiStore((s) => s.setIsHoveringIntervention)
  const scrubbed = useUiStore((s) => s.scrubberMinute > 0)

  const railView = railViewOf({ activeDrawer, isHoveringIntervention, selectedNodeId, queueLength: simulationResult.urgencyQueue.length })
  const closeDrawer = () => setActiveDrawer('NONE')

  return (
    <main
      data-testid="route-hq"
      data-component="HQPage"
      data-state={railView}
      className="flex min-h-dvh flex-col bg-canvas font-sans text-[14px] leading-4.5 text-text tabular-nums lg:h-dvh"
    >
      <TelemetryBar />
      <div className="flex min-h-0 flex-auto flex-wrap lg:flex-nowrap">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col border-r border-line">
          <ScrubPreviewBanner />
          <div className={cx('brk-map-ground relative flex-auto overflow-hidden', scrubbed ? 'min-h-[560px]' : 'min-h-[600px]')}>
            <MapSlot />
          </div>
          <FutureScrubber />
        </div>
        <aside data-component="Rail" data-state={railView} className="flex min-h-0 max-w-full min-w-0 flex-[1_1_460px] flex-col bg-panel">
          {railView === 'conflict' ? (
            <RailOverlaySlot component="ConflictDrawer" title="Konflikt CRDT" onClose={closeDrawer} />
          ) : railView === 'plan' ? (
            <RailOverlaySlot component="InterventionPlan" title="Plan interwencji" onClose={() => setIsHoveringIntervention(false)} />
          ) : (
            <TriageRail />
          )}
        </aside>
      </div>
      {activeDrawer === 'AIRGAP_IN' && (
        <ModalShell component="AirGapIngestModal" state="pending" title="Odbierz QR / radio" onClose={closeDrawer}>
          {null}
        </ModalShell>
      )}
      {activeDrawer === 'TOPOLOGY_IMPORT' && (
        <ModalShell component="TopologyImportModal" state="pending" title="Import topologii" onClose={closeDrawer}>
          {null}
        </ModalShell>
      )}
    </main>
  )
}
