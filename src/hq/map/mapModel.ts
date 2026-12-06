/**
 * BREAKER — /hq map view model (T11). Pure: turns `useBreakerSync()` + `useUiStore()` values into
 * what the map draws. No engine calls; every number comes from the forecasts the hook already holds.
 *
 * Rules (design/README.md §5, §7; docs/TASKS.md T11 handoffs N2/N4):
 *  - shape state: conflict > down > rescued > buffer (threatened inside the horizon) > nominal;
 *  - `rescued` paints cyan even though the node runs on `BACKUP` (N2); the tag says `6h+` only when
 *    the node no longer fails (`failsAtMinute === null`); a merely delayed node keeps its new countdown (N4);
 *  - while the intervention plan is hovered the map shows `previewResult`, otherwise `simulationResult`.
 */

import type {
  AdministrativeInstance,
  CascadeSimulationResult,
  InfrastructureNode,
  InterventionPlacement,
  InterventionPlan,
  NodeCascadeForecast,
  ReconciledNodeState,
  ZoneId,
} from '../../../contracts/index.ts'
import { facilityDisplayName } from '../../ui/facilityName.ts'
import { formatCountdown } from '../../ui/time.ts'
import { shapeKindFor, type ShapeKind, type ShapeState } from '../../ui/shapes.ts'
import type { TextTone } from '../../ui/tones.ts'
import { MARKER_RADIUS, edgeKey, layoutFor, type MapLayout, type NodePlacement } from './layout.ts'
import { octilinearRoute, pathData, severedEdge, trimRoute, type Point, type RouteOrder } from './octilinear.ts'
import { PLATE_HEIGHT, PLATE_WIDTH } from './plate.ts'

export const MIN_MAP_ZOOM = 0.65
export const MAX_MAP_ZOOM = 2.6

export interface MapCamera {
  readonly x: number
  readonly y: number
  readonly scale: number
}

export interface MapModelInput {
  readonly instance: AdministrativeInstance
  readonly reconciledStates: Readonly<Record<string, ReconciledNodeState>>
  readonly simulationResult: CascadeSimulationResult
  readonly previewResult: CascadeSimulationResult
  readonly catalogBaselineResult: CascadeSimulationResult
  readonly optimalPlan: InterventionPlan
  readonly dispatchedPlacements: readonly InterventionPlacement[]
  readonly scrubberMinute: number
  readonly isHoveringIntervention: boolean
  /** True when the InterventionPlan rail panel is explicitly open. */
  readonly isPlanOpen?: boolean
  readonly selectedNodeId: string | null
  readonly selectedZone?: ZoneId | 'ALL'
  /** Precomputed layout (memoise it per topology); derived from the instance when omitted. */
  readonly layout?: MapLayout
}

export type MapState = 'nominal' | 'cascade' | 'conflict' | 'preview' | 'dispatched' | 'scrubbed'

export type EdgeState = 'dormant' | 'active' | 'downstream' | 'severed' | 'rescue'

export interface EdgeView {
  readonly key: string
  readonly from: string
  readonly to: string
  readonly state: EdgeState
  readonly d: string
  /** Cut bars of a severed edge. */
  readonly bars: string | null
}

export interface TagLine {
  readonly text: string
  /** Struck-through suffix, e.g. the static plan's `65m` (hq-2). */
  readonly struck?: string
}

export interface TagView {
  readonly countdown: { readonly text: string; readonly tone: TextTone; readonly faded: boolean } | null
  readonly name: string
  readonly line: TagLine | null
  /** `selected` draws the outlined NodeTag of hq-0. */
  readonly variant: 'default' | 'selected'
}

export interface RingView {
  readonly innerMinutes: number
  readonly outerMinutes: number
  readonly variant: 'alert' | 'rescue' | 'nominal'
}

export interface NodeView {
  readonly id: string
  readonly node: InfrastructureNode
  readonly placement: NodePlacement
  /** `null` for backup generators: they have no shape and render as the `gen` pixel icon. */
  readonly kind: ShapeKind | null
  readonly state: ShapeState
  readonly selected: boolean
  /** Target of the shown or dispatched plan: cyan brackets. */
  readonly target: boolean
  /** A failed source while a plan is shown (hq-3 draws it at 50 %). */
  readonly dimmed: boolean
  /** Outside the currently filtered zone (gently dimmed without hiding cross-zone arcs). */
  readonly outOfZone: boolean
  /** Concise status / countdown / buffer line for the hover tooltip. */
  readonly statusSummary: string
  readonly ring: RingView | null
  readonly tag: TagView | null
  readonly name: string
}

