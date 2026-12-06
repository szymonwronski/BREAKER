import type { ReactNode } from 'react'
import type {
  DependencyRule,
  EdgeProvenance,
  InfrastructureNode,
  NodeCascadeForecast,
  ReconciledNodeState,
  ResourceKind,
} from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { REQUEST_LABEL } from './overlayCopy.ts'
import {
  Card,
  cx,
  facilityDisplayName,
  HospitalDualRing,
  litCells,
  PixelIcon,
  RUNWAY_CELLS,
  Shape,
  shapeKindFor,
  Switch,
  type PixelIconName,
  type ShapeState,
} from '../ui/index.ts'

const UPPER = 'font-mono uppercase tracking-[0.04em]'
const META = cx(UPPER, 'text-[11px] leading-4 text-text-3')

const GATE_TITLE: Record<ResourceKind, string> = {
  POWER: 'Bramka prądu',
  WATER: 'Bramka wody',
  COMMS: 'Bramka łączności',
  HEAT: 'Bramka ciepła',
}

/** The node's own reserve behind each gate, drawn as the last input (hq-0: `Zbiornik wewn.`). */
const LOCAL_BUFFER: Record<ResourceKind, { label: string; icon: PixelIconName }> = {
  POWER: { label: 'UPS', icon: 'bolt' },
  WATER: { label: 'Zbiornik wewn.', icon: 'drop' },
  COMMS: { label: 'Baterie', icon: 'tower' },
  HEAT: { label: 'Bufor ciepła', icon: 'clock' },
}

const INPUT_META: Partial<Record<InfrastructureNode['type'], string>> = {
  SUBSTATION_GPZ: '15 kV',
  WATER_PUMP: 'ciśnienie',
  TELECOM_LTE: 'łączność',
  DISTRICT_HEATING: 'ciepło',
}

const PROVENANCE: Record<EdgeProvenance, string> = {
  OSM_ZONAL_MODEL: 'MODEL STREFOWY OSM / GIS',
  OPERATOR_GIS_CIM: 'GIS / CIM OPERATORA',
  FIELD_VERIFIED: 'WERYFIKACJA TERENOWA',
}

