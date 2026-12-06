import { useCallback, useEffect, useRef, useState } from 'react'
import type { InterventionPlacement, NodeType } from '../../contracts/index.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { Countdown, PixelIcon, Runway, Shape, Switch, Tag, facilityDisplayName, shapeKindFor } from '../ui/index.ts'
import { RESOURCE_LABEL, formatPeople } from './overlayCopy.ts'

/** `Agregat Mobilny #1 (250 kVA · PSP)` -> `Agregat #1` and `250 kVA`. */
function splitAssetName(name: string): { title: string; spec: string | null } {
  const match = /^(.*?)\s*\(([^·)]*)/.exec(name)
  const title = (match?.[1] ?? name).replace(' Mobilny', '')
  return { title, spec: match?.[2]?.trim() || null }
}

const SAVED_LABEL: Partial<Record<NodeType, string>> = {
  TELECOM_LTE: RESOURCE_LABEL.COMMS,
  WATER_PUMP: RESOURCE_LABEL.WATER,
  SUBSTATION_GPZ: RESOURCE_LABEL.POWER,
  DISTRICT_HEATING: RESOURCE_LABEL.HEAT,
}

/** The button of the HQ · 1 rail that opens the plan; hovering it already draws the cyan preview on the map. */
export function SimulateInterventionButton({ onOpen }: { onOpen: () => void }) {
  const setHovering = useUiStore((s) => s.setIsHoveringIntervention)
  return (
    <Switch
      variant="alert"
      icon="bolt"
      component="SimulateInterventionButton"
      onClick={onOpen}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      onFocus={() => setHovering(true)}
      onBlur={() => setHovering(false)}
    >
      Symuluj interwencję
    </Switch>
  )
}

function AssignmentRow({ placement }: { placement: InterventionPlacement }) {
  const { instance } = useBreakerSync()
  const scrubberMinute = useUiStore((s) => s.scrubberMinute)
  const node = instance.nodes.find((n) => n.id === placement.targetNodeId)
  const kind = node ? shapeKindFor(node.silhouette) : null
  // ETA and limit count down with the timeline playhead; the margin between them does not change.
  const eta = Math.max(0, placement.etaMinutes - scrubberMinute)
  const limit = Math.max(0, placement.etaMinutes + placement.arrivalMarginMinutes - scrubberMinute)
  const onSite = placement.etaMinutes <= scrubberMinute
  const inReach = placement.arrivalMarginMinutes >= 0
  const { title, spec } = splitAssetName(placement.assetName)
  return (
    <div data-component="AssignmentRow" data-state={inReach ? 'in-reach' : 'late'} className="flex flex-col gap-2.5 border-t border-line py-4">
      <div className="flex items-center gap-2 text-sm leading-5 font-medium whitespace-nowrap">
        <span className="text-text-2">
          <PixelIcon name={placement.providesResource === 'WATER' ? 'drop' : 'gen'} size={14} />
        </span>
        {title}
        {spec !== null && <span className="brk-mono text-xs font-normal text-text-3">{spec}</span>}
        <span className="text-text-3">
          <PixelIcon name="arrow" size={12} />
        </span>
        {kind !== null && <Shape kind={kind} state="rescued" size={22} />}
        <span className="min-w-0 truncate">{node ? facilityDisplayName(node) : placement.targetNodeName}</span>
      </div>
      <Runway
        minutes={limit}
        marginFrom={eta}
        variant="rescue"
        label={onSite ? `Na miejscu, limit ${limit} min` : `ETA ${eta} min, limit ${limit} min`}
      />
      <span className="brk-mono text-xs leading-4 text-text-2">
        {onSite ? 'NA MIEJSCU' : `ETA ${eta}m`} · LIMIT {limit}m ·{' '}
        <span className={inReach ? 'text-rescue' : 'text-alert'}>
          MARŻA {placement.arrivalMarginMinutes >= 0 ? '+' : '-'}
          {Math.abs(placement.arrivalMarginMinutes)}m
        </span>
      </span>
    </div>
  )
}