export interface MapModel {
  readonly state: MapState
  readonly layout: MapLayout
  readonly nodes: readonly NodeView[]
  readonly edges: readonly EdgeView[]
  readonly halos: readonly Point[]
  readonly haloOpacity: number
  /** hq-5: the Praga zone is hatched once the scrubber passes the GSM blackout. */
  readonly blackoutHatch: boolean
  /** hq-3 KPI while the plan is hovered, e.g. `58.7%`. */
  readonly reductionKpi: string | null
}

const HORIZON_FALLBACK = 240

const isGenerator = (node: InfrastructureNode) => node.type === 'BACKUP_SOURCE'

export function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`
}

/** `Agregat Mobilny #1 (250 kVA · PSP)` → `agregat #1` (hq-3). */
export function assetShortLabel(assetName: string): string {
  const word = assetName.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const number = /#(\d+)/.exec(assetName)?.[1]
  return number ? `${word} #${number}` : word
}

/** Polish plural for "report": 1 raport, 2–4 raporty, 5+ raportów. */
export function reportsLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  const word = count === 1 ? 'raport' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'raporty' : 'raportów'
  return `${count} ${word}`
}

function voltageSuffix(node: InfrastructureNode): string {
  const kv = /(\d+)(?:\/\d+)?\s*kV/.exec(node.name)?.[1]
  return kv ? ` · ${kv} kV` : ''
}

/** The node's own backup generator (an OR input of type BACKUP_SOURCE on a POWER rule). */
function backupGeneratorOf(node: InfrastructureNode, byId: ReadonlyMap<string, InfrastructureNode>): string | null {
  for (const rule of node.dependencies) {
    if (rule.resource !== 'POWER') continue
    for (const input of rule.inputNodeIds) if (byId.get(input)?.type === 'BACKUP_SOURCE') return input
  }
  return null
}

function nodeState(forecast: NodeCascadeForecast | undefined, reconciled: ReconciledNodeState | undefined): ShapeState {
  if (reconciled?.dispute) return 'conflict'
  if (!forecast) return 'nominal'
  if (forecast.statusAtScrubber === 'DOWN') return 'down'
  if (forecast.rescuedByIntervention) return 'rescued'
  if (forecast.failsAtMinute !== null || forecast.statusAtScrubber === 'BACKUP' || forecast.statusAtScrubber === 'CRITICAL') {
    return 'buffer'
  }
  return 'nominal'
}

const isRoot = (f: NodeCascadeForecast | undefined) =>
  !!f && f.statusAtZero === 'DOWN' && f.failsAtMinute === 0 && f.causalChain.length <= 1

function threatened(f: NodeCascadeForecast | undefined): boolean {
  return !!f && (f.failsAtMinute !== null || f.statusAtScrubber === 'DOWN')
}

/** Consecutive pairs of every causal chain that ends in a threatened or rescued node. */
function chainPairs(result: CascadeSimulationResult, into: Map<string, [string, string]>) {
  for (const f of Object.values(result.nodeForecasts)) {
    if (f.failsAtMinute === null && !f.rescuedByIntervention) continue
    for (let i = 1; i < f.causalChain.length; i++) {
      const from = f.causalChain[i - 1]!
      const to = f.causalChain[i]!
      into.set(edgeKey(from, to), [from, to])
    }
  }
}

/**
 * The nominal "dormant web": dependency edges without backup generators (drawn next to their
 * facility), reduced transitively — `u → v` is dropped when `v` already depends on `u` through
 * another input — so the map shows the supply tree, not every redundant feed.
 */
export function dormantPairs(nodes: readonly InfrastructureNode[]): Map<string, [string, string]> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const inputs = new Map<string, Set<string>>()
  for (const node of nodes) {
    if (isGenerator(node)) continue
    const set = new Set<string>()
    for (const rule of node.dependencies) {
      for (const input of rule.inputNodeIds) {
        const source = byId.get(input)
        if (source && !isGenerator(source) && input !== node.id) set.add(input)
      }
    }
    inputs.set(node.id, set)
  }
  /** Is `target` reachable upstream from `start` (following inputs), without using the edge `skip`? */
  const reaches = (start: string, target: string): boolean => {
    const seen = new Set<string>([start])
    const stack = [start]
    while (stack.length > 0) {
      const current = stack.pop()!
      for (const next of inputs.get(current) ?? []) {
        if (next === target) return true
        if (!seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
      }
    }
    return false
  }
  const pairs = new Map<string, [string, string]>()
  for (const [nodeId, set] of inputs) {
    for (const input of set) {
      // In a cycle (input and other reach each other) neither may hide the other.
      const redundant = [...set].some((other) => other !== input && reaches(other, input) && !reaches(input, other))
      if (!redundant) pairs.set(edgeKey(input, nodeId), [input, nodeId])
    }
  }
  return pairs
}

