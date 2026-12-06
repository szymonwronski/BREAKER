import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  PACKET_BYTE_LENGTH,
  type BreakerEvent,
  type HybridLogicalClock,
  type InfrastructureNode,
  type InterventionPlacement,
  type ZoneId,
} from '../../contracts/index.ts'
import { useUiStore, type CrewActorId } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Brackets, PixelIcon, Shape, StatusBadge, cx, facilityDisplayName, shapeKindFor, useDismiss } from '../ui/index.ts'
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

function missionKey(placement: InterventionPlacement): string {
  return `${placement.assetId}:${placement.targetNodeId}`
}

function hlcAfter(a: HybridLogicalClock, b: HybridLogicalClock): boolean {
  return (a.wallTimeMs - b.wallTimeMs || a.logicalCounter - b.logicalCounter || a.actorId - b.actorId) > 0
}

/**
 * Missions a crew already confirmed, read from the shared event log so the answer survives a reload
 * and is the same on every phone. A hookup is the crew's `UP` report carrying the asset's buffer,
 * stamped after the latest dispatch to that node (the same rule `breakerCore` uses for auto-recall).
 */
function hookedUpMissionKeys(
  placements: readonly InterventionPlacement[],
  events: readonly BreakerEvent[],
  nodes: readonly InfrastructureNode[],
): ReadonlySet<string> {
  const confirmed = new Set<string>()
  if (placements.length === 0) return confirmed
  const nodeIdByNumeric = new Map(nodes.map((n) => [n.numericId, n.id]))
  const lastDispatch = new Map<string, HybridLogicalClock>()
  const hookups: { readonly nodeId: string; readonly bufferMinutes: number; readonly hlc: HybridLogicalClock }[] = []
  for (const ev of events) {
    const nodeId = nodeIdByNumeric.get(ev.nodeNumericId)
    if (nodeId === undefined) continue
    if (ev.eventType === 'DISPATCH_INTERVENTION') {
      const prev = lastDispatch.get(nodeId)
      if (!prev || hlcAfter(ev.hlc, prev)) lastDispatch.set(nodeId, ev.hlc)
    } else if (ev.eventType === 'STATUS_REPORT' && ev.status === 'UP' && ev.bufferMinutes > 0) {
      hookups.push({ nodeId, bufferMinutes: ev.bufferMinutes, hlc: ev.hlc })
    }
  }
  for (const placement of placements) {
    const dispatchedAt = lastDispatch.get(placement.targetNodeId)
    const done = hookups.some(
      (h) =>
        h.nodeId === placement.targetNodeId &&
        h.bufferMinutes === placement.addedBufferMinutes &&
        (dispatchedAt === undefined || hlcAfter(h.hlc, dispatchedAt)),
    )
    if (done) confirmed.add(missionKey(placement))
  }
  return confirmed
}

