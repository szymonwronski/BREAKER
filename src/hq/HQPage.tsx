import { ChaosToolbar } from '../field/ChaosToolbar.tsx'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { AirGapIngestModal } from './AirGapIngestModal.tsx'
import { ConflictDrawer } from './ConflictDrawer.tsx'
import { FutureScrubber, ScrubPreviewBanner } from './FutureScrubber.tsx'
import { InterventionPlan } from './InterventionPlan.tsx'
import { TelemetryBar } from './TelemetryBar.tsx'
import { TopologyImportModal } from './TopologyImportModal.tsx'
import { TriageRail } from './TriageRail.tsx'
import { WarsawMap } from './WarsawMap.tsx'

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

/** `/hq`: top bar, map with the 4 h scrubber, right rail. One page; the screen is derived from state. */
export function HQPage() {
  const { simulationResult } = useBreakerSync()
  const activeDrawer = useUiStore((s) => s.activeDrawer)
  const isHoveringIntervention = useUiStore((s) => s.isHoveringIntervention)
  const selectedNodeId = useUiStore((s) => s.selectedNodeId)
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)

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
          <WarsawMap />
          <FutureScrubber />
        </div>
        <aside data-component="Rail" data-state={railView} className="flex min-h-0 max-w-full min-w-0 flex-[1_1_460px] flex-col bg-panel">
          {railView === 'conflict' ? (
            <ConflictDrawer />
          ) : railView === 'plan' ? (
            <InterventionPlan />
          ) : (
            <TriageRail />
          )}
        </aside>
      </div>
      {activeDrawer === 'AIRGAP_IN' && <AirGapIngestModal onClose={closeDrawer} />}
      {activeDrawer === 'TOPOLOGY_IMPORT' && <TopologyImportModal onClose={closeDrawer} />}
      <ChaosToolbar />
    </main>
  )
}