function radiusOf(view: { readonly placement: NodePlacement; readonly ring: RingView | null }): number {
  return view.ring ? MARKER_RADIUS.ring : MARKER_RADIUS[view.placement.size]
}

function statusSummaryFor(params: {
  readonly node: InfrastructureNode
  readonly f: NodeCascadeForecast | undefined
  readonly reconciled: ReconciledNodeState | undefined
  readonly target: InterventionPlacement | undefined
  readonly scrub: number
}): string {
  const { node, f, reconciled, target, scrub } = params
  if (reconciled?.dispute) {
    return `Konflikt · ${reconciled.dispute.pessimisticBufferMinutes} | ${reconciled.dispute.optimisticBufferMinutes}m`
  }
  if (target) {
    return target.etaMinutes <= scrub ? 'Cel interwencji · na miejscu' : `Cel interwencji · ETA ${target.etaMinutes - scrub}m`
  }
  if (f && isRoot(f)) {
    return `Awaria · ${formatCountdown(0)}`
  }
  if (f && f.failsAtMinute !== null && scrub > 0 && f.failsAtMinute <= scrub) {
    return `Padł · ${formatCountdown(f.failsAtMinute)}`
  }
  if (f?.statusAtScrubber === 'DOWN') {
    return 'Awaria · T+0'
  }
  if (f?.rescuedByIntervention && f.failsAtMinute === null) {
    return 'Uratowany · 6h+'
  }
  if (f && f.failsAtMinute !== null) {
    const remaining = scrub > 0 ? `za ${Math.max(0, f.failsAtMinute - scrub)}m` : formatCountdown(f.failsAtMinute)
    return `Zagrożony · ${remaining}`
  }
  if (reconciled && reconciled.effectiveStatus !== 'UP' && reconciled.overriddenBufferMinutes !== null) {
    return `Na zapasie · ${reconciled.overriddenBufferMinutes}m`
  }
  const buffers = node.dependencies.map((r) => r.localBufferMinutes).filter((m) => m > 0)
  if (buffers.length > 0) {
    return `W normie · bufor ${Math.min(...buffers)}m`
  }
  return node.type === 'SUBSTATION_GPZ' ? 'W normie · 110 kV' : 'W normie'
}

export function clampMapZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(MAX_MAP_ZOOM, Math.max(MIN_MAP_ZOOM, scale))
}

/** Computes a smooth framing camera for a zone (or full Warsaw plate when `ALL`). */
export function computeZoneCamera(
  zone: ZoneId | 'ALL',
  layout: MapLayout,
  nodes: readonly InfrastructureNode[],
  viewportWidth: number,
  viewportHeight: number,
): MapCamera {
  const vw = viewportWidth > 0 ? viewportWidth : PLATE_WIDTH
  const vh = viewportHeight > 0 ? viewportHeight : PLATE_HEIGHT

  if (zone === 'ALL') {
    const fit = Math.min(vw / PLATE_WIDTH, vh / PLATE_HEIGHT)
    const scale = clampMapZoom(fit < 1 ? Math.max(MIN_MAP_ZOOM, fit * 0.96) : 1)
    return { x: 0, y: 0, scale }
  }

  const zonePoints = nodes
    .filter((n) => n.zone === zone)
    .map((n) => layout.placements[n.id])
    .filter((p): p is NodePlacement => p !== undefined)

  if (zonePoints.length === 0) return { x: 0, y: 0, scale: 1 }

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const p of zonePoints) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }

  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const boxW = Math.max(240, maxX - minX + 200)
  const boxH = Math.max(200, maxY - minY + 180)
  const rawScale = Math.min(vw / boxW, vh / boxH)
  const scale = clampMapZoom(Math.min(1.85, Math.max(0.85, rawScale)))
  return {
    x: Math.round((PLATE_WIDTH / 2 - cx) * scale),
    y: Math.round((PLATE_HEIGHT / 2 - cy) * scale),
    scale,
  }
}