/** `1 450 pacj.` for medical facilities, `38 400 os.` elsewhere (digits grouped as the screens draw them). */
// eslint-disable-next-line react-refresh/only-export-components
export function peopleLabel(node: InfrastructureNode): string {
  const grouped = String(Math.round(node.peopleAffected)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${grouped} ${node.type === 'MEDICAL' ? 'pacj.' : 'os.'}`
}

/** Fill for a node's shape; one ordering for the rail, the timeline and the inspector. */
// eslint-disable-next-line react-refresh/only-export-components
export function shapeStateOf(forecast: NodeCascadeForecast | undefined): ShapeState {
  if (!forecast) return 'nominal'
  if (forecast.hasUnresolvedConflict) return 'conflict'
  if (forecast.rescuedByIntervention) return 'rescued'
  if (forecast.statusAtScrubber === 'DOWN') return 'down'
  if (forecast.statusAtScrubber === 'UP') return 'nominal'
  return 'buffer'
}

/** In the queue and on the timeline every node is under threat: alert dither until down, conflicted or rescued. */
// eslint-disable-next-line react-refresh/only-export-components
export function threatShapeState(forecast: NodeCascadeForecast): ShapeState {
  const state = shapeStateOf(forecast)
  return state === 'nominal' ? 'buffer' : state
}

/** `Szpital Praski (SOR i Stacja Dializ)` -> `Szpital Praski`. */
const plainName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '')

const nodeNumber = (node: InfrastructureNode) => `#${String(node.numericId).padStart(3, '0')}`

function gateState(forecast: NodeCascadeForecast | undefined): 'ok' | 'buffer' | 'down' {
  if (!forecast || forecast.statusAtScrubber === 'UP') return 'ok'
  return forecast.statusAtScrubber === 'DOWN' ? 'down' : 'buffer'
}

const STATE_SHAPE: Record<ReturnType<typeof gateState>, ShapeState> = { ok: 'nominal', buffer: 'buffer', down: 'down' }

/** 24 × 10 min, 4 px: the quiet buffer bar inside a gate input. */
function BufferBar({ minutes, label }: { minutes: number; label: string }) {
  const lit = litCells(minutes)
  return (
    <div className="mt-2">
      <div role="img" aria-label={label} className="grid h-1 grid-cols-24 gap-0.5">
        {Array.from({ length: RUNWAY_CELLS }, (_, i) => (
          <span key={i} data-on={i < lit ? '' : undefined} className={i < lit ? 'bg-text-2' : 'bg-cell-off'} />
        ))}
      </div>
    </div>
  )
}

interface GateInputProps {
  readonly icon: ReactNode
  readonly name: string
  readonly meta: string
  readonly state: 'ok' | 'buffer' | 'down'
  readonly bufferMinutes?: number
}

function GateInput({ icon, name, meta, state, bufferMinutes }: GateInputProps) {
  return (
    <div data-component="GateInput" data-state={state} className="border border-line bg-canvas px-3 py-2.5">
      <div className="flex items-center justify-between gap-2.5">
        <span className="flex items-center gap-2.5 text-[14px] leading-4.5">
          {icon}
          {name}
        </span>
        <span className={cx(META, state === 'down' && 'text-alert')}>{meta}</span>
      </div>
      {bufferMinutes !== undefined && <BufferBar minutes={bufferMinutes} label={`${name}: bufor ${bufferMinutes} min`} />}
    </div>
  )
}

function DependencyGate({ node, rule }: { node: InfrastructureNode; rule: DependencyRule }) {
  const { instance, simulationResult, reconciledStates } = useBreakerSync()
  const connector = rule.gate === 'OR' ? 'LUB' : 'ORAZ'
  const inputs = rule.inputNodeIds.flatMap((id) => instance.nodes.find((n) => n.id === id) ?? [])
  const forecast = simulationResult.nodeForecasts[node.id]
  // A field-reported buffer replaces the catalog one on the gate that is running out.
  const override = reconciledStates[node.id]?.overriddenBufferMinutes ?? null
  const localBuffer = override !== null && forecast?.bottleneckResource === rule.resource ? override : rule.localBufferMinutes

  const rows: GateInputProps[] = inputs.map((input) => {
    const inputForecast = simulationResult.nodeForecasts[input.id]
    const state = gateState(inputForecast)
    const kind = shapeKindFor(input.silhouette)
    if (!kind) {
      const minutes = inputForecast?.failsAtMinute ?? input.dependencies[0]?.localBufferMinutes ?? 0
      return {
        icon: <PixelIcon name="gen" size={16} className="text-text-2" />,
        name: 'Agregat własny',
        // The engine keeps 240 (the whole 4 h window) so cut-set weights stay put; the real diesel
        // reserve is ~24 h (§ 30 MZ), so a buffer that outlasts the window reads as 24 h.
        meta: minutes >= 240 ? 'bufor: 24h (okno >4h)' : `bufor: ${minutes}m`,
        state,
        bufferMinutes: minutes,
      }
    }
    return {
      icon: <Shape kind={kind} state={STATE_SHAPE[state]} size={22} tone={state === 'ok' ? 'text-2' : undefined} className="size-4.5" />,
      name: plainName(input.name),
      meta: state === 'down' ? 'awaria' : (INPUT_META[input.type] ?? ''),
      state,
    }
  })
  if (localBuffer > 0) {
    const { label, icon } = LOCAL_BUFFER[rule.resource]
    rows.push({
      icon: <PixelIcon name={icon} size={16} className="text-text-2" />,
      name: label,
      meta: `bufor: ${localBuffer}m`,
      state: 'ok',
      bufferMinutes: localBuffer,
    })
  }

  return (
    <div data-component="DependencyGate" data-state={rule.gate.toLowerCase()} data-resource={rule.resource} className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className={cx(UPPER, 'text-[12px] leading-[17px] text-text')}>{GATE_TITLE[rule.resource]}</span>
        <span className="border border-text px-2 py-0.5 font-mono text-[12px] leading-4">[ {rule.gate} ]</span>
      </div>
      {rows.map((row, i) => (
        <div key={`${row.name}-${i}`} className="contents">
          {i > 0 && (
            <div aria-hidden="true" className="flex items-center gap-2.5 py-0.5 pl-1">
              <span className="h-3.5 w-px bg-line-2" />
              <span className={META}>{connector}</span>
            </div>
          )}
          <GateInput {...row} />
        </div>
      ))}
    </div>
  )
}

/** The first substation upstream of a node (power first), or the node itself. */
function drillTargetFor(node: InfrastructureNode, nodes: readonly InfrastructureNode[]): InfrastructureNode {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const seen = new Set<string>()
  const queue = [node]
  while (queue.length > 0) {
    const current = queue.shift()!
    if (current.type === 'SUBSTATION_GPZ') return current
    const rules = [...current.dependencies].sort((a, b) => Number(b.resource === 'POWER') - Number(a.resource === 'POWER'))
    for (const id of rules.flatMap((r) => r.inputNodeIds)) {
      const next = byId.get(id)
      if (next && !seen.has(id)) {
        seen.add(id)
        queue.push(next)
      }
    }
  }
  return node
}

/** Drill: reports the target down from HQ, as a field crew would. */
export function SimulateNodeFailureButton({
  target,
  showTargetMeta = false,
}: {
  target: InfrastructureNode
  showTargetMeta?: boolean
}) {
  const { actions, reconciledStates } = useBreakerSync()
  const alreadyDown = reconciledStates[target.id]?.effectiveStatus === 'DOWN'
  const label = facilityDisplayName(target)
  return (
    <Switch
      variant="alert"
      icon="bolt"
      component="SimulateNodeFailureButton"
      data-target={target.id}
      disabled={alreadyDown}
      meta={showTargetMeta ? `[ ${label.toUpperCase()} ]` : undefined}
      onClick={() => void actions.reportNodeStatus({ nodeId: target.id, status: 'DOWN', bufferMinutes: 0 })}
    >
      Symuluj awarię · 0m
    </Switch>
  )
}

function RestoreNodeButton({ target, subtle = false }: { target: InfrastructureNode; subtle?: boolean }) {
  const { actions } = useBreakerSync()
  const restore = () =>
    void actions.reportNodeStatus({
      nodeId: target.id,
      status: 'UP',
      bufferMinutes: 0,
      requestedResource: 'NONE',
    })

  if (subtle) {
    return (
      <button
        type="button"
        data-component="RestoreNodeButton"
        data-target={target.id}
        data-state="subtle"
        onClick={restore}
        className="brk-mono inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 border border-line-2 bg-transparent px-3 text-[11px] text-text-2 hover:border-text hover:text-text"
      >
        <PixelIcon name="check" size={11} />[ PRZYWRÓĆ SPRAWNOŚĆ WĘZŁA ]
      </button>
    )
  }

  return (
    <Switch
      variant="neutral"
      icon="check"
      component="RestoreNodeButton"
      data-target={target.id}
      meta="[ 28 B ]"
      onClick={restore}
    >
      Przywróć sprawność węzła
    </Switch>
  )
}

function InspectorGlyph({ node, forecast }: { node: InfrastructureNode; forecast: NodeCascadeForecast | undefined }) {
  const { simulationResult } = useBreakerSync()
  const kind = shapeKindFor(node.silhouette)
  if (!kind) return <PixelIcon name="gen" size={22} className="text-text-2" />

  const failing = forecast?.failsAtMinute !== null && forecast?.failsAtMinute !== undefined
  const hospital = node.type === 'MEDICAL' && node.dependencies.some((r) => r.resource === 'WATER')
  if (hospital && failing) {
    // Inner ring: own generator (power); outer ring: municipal water (design/README.md §5).
    const power = node.dependencies.find((r) => r.resource === 'POWER')
    const backups = (power?.inputNodeIds ?? []).map((id) => simulationResult.nodeForecasts[id]?.failsAtMinute ?? null)
    const inner = backups.reduce<number | null>((best, m) => (m === null ? best : Math.max(best ?? 0, m)), null) ?? power?.localBufferMinutes ?? null
    const rescued = forecast.rescuedByIntervention
    return (
      <HospitalDualRing
        innerMinutes={inner}
        outerMinutes={forecast.failsAtMinute}
        variant={rescued ? 'rescue' : 'alert'}
        size={66}
        label={`${node.shortLabel}: prąd ${inner ?? 0} min, woda ${forecast.failsAtMinute} min`}
      >
        <Shape kind="square" state={rescued ? 'rescued' : 'buffer'} size={22} />
      </HospitalDualRing>
    )
  }
  if (!failing) return <Shape kind={kind} state={kind === 'square' ? 'rescued' : 'nominal'} size={22} tone="text-2" />
  return <Shape kind={kind} state={threatShapeState(forecast)} size={22} />
}

/** Everything field crews asked for at this facility, one tag per resource with the crews that asked. */
function ActiveRequests({ requests }: { requests: ReconciledNodeState['activeRequests'] }) {
  const crewsByLabel = new Map<string, number[]>()
  for (const request of requests) {
    const label = REQUEST_LABEL[request.resource]
    if (label === null) continue
    const crews = crewsByLabel.get(label) ?? []
    if (!crews.includes(request.requestedByActorId)) crews.push(request.requestedByActorId)
    crewsByLabel.set(label, crews)
  }
  if (crewsByLabel.size === 0) return null
  return (
    <div data-component="ActiveRequests" data-state={`${crewsByLabel.size}`} className="flex flex-col gap-2">
      <span className={cx(UPPER, 'text-[12px] leading-[17px] text-text')}>Zapotrzebowanie</span>
      <span className="flex flex-wrap gap-2">
        {[...crewsByLabel].map(([label, crews]) => (
          <span key={label} className="border border-text px-2 py-0.5 font-mono text-[12px] leading-4">
            [ REQ: {label} · {crews.map((id) => `#${id}`).join(' + ')} ]
          </span>
        ))}
      </span>
    </div>
  )
}

/** Selected node: its dependency gates, inputs and local buffers. */
export function NodeInspector({ nodeId }: { nodeId: string }) {
  const { instance, simulationResult, reconciledStates, actions } = useBreakerSync()
  const setSelectedNodeId = useUiStore((s) => s.setSelectedNodeId)
  const node = instance.nodes.find((n) => n.id === nodeId)
  if (!node) return null

  const forecast = simulationResult.nodeForecasts[node.id]
  const reconciled = reconciledStates[node.id]
  const displayName = facilityDisplayName(node)
  const detail = /\(([^)]+)\)\s*$/.exec(node.name)?.[1]
  const metaLine = [
    detail ? detail.replace(/ i /g, ' · ') : null,
    node.peopleAffected > 0 ? peopleLabel(node) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const provenance = [...new Set(node.dependencies.map((r) => PROVENANCE[r.provenance]))]

  const isDown = reconciled?.effectiveStatus === 'DOWN' || forecast?.statusAtZero === 'DOWN'
  const isDegraded =
    !isDown && (reconciled?.effectiveStatus === 'CRITICAL' || reconciled?.effectiveStatus === 'BACKUP')
  const upstreamCandidate = drillTargetFor(node, instance.nodes)
  const upstreamGpz =
    !isDown &&
    !isDegraded &&
    upstreamCandidate.id !== node.id &&
    upstreamCandidate.type === 'SUBSTATION_GPZ' &&
    reconciledStates[upstreamCandidate.id]?.effectiveStatus !== 'DOWN'
      ? upstreamCandidate
      : null

  return (
    <Card as="section" component="NodeInspector" state="selected" brackets="text" data-node-id={node.id} className="mx-7 mt-5 flex flex-none flex-col gap-4 px-4.5 pt-4.5 pb-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <InspectorGlyph node={node} forecast={forecast} />
          <div className="flex flex-col gap-0.5">
            <h2 className={cx(UPPER, 'm-0 text-[13px] font-medium leading-4.5')}>
              {displayName} · węzeł {nodeNumber(node)}
            </h2>
            {metaLine && <span className={META}>{metaLine}</span>}
          </div>
        </div>
        <button
          type="button"
          aria-label="Zamknij inspektor"
          data-component="InspectorClose"
          data-state="default"
          onClick={() => setSelectedNodeId(null)}
          className="flex size-8 flex-none cursor-pointer items-center justify-center border border-line bg-transparent text-text-2 hover:border-text hover:text-text"
        >
          <PixelIcon name="close" size={10} />
        </button>
      </div>
      {reconciled && <ActiveRequests requests={reconciled.activeRequests} />}
      {node.dependencies.map((rule) => <DependencyGate key={rule.ruleId} node={node} rule={rule} />)}
      {provenance.length > 0 && (
        <span className="font-mono text-[11px] leading-3.5 text-text-3">[ ŹRÓDŁO: {provenance.join(' · ')} ]</span>
      )}
      <div className="flex flex-col gap-2">
        {isDown ? (
          <RestoreNodeButton target={node} />
        ) : (
          <>
            <SimulateNodeFailureButton target={node} />
            {isDegraded && <RestoreNodeButton target={node} subtle />}
            {upstreamGpz && (
              <button
                type="button"
                data-component="SimulateUpstreamSourceButton"
                data-target={upstreamGpz.id}
                onClick={() =>
                  void actions.reportNodeStatus({ nodeId: upstreamGpz.id, status: 'DOWN', bufferMinutes: 0 })
                }
                className="brk-mono inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 border border-line bg-transparent px-2.5 text-[11px] text-text-3 hover:border-alert/60 hover:text-alert"
              >
                [ Symuluj awarię źródła: {facilityDisplayName(upstreamGpz)} ]
              </button>
            )}
          </>
        )}
      </div>
    </Card>
  )
}
