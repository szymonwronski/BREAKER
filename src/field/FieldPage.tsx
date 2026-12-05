import { useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { PACKET_BYTE_LENGTH, type ZoneId } from '../../contracts/index.ts'
import { useUiStore, type CrewActorId } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Brackets, PixelIcon, Shape, StatusBadge, cx, shapeKindFor } from '../ui/index.ts'
import { ChaosToolbar } from './ChaosToolbar.tsx'
import { MissionBanner, PinnedMissionStrip } from './MissionBanner.tsx'
import { QrOutboxModal } from './QrOutboxModal.tsx'
import { ReportSheet } from './ReportSheet.tsx'
import {
  FIELD_CREWS,
  ZONE_SHORT_LABEL,
  describeFacilityStatus,
  formatNodeCode,
  getCrewProfile,
} from './fieldMeta.ts'

type FieldView = 'list' | 'report' | 'outbox' | 'mission'

export interface FieldPageProps {
  /** Optional override for tests or embedded previews without URL params. */
  readonly initialNodeId?: string | null
  readonly initialView?: FieldView
  readonly initialCrewMenuOpen?: boolean
}

/**
 * Mobile gloved-hand OLED `#000000` crew terminal (`design/field/field-0`..`field-3`).
 * Routes: `/field` and `/field/node/:id`.
 */