export interface HoverEdgeView {
  readonly key: string
  readonly from: string
  readonly to: string
  readonly d: string
}

/**
 * Immediate upstream/downstream dependency edges for a hovered node that are not already drawn in
 * `model.edges`, so hovering ANY of the 22 nodes illuminates all direct structural connections.
 */
export function extraConnectedHoverEdges(
  hoveredNodeId: string,
  model: MapModel,
  nodes: readonly InfrastructureNode[],
): readonly HoverEdgeView[] {
  const existing = new Set(model.edges.map((e) => e.key))
  const viewById = new Map(model.nodes.map((v) => [v.id, v]))
  const pairs = new Map<string, [string, string]>()

  for (const node of nodes) {
    for (const rule of node.dependencies) {
      for (const inputId of rule.inputNodeIds) {
        if (inputId === node.id) continue
        if (node.id === hoveredNodeId || inputId === hoveredNodeId) {
          const key = edgeKey(inputId, node.id)
          if (!existing.has(key)) pairs.set(key, [inputId, node.id])
        }
      }
    }
  }

  const out: HoverEdgeView[] = []
  for (const [key, [from, to]] of pairs) {
    const a = viewById.get(from)
    const b = viewById.get(to)
    if (!a || !b) continue
    const hint = model.layout.routes[key]
    const route = Array.isArray(hint)
      ? [a.placement, ...hint, b.placement]
      : octilinearRoute(a.placement, b.placement, hint as RouteOrder | undefined)
    const trimmed = trimRoute(route, radiusOf(a), radiusOf(b))
    if (trimmed.length > 0) out.push({ key, from, to, d: pathData(trimmed) })
  }
  return out
}

/**
 * A node an asset brings back for the rest of the horizon is drawn as rescued (hq-3, hq-5) even
 * while the asset is still on its way: the engine reports it DOWN until the ETA, the map shows the
 * rescue in progress, and its tag carries the ETA.
 */
function drawnAsRescueInProgress(result: CascadeSimulationResult): CascadeSimulationResult {
  let patched: Record<string, NodeCascadeForecast> | null = null
  for (const [id, f] of Object.entries(result.nodeForecasts)) {
    if (!f.rescuedByIntervention || f.failsAtMinute !== null || f.statusAtScrubber !== 'DOWN') continue
    patched ??= { ...result.nodeForecasts }
    patched[id] = { ...f, statusAtScrubber: 'BACKUP' }
  }
  return patched ? { ...result, nodeForecasts: patched } : result
}

