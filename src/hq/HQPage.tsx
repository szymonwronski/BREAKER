import { useEffect, useState } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import { ChaosToolbar } from '../field/ChaosToolbar.tsx'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Brackets, PixelIcon } from '../ui/index.ts'
import { AirGapIngestModal } from './AirGapIngestModal.tsx'
import { ConflictDrawer } from './ConflictDrawer.tsx'
import { FutureScrubber, ScrubPreviewBanner } from './FutureScrubber.tsx'
import { InterventionPlan } from './InterventionPlan.tsx'
import { TelemetryBar } from './TelemetryBar.tsx'
import { TopologyImportModal } from './TopologyImportModal.tsx'
import { TriageRail } from './TriageRail.tsx'
import { WarsawMap } from './WarsawMap.tsx'

export type RailView = 'nominal' | 'queue' | 'inspector' | 'conflict' | 'plan'

const MOBILE_HQ_BREAKPOINT_PX = 900

function isViewportNarrow(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia(`(max-width: ${MOBILE_HQ_BREAKPOINT_PX - 1}px)`)
    if (typeof mq.matches === 'boolean') return mq.matches
  }
  return window.innerWidth > 0 && window.innerWidth < MOBILE_HQ_BREAKPOINT_PX
}

/** Which panel the right rail shows; overlays win over the queue, the queue over nothing. */
// eslint-disable-next-line react-refresh/only-export-components
export function railViewOf(state: {
  readonly activeDrawer: string
  readonly isPlanOpen: boolean
  readonly selectedNodeId: string | null
  readonly queueLength: number
}): RailView {
  if (state.activeDrawer === 'CONFLICT') return 'conflict'
  if (state.isPlanOpen) return 'plan'
  if (state.selectedNodeId !== null) return 'inspector'
  return state.queueLength === 0 ? 'nominal' : 'queue'
}

function MobileHqGuard({ onBypass }: { readonly onBypass: () => void }) {
  const inRouter = useInRouterContext()
  const ctaClass =
    'brk-switch brk-switch--commit brk-brackets flex w-full items-center justify-center gap-2.5 text-center no-underline'

  return (
    <main
      data-testid="route-hq"
      data-component="MobileHqGuard"
      data-state="blocked"
      className="flex min-h-dvh w-full items-center justify-center bg-canvas px-5 py-8 font-sans text-text tabular-nums"
    >
      <Brackets
        tone="text"
        component="MobileHqGuardCard"
        state="active"
        className="flex w-full max-w-[400px] flex-col gap-5 border border-line-2 bg-panel px-6 py-7"
      >
        <div className="flex items-center gap-2.5">
          <svg aria-hidden="true" width="16" height="12.31" viewBox="0 0 13 10" className="pixelated block flex-none text-text">
            <use href="#brk-logo-mark" />
          </svg>
          <span className="brk-mono text-[13px] font-medium tracking-[0.06em] text-text-2">BREAKER // HQ</span>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="brk-tag m-0 text-[16px] leading-5 font-medium text-text">
            Kokpit HQ wymaga ekranu desktop
          </h1>
          <p className="brk-mono m-0 text-[12px] leading-4.5 text-text-2">
            MIN. 900 PX · MAPA TAKTYCZNA I OŚ CZASU 4H. NA TELEFONIE UŻYJ TERMINALA BRYGADY OLED.
          </p>
        </div>

        {inRouter ? (
          <Link to="/field" data-component="MobileGuardFieldLink" className={ctaClass}>
            <PixelIcon name="arrow" size={14} />
            Otwórz terminal brygady (/field)
          </Link>
        ) : (
          <a href="/field" data-component="MobileGuardFieldLink" className={ctaClass}>
            <PixelIcon name="arrow" size={14} />
            Otwórz terminal brygady (/field)
          </a>
        )}

        <button
          type="button"
          data-component="MobileGuardBypassButton"
          onClick={onBypass}
          className="brk-mono h-9 cursor-pointer border border-line-2 bg-transparent px-3 text-[12px] text-text-3 hover:border-text hover:text-text"
        >
          Kontynuuj w podglądzie
        </button>
      </Brackets>
    </main>
  )
}

/** `/hq`: top bar, map with the 4 h scrubber, right rail. One page; the screen is derived from state. */
export function HQPage() {
  const { simulationResult, dispatchedPlacements, optimalPlan } = useBreakerSync()
  const activeDrawer = useUiStore((s) => s.activeDrawer)
  const isPlanOpen = useUiStore((s) => s.isPlanOpen)
  const selectedNodeId = useUiStore((s) => s.selectedNodeId)
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const setIsPlanOpen = useUiStore((s) => s.setIsPlanOpen)
  const setIsHoveringIntervention = useUiStore((s) => s.setIsHoveringIntervention)

  const [narrowViewport, setNarrowViewport] = useState(isViewportNarrow)
  const [bypassMobileGuard, setBypassMobileGuard] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const check = () => setNarrowViewport(isViewportNarrow())
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  // Auto-close InterventionPlan when an outage is repaired and nothing remains dispatched or planned.
  useEffect(() => {
    if (isPlanOpen && dispatchedPlacements.length === 0 && optimalPlan.placements.length === 0) {
      setIsPlanOpen(false)
      setIsHoveringIntervention(false)
    }
  }, [isPlanOpen, dispatchedPlacements.length, optimalPlan.placements.length, setIsPlanOpen, setIsHoveringIntervention])

  if (narrowViewport && !bypassMobileGuard) {
    return <MobileHqGuard onBypass={() => setBypassMobileGuard(true)} />
  }

  const railView = railViewOf({ activeDrawer, isPlanOpen, selectedNodeId, queueLength: simulationResult.urgencyQueue.length })
  const closeDrawer = () => setActiveDrawer('NONE')

  return (
    <main
      data-testid="route-hq"
      data-component="HQPage"
      data-state={railView}
      className="flex min-h-dvh flex-col bg-canvas font-sans text-[14px] leading-4.5 text-text tabular-nums lg:h-dvh lg:overflow-hidden"
    >
      <TelemetryBar />
      <div className="flex min-h-0 flex-1 flex-wrap lg:flex-nowrap">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-line">
          <ScrubPreviewBanner />
          <WarsawMap />
          <ChaosToolbar />
          <FutureScrubber />
        </div>
        <aside
          data-component="Rail"
          data-state={railView}
          className="flex min-h-0 w-full min-w-0 flex-none flex-col bg-panel lg:w-[370px] xl:w-[430px] 2xl:w-[460px]"
        >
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
    </main>
  )
}
