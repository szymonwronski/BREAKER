import {
  DEFAULT_EMERGENCY_ASSETS,
  type AssetKind,
  type InfrastructureNode,
  type InterventionPlacement,
  type NodeCascadeForecast,
  type ResourceKind,
} from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Countdown, cx, facilityDisplayName, formatCountdown, PixelIcon, Runway, Shape, shapeKindFor, Switch, type ShapeState } from '../ui/index.ts'
import { clockAt, formatPlayhead } from './FutureScrubber.tsx'
import { NodeInspector, peopleLabel, shapeStateOf, SimulateNodeFailureButton, threatShapeState } from './NodeInspector.tsx'

const UPPER = 'font-mono uppercase tracking-[0.04em]'
const HEADING = cx(UPPER, 'm-0 text-[13px] font-medium leading-4.5')
const HEADING_META = 'whitespace-nowrap font-mono text-[12px] leading-4 text-text-3'
const SUBTITLE = cx(UPPER, 'text-[11px] leading-4')

const BOTTLENECK_LABEL: Record<ResourceKind, string> = {
  POWER: 'Brak zasilania',
  WATER: 'Woda (brak ciśnienia)',
  COMMS: 'Brak łączności',
  HEAT: 'Brak ciepła',
}

const ASSET_LABEL: Record<AssetKind, { one: string; few: string }> = {
  MOBILE_GENERATOR: { one: 'AGREGAT', few: 'AGREGATY' },
  WATER_TANKER: { one: 'CYSTERNA', few: 'CYSTERNY' },
  SWITCHING_CREW: { one: 'EKIPA', few: 'EKIPY' },
}

/** Polish count agreement: 1 ZAGROŻONY, 2–4 ZAGROŻONE, 5+ ZAGROŻONYCH. */
function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one
  const tens = count % 100
  return count % 10 >= 2 && count % 10 <= 4 && (tens < 12 || tens > 14) ? few : many
}

function NodeGlyph({ node, state }: { node: InfrastructureNode; state: ShapeState }) {
  const kind = shapeKindFor(node.silhouette)
  if (!kind) return <PixelIcon name="gen" size={16} className={state === 'nominal' ? 'text-text-2' : 'text-alert'} />
  return <Shape kind={kind} state={state} size={22} className="size-4.5" />
}

interface QueueEntry {
  readonly node: InfrastructureNode
  readonly forecast: NodeCascadeForecast
  readonly failsAt: number
  /** The static plan's minute when the live forecast fails earlier (NOTES §8). */
  readonly catalogFailsAt: number | null
}

function QueueRow({ entry, scrubberMinute }: { entry: QueueEntry; scrubberMinute: number }) {
  const setSelectedNodeId = useUiStore((s) => s.setSelectedNodeId)
  const { node, forecast, failsAt, catalogFailsAt } = entry
  const displayName = facilityDisplayName(node)
  const reason = forecast.bottleneckResource ? BOTTLENECK_LABEL[forecast.bottleneckResource] : 'Awaria'
  const label = `${displayName}: ${formatCountdown(failsAt)}`
  const drift = catalogFailsAt === null ? null : failsAt - catalogFailsAt

  return (
    <button
      type="button"
      data-component="QueueRow"
      data-state={forecast.hasUnresolvedConflict ? 'conflict' : forecast.rescuedByIntervention ? 'rescued' : 'pending'}
      data-node-id={node.id}
      onClick={() => setSelectedNodeId(node.id)}
      className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2.5 border-0 border-t border-solid border-line bg-transparent py-3.5 text-left text-text"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-2.5">
          <NodeGlyph node={node} state={threatShapeState(forecast)} />
          <span className="truncate text-[15px] font-medium leading-5">{displayName}</span>
        </span>
        <span className={cx(SUBTITLE, 'truncate text-text-2')}>
          {/* Off T0 the minutes left replace the head count, so the line stays on one row (hq-5). */}
          {reason} · {scrubberMinute > 0 ? `za ${failsAt - scrubberMinute}m` : peopleLabel(node)}
        </span>
        {catalogFailsAt !== null && drift !== null && (
          <span data-component="DriftBadge" data-state="earlier" className={cx(SUBTITLE, 'text-text-3')}>
            Plan stat.: <s>{catalogFailsAt}m</s> <span className="text-alert">({drift}m)</span>
          </span>
        )}
      </div>
      <div className="flex flex-col items-end justify-center self-center text-right">
        <Countdown minutes={failsAt} className="text-right" />
        <span data-component="FailureClock" className="font-mono text-[11px] leading-3.5 text-text-3">
          {clockAt(failsAt)}
        </span>
      </div>
      <div className="col-span-full">
        <Runway minutes={failsAt} label={label} />
      </div>
    </button>
  )
}