export function buildMapModel(input: MapModelInput): MapModel {
  const { instance, reconciledStates, simulationResult, catalogBaselineResult, optimalPlan, dispatchedPlacements } = input
  const layout = input.layout ?? layoutFor(instance.nodes)
  const scrub = input.scrubberMinute
  const selectedZone = input.selectedZone ?? 'ALL'
  const previewActive = input.isHoveringIntervention || Boolean(input.isPlanOpen)
  const planShown = previewActive && optimalPlan.placements.length > 0
  const shown = drawnAsRescueInProgress(previewActive ? input.previewResult : simulationResult)
  const horizon = shown.horizonMinutes || HORIZON_FALLBACK
  const targetPlacements = new Map<string, InterventionPlacement>()
  for (const p of dispatchedPlacements) targetPlacements.set(p.targetNodeId, p)
  if (planShown) for (const p of optimalPlan.placements) targetPlacements.set(p.targetNodeId, p)
  const planMode = targetPlacements.size > 0
  const byId = new Map(instance.nodes.map((n) => [n.id, n]))

  const views: NodeView[] = []
  for (const node of instance.nodes) {
    const placement = layout.placements[node.id]
    if (!placement) continue
    const f = shown.nodeForecasts[node.id]
    const reconciled = reconciledStates[node.id]
    const state = nodeState(f, reconciled)
    const main = placement.size === 'main'
    const name = placement.label ?? facilityDisplayName(node)
    const selected = input.selectedNodeId === node.id
    const target = targetPlacements.get(node.id)
    const outOfZone = selectedZone !== 'ALL' && node.zone !== selectedZone

    let ring: RingView | null = null
    const generatorId = node.type === 'MEDICAL' && main ? backupGeneratorOf(node, byId) : null
    if (generatorId) {
      const gen = shown.nodeForecasts[generatorId]
      const genFails = gen?.failsAtMinute ?? null
      const fails = f?.failsAtMinute ?? null
      ring = {
        innerMinutes: genFails === null ? horizon : Math.max(0, genFails - scrub),
        outerMinutes: fails === null ? horizon : Math.max(0, fails - scrub),
        variant: f?.rescuedByIntervention ? 'rescue' : fails === null ? 'nominal' : 'alert',
      }
    }

    views.push({
      id: node.id,
      node,
      placement,
      kind: shapeKindFor(node.silhouette),
      state,
      selected,
      target: target !== undefined,
      dimmed: planMode && isRoot(f),
      outOfZone,
      statusSummary: statusSummaryFor({ node, f, reconciled, target, scrub }),
      ring,
      name,
      tag: tagFor({ node, f, reconciled, catalog: catalogBaselineResult.nodeForecasts[node.id], placement, name, main, state, selected, target, planMode, scrub }),
    })
  }

  const viewById = new Map(views.map((v) => [v.id, v]))
  const cascadeActive = views.some((v) => threatened(shown.nodeForecasts[v.id])) || dispatchedPlacements.length > 0

  let pairs: Map<string, [string, string]>
  if (cascadeActive) {
    pairs = new Map()
    chainPairs(shown, pairs)
    chainPairs(simulationResult, pairs)
    chainPairs(catalogBaselineResult, pairs)
  } else {
    pairs = dormantPairs(instance.nodes)
  }

  const edges: EdgeView[] = []
  for (const [key, [from, to]] of pairs) {
    const a = viewById.get(from)
    const b = viewById.get(to)
    if (!a || !b || a.kind === null || b.kind === null) continue
    const toForecast = shown.nodeForecasts[to]
    const fromForecast = shown.nodeForecasts[from]
    // A dashed rescue path starts at a plan target or at a node the plan already saved.
    const fromRescued = targetPlacements.has(from) || fromForecast?.rescuedByIntervention === true
    let state: EdgeState
    if (!cascadeActive) state = 'dormant'
    else if (targetPlacements.has(to)) state = 'severed'
    else if (toForecast?.rescuedByIntervention && toForecast.statusAtScrubber !== 'DOWN') {
      // Into a node the plan saves or delays: only the rescue path is drawn (hq-3); its tag keeps the new time.
      if (!fromRescued) continue
      state = 'rescue'
    } else if (threatened(toForecast)) {
      // A delayed node that has fallen by the scrubbed minute: its own chain is the threat, not the plan's path.
      if (toForecast?.rescuedByIntervention && fromRescued) continue
      // Full strength only out of the failed source with the halo (hq-1, hq-2); the rest is downstream.
      state = a.state === 'down' && isRoot(fromForecast) ? 'active' : 'downstream'
    } else continue
    const hint = layout.routes[key]
    const route = Array.isArray(hint)
      ? [a.placement, ...hint, b.placement]
      : octilinearRoute(a.placement, b.placement, hint as RouteOrder | undefined)
    if (state === 'severed') {
      const cut = severedEdge(route, radiusOf(a), radiusOf(b))
      if (cut) edges.push({ key, from, to, state, d: cut.d, bars: cut.bars })
      continue
    }
    const trimmed = trimRoute(route, radiusOf(a), radiusOf(b))
    if (trimmed.length > 0) edges.push({ key, from, to, state, d: pathData(trimmed), bars: null })
  }

  const halos = views.filter((v) => v.state === 'down' && isRoot(shown.nodeForecasts[v.id])).map((v) => v.placement)

  const blackout = shown.commsBlackoutHorizonMinute
  const blackoutHatch =
    layout.kind === 'schematic' && blackout !== null && scrub > 0 && scrub >= blackout && shown.commsBlackoutZone === 'PRAGA_POLNOC'

  const state: MapState =
    scrub > 0
      ? 'scrubbed'
      : planShown
        ? 'preview'
        : dispatchedPlacements.length > 0
          ? 'dispatched'
          : views.some((v) => v.state === 'conflict')
            ? 'conflict'
            : cascadeActive
              ? 'cascade'
              : 'nominal'

  return {
    state,
    layout,
    nodes: views,
    edges,
    halos,
    haloOpacity: planMode ? 0.4 : 0.65,
    blackoutHatch,
    reductionKpi: planShown ? formatPercent(optimalPlan.cascadeReductionPercent) : null,
  }
}