/** HQ · 3: PLAN INTERWENCJI in the right rail. */
export function InterventionPlan() {
  const { optimalPlan, dispatchedPlacements, previewResult, simulationResult, instance, actions } = useBreakerSync()
  const activeDrawer = useUiStore((s) => s.activeDrawer)
  const setIsPlanOpen = useUiStore((s) => s.setIsPlanOpen)
  const setHovering = useUiStore((s) => s.setIsHoveringIntervention)
  const [busy, setBusy] = useState(false)

  const dispatched = dispatchedPlacements.length > 0
  const placements = dispatched ? dispatchedPlacements : optimalPlan.placements

  const closePlan = useCallback(() => {
    setHovering(false)
    setIsPlanOpen(false)
  }, [setHovering, setIsPlanOpen])

  // Escape returns cleanly to the critical queue unless a modal drawer is on top.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || activeDrawer !== 'NONE') return
      event.preventDefault()
      closePlan()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeDrawer, closePlan])

  // Once assets are dispatched the solver re-runs with them committed and recommends nothing, so the
  // solve time of the plan that was dispatched is kept, and the saved list comes from the live forecast.
  const solvedMs = useRef<number | null>(null)
  if (!dispatched && optimalPlan.placements.length > 0) solvedMs.current = optimalPlan.solverComputeTimeMs
  const forecast = dispatched ? simulationResult : previewResult

  const nodeById = new Map(instance.nodes.map((n) => [n.id, n]))
  const saved = instance.nodes.filter((n) => forecast.nodeForecasts[n.id]?.rescuedByIntervention)
  // Root faults (the GPZ that tripped) and backup sources are not facilities the reserve could still reach,
  // and a node failing exactly at the horizon survives the 4 h window.
  const unsaved = forecast.urgencyQueue.filter((f) => {
    const type = nodeById.get(f.nodeId)?.type
    return (
      f.failsAtMinute !== null &&
      f.failsAtMinute < forecast.horizonMinutes &&
      !f.rescuedByIntervention &&
      type !== 'SUBSTATION_GPZ' &&
      type !== 'BACKUP_SOURCE'
    )
  })

  const dispatch = async () => {
    if (busy || dispatched || placements.length === 0) return
    setBusy(true)
    try {
      await actions.dispatchPlan(optimalPlan)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      data-component="InterventionPlan"
      data-state={dispatched ? 'dispatched' : 'preview'}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-7 pt-4.5 pb-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            data-component="PlanBackButton"
            data-state="default"
            onClick={closePlan}
            className="brk-tag inline-flex h-8 cursor-pointer items-center gap-2 border-0 bg-transparent px-0 text-[11px] leading-4 text-text-2 hover:text-text"
          >
            <PixelIcon name="back" size={10} />
            Kolejka krytyczna
          </button>
          <button
            type="button"
            aria-label="Zamknij plan interwencji"
            data-component="PlanCloseButton"
            data-state="default"
            onClick={closePlan}
            className="flex size-8 flex-none cursor-pointer items-center justify-center border border-line bg-transparent text-text-2 hover:border-text hover:text-text"
          >
            <PixelIcon name="close" size={10} />
          </button>
        </div>

        <div className="flex items-baseline justify-between gap-3">
          <h2 className="brk-tag m-0 text-[13px] leading-4.5 font-medium">Plan interwencji</h2>
          {solvedMs.current !== null && (
            <span className="brk-mono text-xs leading-4 whitespace-nowrap text-text-3">[ {solvedMs.current.toFixed(2)} ms ]</span>
          )}
        </div>
        <div>
          {placements.map((p) => (
            <AssignmentRow key={p.assetId} placement={p} />
          ))}
        </div>

        {saved.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <Tag tone="text-3">Utrzymane</Tag>
            {saved.map((node) => (
              <span key={node.id} className="brk-mono flex items-center gap-2.5 text-[13px] leading-5 uppercase">
                <span className="text-rescue">
                  <PixelIcon name="check" size={12} />
                </span>
                {SAVED_LABEL[node.type] ? `${formatPeople(node.peopleAffected)} OS. · ${SAVED_LABEL[node.type]}` : node.name}
              </span>
            ))}
          </div>
        )}

        {unsaved.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-line pt-4">
            <Tag tone="text-3">Poza zasięgiem rezerwy ({unsaved.length})</Tag>
            {unsaved.map((f) => {
              const node = nodeById.get(f.nodeId)
              const kind = node ? shapeKindFor(node.silhouette) : null
              return (
                <div key={f.nodeId} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2.5 border-t border-line py-3.5">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="flex items-center gap-2.5">
                      {kind !== null && <Shape kind={kind} state="down" size={22} />}
                      <span className="truncate text-[15px] leading-5 font-medium whitespace-nowrap">{node?.name ?? f.nodeId}</span>
                    </span>
                    <Tag>Wymagana ewakuacja / 3. agregat</Tag>
                  </div>
                  <Countdown minutes={f.failsAtMinute} size={32} className="self-center text-right" />
                  <div className="col-span-full">
                    <Runway minutes={f.failsAtMinute} label={`${node?.name ?? f.nodeId}: T+${f.failsAtMinute}m`} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      <div className="flex flex-none flex-col gap-2.5 border-t border-line px-7 pt-5.5 pb-6.5">
        <Switch
          variant="commit"
          icon="arrow"
          meta={`[ ${placements.length * 28} B ]`}
          component="DispatchButton"
          state={dispatched ? 'dispatched' : undefined}
          disabled={busy || dispatched || placements.length === 0}
          onClick={dispatch}
        >
          {dispatched ? 'Zadysponowano' : 'Zadysponuj zasoby'}
        </Switch>
        {dispatched && (
          <button
            type="button"
            data-component="ReturnToMonitoringButton"
            data-state="default"
            onClick={closePlan}
            className="brk-mono inline-flex h-10 w-full cursor-pointer items-center justify-center border border-line-2 bg-transparent text-xs text-text hover:border-text"
          >
            [ ← WRÓĆ DO MONITORINGU ]
          </button>
        )}
      </div>
    </section>
  )
}