function FailedRow({ entry }: { entry: QueueEntry }) {
  const setSelectedNodeId = useUiStore((s) => s.setSelectedNodeId)
  return (
    <button
      type="button"
      data-component="QueueRow"
      data-state="failed"
      data-node-id={entry.node.id}
      onClick={() => setSelectedNodeId(entry.node.id)}
      className="flex h-10 w-full cursor-pointer items-center justify-between gap-3 border-0 border-t border-solid border-line bg-transparent p-0 text-left"
    >
      <span className="flex items-center gap-2.5 text-[14px] leading-4.5 text-text-2">
        <NodeGlyph node={entry.node} state="down" />
        {facilityDisplayName(entry.node)}
      </span>
      <span className="font-mono text-[12px] text-alert">PADŁ {formatCountdown(entry.failsAt)}</span>
    </button>
  )
}

/** `Agregat Mobilny #1 (250 kVA · PSP)` -> `AGREGAT #1`. */
function assetShortName(placement: InterventionPlacement): string {
  const asset = DEFAULT_EMERGENCY_ASSETS.find((a) => a.id === placement.assetId)
  const number = /#\d+/.exec(placement.assetName)?.[0]
  const kind = asset ? ASSET_LABEL[asset.kind].one : placement.assetName.split(' ')[0]!.toUpperCase()
  return number ? `${kind} ${number}` : kind
}

/** The ETA counts down with the timeline playhead; from the ETA on, the asset is on site. */
function DispatchedBadge({ placement }: { placement: InterventionPlacement }) {
  const scrubberMinute = useUiStore((s) => s.scrubberMinute)
  const etaLeft = placement.etaMinutes - scrubberMinute
  const onSite = etaLeft <= 0
  return (
    <span
      data-component="DispatchedBadge"
      data-state={onSite ? 'on-site' : 'en-route'}
      className="inline-flex items-center gap-2 self-start border border-rescue px-2 py-[3px] font-mono text-[12px] leading-4 text-rescue"
    >
      <PixelIcon name="gen" size={12} />
      {onSite
        ? `[ ${assetShortName(placement)} NA MIEJSCU ]`
        : `[ ${assetShortName(placement)} W DRODZE · ETA ${etaLeft}m ]`}
    </span>
  )
}

function Dispatched() {
  const { instance, dispatchedPlacements, simulationResult } = useBreakerSync()
  if (dispatchedPlacements.length === 0) return null
  return (
    <section data-component="DispatchedList" className="flex flex-none flex-col gap-3 border-t border-line px-7 pt-4.5 pb-2">
      <span className={cx(SUBTITLE, 'text-text-3')}>Zadysponowane ({dispatchedPlacements.length})</span>
      {dispatchedPlacements.map((placement) => {
        const node = instance.nodes.find((n) => n.id === placement.targetNodeId)
        const kind = node ? shapeKindFor(node.silhouette) : null
        return (
          <div key={`${placement.assetId}-${placement.targetNodeId}`} className="flex items-center gap-3.5">
            {kind && <Shape kind={kind} state={shapeStateOf(simulationResult.nodeForecasts[placement.targetNodeId])} />}
            <div className="flex flex-col gap-1.5">
              <span className="text-[14px] font-medium leading-4.5">{node ? facilityDisplayName(node) : placement.targetNodeName}</span>
              <DispatchedBadge placement={placement} />
            </div>
          </div>
        )
      })}
    </section>
  )
}

const COMPACT_ASSET_TAG: Record<AssetKind, string> = {
  MOBILE_GENERATOR: 'GEN',
  WATER_TANKER: 'WODA',
  SWITCHING_CREW: 'EKIPA',
}