interface TagInput {
  readonly node: InfrastructureNode
  readonly f: NodeCascadeForecast | undefined
  readonly reconciled: ReconciledNodeState | undefined
  readonly catalog: NodeCascadeForecast | undefined
  readonly placement: NodePlacement
  readonly name: string
  readonly main: boolean
  readonly state: ShapeState
  readonly selected: boolean
  readonly target: InterventionPlacement | undefined
  readonly planMode: boolean
  readonly scrub: number
}

/** Scenario T0 baseline (`18:00`, matching `FutureScrubber`). */
const T0_MINUTES_OF_DAY = 18 * 60

/** Wall-clock time at a scenario offset (`18:00` + `minute`), e.g. `19:05`. */
export function formatClockAt(minute: number): string {
  const total = (T0_MINUTES_OF_DAY + Math.max(0, Math.round(minute))) % (24 * 60)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** What the node's resource loss means, as on the hq-1 / hq-5 tags. */
function lossWord(node: InfrastructureNode, f: NodeCascadeForecast): string | null {
  if (node.type === 'TELECOM_LTE') return 'zanik GSM'
  if (node.type === 'MEDICAL' && f.bottleneckResource === 'WATER') return 'brak wody'
  return null
}

function tagFor(t: TagInput): TagView | null {
  const { node, f, main, name, scrub } = t
  const variant = t.selected ? 'selected' : 'default'
  // Generators are read off the hospital's inner ring; their own tag appears only when selected.
  if (isGenerator(node) && !t.selected) return null
  const countdown = (text: string, tone: TextTone, faded = false) => ({ text, tone, faded })
  const make = (c: TagView['countdown'], line: TagLine | null): TagView => ({ countdown: c, name, line, variant })
  const nameOnly = (line: TagLine | null = null): TagView => make(null, line)

  const dispute = t.reconciled?.dispute
  if (dispute) {
    return make(
      countdown(`${dispute.pessimisticBufferMinutes} | ${dispute.optimisticBufferMinutes}m`, 'text'),
      main ? { text: reportsLabel(dispute.competingEvents.length) } : null,
    )
  }
  if (t.target) {
    // The ETA counts down with the timeline playhead; from the ETA on, the asset is on site.
    const etaText = t.target.etaMinutes <= scrub ? 'NA MIEJSCU' : `ETA ${t.target.etaMinutes - scrub}m`
    return make(countdown(etaText, 'rescue'), main ? { text: assetShortLabel(t.target.assetName) } : null)
  }
  if (f && isRoot(f)) {
    const countText = scrub > 0 ? 'AWARIA' : formatCountdown(0)
    const line =
      t.planMode && !node.canReceiveMobileGenerator
        ? 'blokada agregatu'
        : scrub > 0
          ? `od ${formatClockAt(0)}`
          : `awaria${voltageSuffix(node)}`
    return make(countdown(countText, 'alert', t.planMode), main ? { text: line } : null)
  }
  if (f && f.rescuedByIntervention && f.failsAtMinute === null) {
    if (!main) return nameOnly()
    const hospital = node.type === 'MEDICAL' ? { text: 'prąd ok · woda ok' } : null
    return make(countdown(formatCountdown(null), 'rescue'), hospital)
  }
  if (f && f.failsAtMinute !== null) {
    const fails = f.failsAtMinute
    const loss = lossWord(node, f)
    if (scrub > 0 && fails <= scrub) {
      const since = `od ${formatClockAt(fails)}`
      const fell = { text: loss ? `${since} · ${loss}` : since }
      return make(countdown('AWARIA', 'alert'), fell)
    }
    const text = scrub > 0 ? `za ${fails - scrub}m` : formatCountdown(fails)
    if (!main) return make(countdown(text, 'alert'), null)
    let line: TagLine | null = null
    if (t.planMode && !f.rescuedByIntervention) line = { text: 'brak rezerwy' }
    else if (scrub === 0 && t.catalog && t.catalog.failsAtMinute !== null && t.catalog.failsAtMinute !== fails) {
      line = { text: 'plan stat. ', struck: `${t.catalog.failsAtMinute}m` }
    } else if (scrub === 0 && loss) line = { text: node.type === 'MEDICAL' ? `prąd ok · ${loss}` : loss }
    return make(countdown(text, 'alert'), line)
  }
  if (t.selected) {
    return { countdown: null, name, line: { text: `#${String(node.numericId).padStart(3, '0')} · w normie` }, variant }
  }
  if (t.placement.pinned) return nameOnly()
  return null
}