/** Crisp pixel north-east arrow (SVG — zero Unicode emoji). */
function PixelArrowUpRight() {
  return (
    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 8 8" className="pixelated block flex-none">
      <path d="M2 1h5v5H6V3H5v1H4v1H3v1H2v1H1V6h1V5h1V4h1V3h1V2H2V1z" fill="currentColor" />
    </svg>
  )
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
    events,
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
  const crewButtonRef = useRef<HTMLButtonElement>(null)
  const crewMenuRef = useRef<HTMLDivElement>(null)
  useDismiss(crewMenuOpen, { inside: [crewButtonRef, crewMenuRef], onDismiss: () => setCrewMenuOpen(false) })
  const [confirmedMissions, setConfirmedMissions] = useState<readonly string[]>([])
  const [hookupBanner, setHookupBanner] = useState<string | null>(null)

  // Clear local confirmed mission markers when a demo reset clears all dispatched placements.
  useEffect(() => {
    if (dispatchedPlacements.length === 0 && confirmedMissions.length > 0) {
      setConfirmedMissions([])
    }
  }, [dispatchedPlacements.length, confirmedMissions.length])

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

  // Every zone's list reserves the tallest zone's height (64 px rows), so switching zones never changes
  // the page height: no scroll jump and no scrollbar appearing / disappearing (index.css keeps the gutter).
  const facilityListMinHeight = `${Math.max(0, ...Object.values(nodeCountByZone)) * 4}rem`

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

  const confirmedSet = useMemo(() => new Set(confirmedMissions), [confirmedMissions])
  const hookedUpSet = useMemo(
    () => hookedUpMissionKeys(dispatchedPlacements, events, instance.nodes),
    [dispatchedPlacements, events, instance.nodes],
  )

  const activePlacements = useMemo(
    () =>
      dispatchedPlacements.filter((placement) => {
        const key = missionKey(placement)
        return !confirmedSet.has(key) && !hookedUpSet.has(key)
      }),
    [dispatchedPlacements, confirmedSet, hookedUpSet],
  )

  // An order from HQ opens the mission card on whatever screen the crew is on (QR outbox, report,
  // crew menu): the pinned strip alone lives only on the facility list. Orders already showing on the
  // first render are left as they are. An order counts as new when it was not active a moment ago, so
  // the same asset sent to the same node again after a demo reset opens the card again.
  const previousMissionsRef = useRef<ReadonlySet<string> | null>(null)
  useEffect(() => {
    const keys = activePlacements.map(missionKey)
    const previous = previousMissionsRef.current
    previousMissionsRef.current = new Set(keys)
    if (previous === null) return
    const arrived = keys.some((key) => !previous.has(key))
    if (!arrived) return
    setCrewMenuOpen(false)
    setHookupBanner(null)
    setView('mission')
  }, [activePlacements])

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
    setHookupBanner(null)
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

  const handleMissionConfirmed = (placement: InterventionPlacement) => {
    const key = missionKey(placement)
    setConfirmedMissions((prev) => (prev.includes(key) ? prev : [...prev, key]))
    setHookupBanner(`PODPIĘCIE POTWIERDZONE · ${PACKET_BYTE_LENGTH} B`)
    returnToList()
  }

  const handleSelectCrew = (crewId: CrewActorId) => {
    setActiveCrewId(crewId)
    setCrewMenuOpen(false)
  }

  const outboxCount = outboxEvents.length
  const relayState = telemetry.relayState
  let outboxState: 'offline' | 'queued' | 'live' | 'connecting' | 'local'
  let outboxLabel: string
  let outboxTextTone: string
  let outboxDotTone: string
  let outboxTitle: string | undefined

  if (telemetry.simulatedOffline) {
    outboxState = outboxCount > 0 ? 'queued' : 'offline'
    outboxLabel = `OFFLINE · ${outboxCount}×${PACKET_BYTE_LENGTH} B`
    outboxTextTone = 'text-alert'
    outboxDotTone = 'bg-alert'
    outboxTitle = 'Symulowany brak sieci — raporty kolejkowane lokalnie jako pakiety 28 B'
  } else if (relayState === 'CONNECTING' || relayState === 'BACKOFF') {
    outboxState = 'connecting'
    outboxLabel = 'ŁĄCZENIE...'
    outboxTextTone = 'text-text-3'
    outboxDotTone = 'bg-text-3'
    outboxTitle = 'Trwa łączenie z relayem synchronizacji...'
  } else if (relayState === 'OPEN') {
    outboxState = outboxCount > 0 ? 'queued' : 'live'
    outboxLabel = outboxCount > 0 ? `ONLINE · ${outboxCount}×${PACKET_BYTE_LENGTH} B` : 'ONLINE'
    outboxTextTone = 'text-text'
    outboxDotTone = 'bg-rescue'
    outboxTitle = 'Online — synchronizacja live z relayem WebSocket aktywna'
  } else {
    outboxState = outboxCount > 0 ? 'queued' : 'local'
    outboxLabel = outboxCount > 0 ? `ONLINE · ${outboxCount}×${PACKET_BYTE_LENGTH} B` : 'ONLINE'
    outboxTextTone = 'text-text-2'
    outboxDotTone = 'bg-text'
    outboxTitle = 'Online — tryb lokalny (karty tej przeglądarki). Połącz ?room= lub ?relay= dla synchronizacji między urządzeniami.'
  }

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
          className="flex h-16 flex-none items-center justify-between gap-2 border-b border-line px-3.5"
        >
          <button
            ref={crewButtonRef}
            type="button"
            aria-haspopup="listbox"
            aria-expanded={crewMenuOpen}
            data-component="CrewSwitcher"
            data-state={crewMenuOpen ? 'open' : 'closed'}
            onClick={() => setCrewMenuOpen((prev) => !prev)}
            className={cx(
              'inline-flex h-11 min-w-0 cursor-pointer items-center text-[13px] font-medium whitespace-nowrap text-text',
              crewMenuOpen
                ? 'gap-2 border border-text bg-line px-2'
                : 'gap-1.5 border border-line-2 bg-transparent px-2',
            )}
          >
            <img
              src={activeCrew.avatarUrl}
              alt=""
              width={24}
              height={24}
              data-component="CrewAvatar"
              data-crew-id={activeCrew.id}
              className="pixelated block size-6 flex-none bg-oled"
            />
            <span className="truncate">{activeCrew.title}</span>
            <span className={cx('inline-flex flex-none', crewMenuOpen && 'rotate-180')}>
              <PixelIcon name="chev" size={10} className={crewMenuOpen ? 'text-text' : 'text-text-2'} />
            </span>
          </button>

          <span className="flex flex-none items-center gap-2">
            <span
              data-component="OutboxStatus"
              data-state={outboxState}
              title={outboxTitle}
              className={cx('brk-tag inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap', outboxTextTone)}
            >
              <span
                aria-hidden="true"
                className={cx('block size-1.5 flex-none', outboxDotTone)}
              />
              {outboxLabel}
            </span>

            <button
              type="button"
              aria-label="Kod QR i radio"
              data-component="OutboxQrButton"
              data-state={effectiveView === 'outbox' ? 'open' : 'default'}
              onClick={() => {
                setCrewMenuOpen(false)
                if (effectiveView === 'outbox') {
                  if (activeNode) setView('report')
                  else setView('list')
                } else {
                  setView('outbox')
                }
              }}
              className={cx(
                'relative flex size-11 flex-none cursor-pointer items-center justify-center border bg-transparent text-text',
                effectiveView === 'outbox' ? 'border-text bg-line' : 'border-line-2',
              )}
            >
              <PixelIcon name="qr" size={16} />
              {outboxCount > 0 && (
                <span
                  data-component="OutboxCountBadge"
                  className="brk-mono absolute -top-1 -right-1 flex min-w-4 items-center justify-center bg-alert px-1 text-[10px] leading-4 font-medium text-canvas"
                >
                  {outboxCount}
                </span>
              )}
            </button>
          </span>
        </header>

        <div className="flex h-9 flex-none items-center justify-between gap-2 border-b border-line px-4">
          <span className="brk-tag truncate text-[10px] leading-3.5 text-text-3">
            {activeCrew.unit} · {activeCrew.badgeCode}
          </span>
          <Link
            to="/hq"
            data-component="HqRouteLink"
            data-state="default"
            className="brk-tag hidden h-6 items-center gap-1.5 border border-line-2 px-2 text-[10px] leading-3.5 text-text-2 no-underline hover:border-text hover:text-text min-[900px]:inline-flex"
          >
            Sztab HQ
            <PixelArrowUpRight />
          </Link>
        </div>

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

            {hookupBanner && (
              <div
                role="status"
                data-component="HookupConfirmedBanner"
                data-state="confirmed"
                className="flex items-center justify-between gap-3 border border-rescue bg-rescue-tint px-3.5 py-2.5"
              >
                <span className="brk-tag flex items-center gap-2 text-[12px] leading-4 font-medium text-rescue">
                  <PixelIcon name="check" size={12} />
                  {hookupBanner}
                </span>
                <button
                  type="button"
                  aria-label="Zamknij komunikat"
                  onClick={() => setHookupBanner(null)}
                  className="flex size-7 flex-none cursor-pointer items-center justify-center border-0 bg-transparent text-rescue"
                >
                  <PixelIcon name="close" size={10} />
                </button>
              </div>
            )}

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
              <div data-component="FacilityList" data-state="filtered" style={{ minHeight: facilityListMinHeight }}>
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
                          {facilityDisplayName(node)}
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
            onConfirmDone={handleMissionConfirmed}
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
              ref={crewMenuRef}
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
                    data-crew-id={crew.id}
                    data-state={selected ? 'selected' : 'default'}
                    onClick={() => handleSelectCrew(crew.id)}
                    className={cx(
                      'flex min-h-16 w-full cursor-pointer items-center gap-3 border-0 border-t border-line px-3.5 py-2 text-left text-text',
                      selected ? 'bg-line' : 'bg-transparent',
                    )}
                  >
                    <img
                      src={crew.avatarUrl}
                      alt=""
                      width={48}
                      height={48}
                      data-component="CrewAvatar"
                      data-crew-id={crew.id}
                      className="pixelated block size-12 flex-none bg-oled"
                    />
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
