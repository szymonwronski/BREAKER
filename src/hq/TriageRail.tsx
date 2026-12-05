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
import { Countdown, cx, formatCountdown, PixelIcon, Runway, Shape, shapeKindFor, Switch, type ShapeState } from '../ui/index.ts'
import { clockAt, formatPlayhead } from './FutureScrubber.tsx'
import { NodeInspector, SimulateNodeFailureButton } from './NodeInspector.tsx'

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

/** `38400` -> `38 400`, as the screens group digits. */
function groupDigits(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** `1 450 pacj.` for medical facilities, `38 400 os.` elsewhere. */
function peopleLabel(node: InfrastructureNode): string {
  return `${groupDigits(node.peopleAffected)} ${node.type === 'MEDICAL' ? 'pacj.' : 'os.'}`
}

/** Polish count agreement: 1 ZAGROŻONY, 2–4 ZAGROŻONE, 5+ ZAGROŻONYCH. */
function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one
  const tens = count % 100
  return count % 10 >= 2 && count % 10 <= 4 && (tens < 12 || tens > 14) ? few : many
}

function shapeStateOf(forecast: NodeCascadeForecast | undefined): ShapeState {
  if (!forecast) return 'nominal'
  if (forecast.hasUnresolvedConflict) return 'conflict'
  if (forecast.rescuedByIntervention) return 'rescued'
  if (forecast.statusAtScrubber === 'DOWN') return 'down'
  if (forecast.statusAtScrubber === 'UP') return 'nominal'
  return 'buffer'
}

/** In the queue every node is under threat: alert dither until it is down, conflicted or rescued. */
function queueShapeState(forecast: NodeCascadeForecast): ShapeState {
  const state = shapeStateOf(forecast)
  return state === 'nominal' ? 'buffer' : state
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
  const reason = forecast.bottleneckResource ? BOTTLENECK_LABEL[forecast.bottleneckResource] : 'Awaria'
  const label = `${node.shortLabel}: ${formatCountdown(failsAt)}`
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
          <NodeGlyph node={node} state={queueShapeState(forecast)} />
          <span className="truncate text-[15px] font-medium leading-5">{node.shortLabel}</span>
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
      <Countdown minutes={failsAt} className="self-center text-right" />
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
        {entry.node.shortLabel}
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

function DispatchedBadge({ placement }: { placement: InterventionPlacement }) {
  return (
    <span
      data-component="DispatchedBadge"
      data-state="en-route"
      className="inline-flex items-center gap-2 self-start border border-rescue px-2 py-[3px] font-mono text-[12px] leading-4 text-rescue"
    >
      <PixelIcon name="gen" size={12} />[ {assetShortName(placement)} W DRODZE · ETA {placement.etaMinutes}m ]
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
              <span className="text-[14px] font-medium leading-4.5">{node?.shortLabel ?? placement.targetNodeName}</span>
              <DispatchedBadge placement={placement} />
            </div>
          </div>
        )
      })}
    </section>
  )
}

/** `[ 2 AGREGATY · 1 CYSTERNA ]` from the plan's placements. */
function planMeta(placements: readonly InterventionPlacement[]): string {
  const counts = new Map<AssetKind, number>()
  for (const p of placements) {
    const kind = DEFAULT_EMERGENCY_ASSETS.find((a) => a.id === p.assetId)?.kind
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const parts = [...counts].map(([kind, n]) => `${n} ${n === 1 ? ASSET_LABEL[kind].one : ASSET_LABEL[kind].few}`)
  return `[ ${parts.join(' · ')} ]`
}

function InterventionFooter() {
  const { optimalPlan } = useBreakerSync()
  const setIsHoveringIntervention = useUiStore((s) => s.setIsHoveringIntervention)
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
          onClick={() => setIsHoveringIntervention(true)}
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
            <SimulateNodeFailureButton target={drill} />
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