/** `[ 2× GEN · 1× WODA ]` from the plan's placements. */
function planMeta(placements: readonly InterventionPlacement[]): string {
  const counts = new Map<AssetKind, number>()
  for (const p of placements) {
    const kind = DEFAULT_EMERGENCY_ASSETS.find((a) => a.id === p.assetId)?.kind
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const parts = [...counts].map(([kind, n]) => `${n}× ${COMPACT_ASSET_TAG[kind]}`)
  return `[ ${parts.join(' · ')} ]`
}

function InterventionFooter() {
  const { optimalPlan } = useBreakerSync()
  const setIsHoveringIntervention = useUiStore((s) => s.setIsHoveringIntervention)
  const setIsPlanOpen = useUiStore((s) => s.setIsPlanOpen)
  return (
    <section className="flex-none border-t border-line px-7 pt-5.5 pb-6.5">
      {optimalPlan.placements.length === 0 ? (
        <span data-component="NoFurtherActions" className={cx(UPPER, 'flex h-14 items-center text-[12px] leading-4 text-text-2')}>
          Brak dalszych działań — zasoby zadysponowane
        </span>
      ) : (
        <Switch
          variant="alert"
          icon="bolt"
          component="SimulateInterventionButton"
          meta={planMeta(optimalPlan.placements)}
          onMouseEnter={() => setIsHoveringIntervention(true)}
          onMouseLeave={() => setIsHoveringIntervention(false)}
          onFocus={() => setIsHoveringIntervention(true)}
          onBlur={() => setIsHoveringIntervention(false)}
          onClick={() => {
            setIsHoveringIntervention(false)
            setIsPlanOpen(true)
          }}
        >
          Symuluj interwencję
        </Switch>
      )}
    </section>
  )
}

function CriticalQueue() {
  const { instance, simulationResult, catalogBaselineResult } = useBreakerSync()
  const scrubberMinute = useUiStore((s) => s.scrubberMinute)
  const nodes = new Map(instance.nodes.map((n) => [n.id, n]))

  const entries: QueueEntry[] = []
  for (const forecast of simulationResult.urgencyQueue) {
    const node = nodes.get(forecast.nodeId)
    // Backup generators are not facilities; their runway shows in the inspector of the node they feed.
    if (!node || node.type === 'BACKUP_SOURCE' || forecast.failsAtMinute === null) continue
    const catalog = catalogBaselineResult.nodeForecasts[node.id]?.failsAtMinute ?? null
    entries.push({
      node,
      forecast,
      failsAt: forecast.failsAtMinute,
      // Only reality running ahead of the binder is drift; a dispatched asset pushing a failure later is not.
      catalogFailsAt: catalog !== null && forecast.failsAtMinute < catalog ? catalog : null,
    })
  }
  // Roots that are already down (T+0) always sit in the failed strip, so the countdown starts at the first future failure.
  const failed = entries.filter((e) => e.failsAt <= scrubberMinute)
  const pending = entries.filter((e) => e.failsAt > scrubberMinute)
  const scrubbed = scrubberMinute > 0

  return (
    <>
      <section data-component="CriticalQueue" data-state={scrubbed ? 'scrubbed' : 'now'} className="flex min-h-0 flex-auto flex-col gap-2.5 overflow-auto px-7 pt-5.5 pb-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={HEADING}>{scrubbed ? `Kolejka // podgląd ${formatPlayhead(scrubberMinute)}` : 'Kolejka krytyczna'}</h2>
          <span className={HEADING_META}>
            {scrubbed
              ? `[ ${failed.length} PADŁO · ${pending.length} ${plural(pending.length, 'ZAGROŻONY', 'ZAGROŻONE', 'ZAGROŻONYCH')} ]`
              : `[ T0 ${clockAt(0)} · ${pending.length} ${plural(pending.length, 'ZAGROŻONY', 'ZAGROŻONE', 'ZAGROŻONYCH')} ]`}
          </span>
        </div>
        <div>
          {pending.map((entry) => <QueueRow key={entry.node.id} entry={entry} scrubberMinute={scrubberMinute} />)}
        </div>
        {failed.length > 0 && (
          <div data-component="FailedStrip" className="flex flex-col pt-2">
            <span className={cx(SUBTITLE, 'text-text-3')}>Padło ({failed.length})</span>
            {failed.map((entry) => <FailedRow key={entry.node.id} entry={entry} />)}
          </div>
        )}
      </section>
      <Dispatched />
      <InterventionFooter />
    </>
  )
}

function ReserveReady() {
  const { dispatchedPlacements } = useBreakerSync()
  const dispatched = new Set(dispatchedPlacements.map((p) => p.assetId))
  const free = DEFAULT_EMERGENCY_ASSETS.filter((a) => !dispatched.has(a.id))
  const generators = free.filter((a) => a.kind === 'MOBILE_GENERATOR')
  const tankers = free.filter((a) => a.kind === 'WATER_TANKER')
  // `Agregat Mobilny #1 (250 kVA · PSP)` -> `250`; `Cysterna … (10 000 L · MPWiK)` -> `10 000 L`.
  const kva = generators.map((a) => /(\d+)\s*kVA/.exec(a.name)?.[1]).filter(Boolean)
  const litres = tankers.map((a) => /\(([\d\s]+L)/.exec(a.name)?.[1]).filter(Boolean)
  const line = 'flex items-center gap-2.5 whitespace-nowrap font-mono text-[12px] leading-4.5 text-text'

  return (
    <section data-component="ReserveReady" className="mt-auto flex flex-none flex-col gap-2 border-t border-line px-7 pt-4.5 pb-6">
      <span className={cx(SUBTITLE, 'text-text-3')}>Rezerwa gotowa</span>
      {generators.length > 0 && (
        <span className={line}>
          <PixelIcon name="gen" size={14} className="text-text-2" />
          {generators.length}× AGREGAT{kva.length > 0 && ` (${kva.join('/')} kVA)`}
        </span>
      )}
      {tankers.length > 0 && (
        <span className={line}>
          <PixelIcon name="drop" size={14} className="text-text-2" />
          {tankers.length}× CYSTERNA{litres.length > 0 && ` (${litres.join(', ')})`}
        </span>
      )}
    </section>
  )
}

/** First substation in the active zone: what the nominal rail's failure drill knocks out. */
function defaultDrillTarget(nodes: readonly InfrastructureNode[], zone: string): InfrastructureNode | undefined {
  const gpz = nodes.filter((n) => n.type === 'SUBSTATION_GPZ')
  return gpz.find((n) => zone === 'ALL' || n.zone === zone) ?? gpz[0]
}

function NominalRail() {
  const { instance } = useBreakerSync()
  const selectedNodeId = useUiStore((s) => s.selectedNodeId)
  const selectedZone = useUiStore((s) => s.selectedZone)
  const drill = defaultDrillTarget(instance.nodes, selectedZone)

  return (
    <div className="flex min-h-0 flex-auto flex-col overflow-auto">
      <section data-component="ZoneStatus" data-state="nominal" className="flex flex-none flex-col gap-2 border-b border-line px-7 py-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className={HEADING}>Status strefy</h2>
          <span className={HEADING_META}>[ T0 {clockAt(0)} ]</span>
        </div>
        <span className={cx(UPPER, 'flex items-center gap-2.5 text-[12px] leading-4.5 text-text-2')}>
          <span aria-hidden="true" className="block size-1.5 flex-none bg-text-2" />
          Brak aktywnych kaskad // dyżur 24/7 (tryb symulacji)
        </span>
      </section>
      {selectedNodeId !== null ? (
        <NodeInspector nodeId={selectedNodeId} />
      ) : (
        drill && (
          <div className="mx-7 mt-5">
            <SimulateNodeFailureButton target={drill} showTargetMeta />
          </div>
        )
      )}
      {/* Keeps the inspector's corner brackets clear of the reserve hairline. */}
      <div aria-hidden="true" className="h-6 flex-none" />
      <ReserveReady />
    </div>
  )
}

/** Right rail outside the overlays: nominal status, the critical queue, or the selected node. */
export function TriageRail() {
  const { simulationResult } = useBreakerSync()
  const selectedNodeId = useUiStore((s) => s.selectedNodeId)

  if (simulationResult.urgencyQueue.length === 0) return <NominalRail />
  if (selectedNodeId !== null) {
    return (
      <div className="flex min-h-0 flex-auto flex-col overflow-auto pb-6">
        <NodeInspector nodeId={selectedNodeId} />
      </div>
    )
  }
  return <CriticalQueue />
}