export function FieldPage({
  initialNodeId = null,
  initialView,
  initialCrewMenuOpen = false,
}: FieldPageProps = {}) {
  const { id: routeNodeId } = useParams<{ id?: string }>()
  const location = useLocation()
  const navigate = useNavigate()

  const {
    instance,
    reconciledStates,
    simulationResult,
    dispatchedPlacements,
    outboxEvents,
    telemetry,
  } = useBreakerSync()

  const activeCrewId = useUiStore((s) => s.activeCrewId)
  const setActiveCrewId = useUiStore((s) => s.setActiveCrewId)
  const selectedZone = useUiStore((s) => s.selectedZone)
  const setSelectedZone = useUiStore((s) => s.setSelectedZone)

  const rawStep = new URLSearchParams(location.search).get('step')
  const demoStep = rawStep !== null && /^[0-9]$/.test(rawStep) ? Number(rawStep) : null

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(routeNodeId ?? initialNodeId)
  const [view, setView] = useState<FieldView>(() => {
    if (initialView) return initialView
    if (routeNodeId || initialNodeId) return 'report'
    if (demoStep === 4) return 'outbox'
    if (demoStep === 8) return 'mission'
    return 'list'
  })
  const [crewMenuOpen, setCrewMenuOpen] = useState(initialCrewMenuOpen)

  const activeZone: ZoneId = selectedZone === 'ALL' ? 'PRAGA_POLNOC' : selectedZone
  const activeCrew = getCrewProfile(activeCrewId)

  const outboxNodeNumbers = useMemo(
    () => new Set(outboxEvents.map((ev) => ev.nodeNumericId)),
    [outboxEvents],
  )

  const nodeCountByZone = useMemo(() => {
    const counts: Record<ZoneId, number> = {
      PRAGA_POLNOC: 0,
      TARGOWEK: 0,
      SRODMIESCIE: 0,
    }
    for (const node of instance.nodes) {
      counts[node.zone] = (counts[node.zone] ?? 0) + 1
    }
    return counts
  }, [instance.nodes])

  const nodeById = useMemo(
    () => new Map(instance.nodes.map((node) => [node.id, node])),
    [instance.nodes],
  )

  const zoneNodes = useMemo(() => {
    const list = instance.nodes
      .filter((node) => node.zone === activeZone)
      .map((node) => {
        const reconciled = reconciledStates[node.id]
        const forecast = simulationResult.nodeForecasts[node.id]
        const inOutbox = outboxNodeNumbers.has(node.numericId)
        const display = describeFacilityStatus({ node, reconciled, forecast, inOutbox })
        return { node, forecast, display }
      })

    list.sort((a, b) => {
      if (a.display.sortRank !== b.display.sortRank) {
        return a.display.sortRank - b.display.sortRank
      }
      const aFail = a.forecast?.failsAtMinute ?? Number.POSITIVE_INFINITY
      const bFail = b.forecast?.failsAtMinute ?? Number.POSITIVE_INFINITY
      if (aFail !== bFail) return aFail - bFail
      return a.node.numericId - b.node.numericId
    })

    return list
  }, [instance.nodes, activeZone, reconciledStates, simulationResult.nodeForecasts, outboxNodeNumbers])

  const activePlacements = useMemo(
    () =>
      dispatchedPlacements.filter(
        (placement) => reconciledStates[placement.targetNodeId]?.effectiveStatus !== 'UP',
      ),
    [dispatchedPlacements, reconciledStates],
  )

  const primaryMission = useMemo(() => {
    const inZone = activePlacements.find((p) => nodeById.get(p.targetNodeId)?.zone === activeZone)
    return inZone ?? activePlacements[0] ?? null
  }, [activePlacements, nodeById, activeZone])

  const activeNodeId = routeNodeId ?? selectedNodeId
  const activeNode = activeNodeId ? (nodeById.get(activeNodeId) ?? null) : null

  const effectiveView: FieldView = (() => {
    if (view === 'outbox') return 'outbox'
    if (view === 'mission' && primaryMission) return 'mission'
    if ((view === 'report' || routeNodeId) && activeNode) return 'report'
    return 'list'
  })()

  const openReport = (nodeId: string) => {
    setCrewMenuOpen(false)
    setSelectedNodeId(nodeId)
    setView('report')
  }

  const returnToList = () => {
    setSelectedNodeId(null)
    setView('list')
    if (routeNodeId) {
      void navigate({ pathname: '/field', search: location.search }, { replace: true })
    }
  }

  const handleSelectCrew = (crewId: CrewActorId) => {
    setActiveCrewId(crewId)
    setCrewMenuOpen(false)
  }

  const outboxCount = outboxEvents.length
  const outboxState = outboxCount > 0 ? 'queued' : telemetry.simulatedOffline ? 'idle' : 'synced'
  const outboxLabel = telemetry.simulatedOffline
    ? `Offline · ${outboxCount} × ${PACKET_BYTE_LENGTH} B`
    : outboxCount > 0
      ? `Online · ${outboxCount} × ${PACKET_BYTE_LENGTH} B`
      : 'Zsynchronizowano'

  return (
    <main
      data-testid="route-field"
      data-component="FieldPage"
      data-state={effectiveView}
      className="min-h-dvh w-full bg-oled font-sans text-[15px] leading-5 text-text tnum"
    >
      <div className="relative mx-auto flex min-h-dvh w-full max-w-[430px] flex-col overflow-x-hidden bg-oled">
        <header
          data-component="FieldTopBar"
          data-state={crewMenuOpen ? 'open' : 'default'}
          className="flex h-16 flex-none items-center justify-between gap-2 border-b border-line px-4"
        >
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={crewMenuOpen}
            data-component="CrewSwitcher"
            data-state={crewMenuOpen ? 'open' : 'closed'}
            onClick={() => setCrewMenuOpen((prev) => !prev)}
            className={cx(
              'inline-flex h-11 cursor-pointer items-center text-[14px] font-medium whitespace-nowrap text-text',
              crewMenuOpen
                ? 'gap-2 border border-text bg-line px-2.5'
                : 'gap-1.5 border border-line-2 bg-transparent px-2',
            )}
          >
            {activeCrew.title}
            {!crewMenuOpen && effectiveView !== 'list' && (
              <span className="text-text-3">· {activeCrew.unit}</span>
            )}
            <span className={cx('inline-flex', crewMenuOpen && 'rotate-180')}>
              <PixelIcon name="chev" size={10} className={crewMenuOpen ? 'text-text' : 'text-text-2'} />
            </span>
          </button>

          <span className="flex items-center gap-2">
            <span
              data-component="OutboxStatus"
              data-state={outboxState}
              className="brk-tag inline-flex items-center gap-2 text-[11px] whitespace-nowrap text-text-2"
            >
              <span
                aria-hidden="true"
                className={cx(
                  'block size-1.5 flex-none',
                  outboxState === 'synced' ? 'bg-rescue' : 'bg-text',
                )}
              />
              {outboxLabel}
            </span>

            {effectiveView === 'list' && (
              <button
                type="button"
                aria-label="Kod QR i radio"
                data-component="OutboxQrButton"
                data-state="default"
                onClick={() => {
                  setCrewMenuOpen(false)
                  setView('outbox')
                }}
                className="flex size-11 cursor-pointer items-center justify-center border border-line-2 bg-transparent text-text"
              >
                <PixelIcon name="qr" size={16} />
              </button>
            )}
          </span>
        </header>

        {effectiveView === 'list' && (
          <section className="flex min-h-0 flex-1 flex-col gap-3 px-5 pt-3 pb-6">
            <div
              role="tablist"
              aria-label="Strefa"
              data-component="Tabs"
              data-state={activeZone}
              className="grid grid-cols-3 gap-1.5"
            >
              {instance.zones.map((zone) => {
                const selected = zone.id === activeZone
                return (
                  <button
                    key={zone.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-component="ZoneTab"
                    data-state={selected ? 'selected' : 'default'}
                    onClick={() => setSelectedZone(zone.id)}
                    className={cx(
                      'flex h-14 cursor-pointer flex-col items-center justify-center gap-0.5',
                      selected
                        ? 'border border-text bg-text text-canvas'
                        : 'border border-line-2 bg-transparent text-text',
                    )}
                  >
                    <span className="brk-tag text-[11px] leading-3.5 font-medium">
                      {ZONE_SHORT_LABEL[zone.id]}
                    </span>
                    <span className="brk-mono text-[11px] leading-3.5 opacity-75">
                      ({nodeCountByZone[zone.id] ?? 0})
                    </span>
                  </button>
                )
              })}
            </div>

            {primaryMission && (
              <PinnedMissionStrip
                placement={primaryMission}
                targetNode={nodeById.get(primaryMission.targetNodeId)}
                onOpen={() => {
                  setCrewMenuOpen(false)
                  setView('mission')
                }}
              />
            )}

            <div className="flex flex-col gap-2">
              <span className="brk-tag text-[12px] leading-4 text-text-3">
                Obiekty // {ZONE_SHORT_LABEL[activeZone]} ({zoneNodes.length})
              </span>
              <div data-component="FacilityList" data-state="filtered">
                {zoneNodes.map(({ node, display }) => {
                  const shapeKind = shapeKindFor(node.silhouette)
                  return (
                    <button
                      key={node.id}
                      type="button"
                      data-component="FacilityRow"
                      data-state={display.shapeState}
                      onClick={() => openReport(node.id)}
                      className="flex min-h-16 w-full cursor-pointer items-center gap-3 border-0 border-t border-line bg-transparent py-2 text-left text-text"
                    >
                      {shapeKind ? (
                        <Shape
                          kind={shapeKind}
                          state={display.shapeState}
                          size={22}
                          tone={display.shapeState === 'nominal' ? 'text-2' : undefined}
                        />
                      ) : (
                        <PixelIcon name="gen" size={22} className="text-text-2" />
                      )}

                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[15px] leading-4.5 font-medium text-text">
                          {node.shortLabel}
                        </span>
                        <span className="brk-mono text-[11px] leading-3.5 text-text-3">
                          {formatNodeCode(node.numericId)}
                        </span>
                      </span>

                      <StatusBadge state={display.shapeState}>
                        {display.isOutboxQueued && <PixelIcon name="queue" size={10} />}
                        {display.badgeText}
                      </StatusBadge>
                    </button>
                  )
                })}
              </div>
            </div>
          </section>
        )}

        {effectiveView === 'report' && activeNode && (
          <ReportSheet
            node={activeNode}
            onBack={returnToList}
            onOpenOutbox={() => setView('outbox')}
          />
        )}

        {effectiveView === 'outbox' && (
          <QrOutboxModal
            onClose={() => {
              if (activeNode) setView('report')
              else setView('list')
            }}
          />
        )}

        {effectiveView === 'mission' && primaryMission && (
          <MissionBanner
            placement={primaryMission}
            targetNode={nodeById.get(primaryMission.targetNodeId)}
            onConfirmDone={returnToList}
            onBack={returnToList}
          />
        )}

        {crewMenuOpen && (
          <>
            <div
              data-component="CrewSwitcherScrim"
              data-state="open"
              onClick={() => setCrewMenuOpen(false)}
              className="absolute inset-x-0 top-16 bottom-0 z-20 bg-(--brk-scrim)"
            />
            <Brackets
              tone="text"
              component="CrewSwitcherMenu"
              state="open"
              role="listbox"
              aria-label="Wybierz brygadę"
              className="absolute top-18 left-4 z-30 w-80 bg-card outline outline-1 outline-text"
            >
              <span className="brk-tag block px-3.5 py-2.5 text-[11px] leading-3.5 text-text-3">
                Brygada na tym urządzeniu
              </span>
              {FIELD_CREWS.map((crew) => {
                const selected = crew.id === activeCrewId
                return (
                  <button
                    key={crew.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-component="CrewOption"
                    data-state={selected ? 'selected' : 'default'}
                    onClick={() => handleSelectCrew(crew.id)}
                    className={cx(
                      'flex min-h-16 w-full cursor-pointer items-center gap-3 border-0 border-t border-line px-3.5 py-2 text-left text-text',
                      selected ? 'bg-line' : 'bg-transparent',
                    )}
                  >
                    {crew.avatarUrl ? (
                      <img
                        src={crew.avatarUrl}
                        alt=""
                        width={48}
                        height={48}
                        className="pixelated block size-12 bg-oled"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="brk-mono flex size-12 items-center justify-center bg-oled text-[12px] text-text-3 outline outline-1 outline-line-2"
                      >
                        {crew.badgeCode}
                      </span>
                    )}
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[15px] leading-4.5 font-medium">{crew.title}</span>
                      <span className="brk-tag text-[11px] leading-3.5 text-text-3">{crew.unit}</span>
                    </span>
                    {selected && (
                      <span className="ml-auto text-text">
                        <PixelIcon name="check" size={14} />
                      </span>
                    )}
                  </button>
                )
              })}
            </Brackets>
          </>
        )}

        <ChaosToolbar />
      </div>
    </main>
  )
}

export default FieldPage
