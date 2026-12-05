/**
 * BREAKER — /hq map layout (T11).
 *
 * The seeded Warsaw topology sits on the design plate (plate.ts) at schematic positions: the eight
 * demo nodes at the reference positions of design/README.md §7, the other fourteen hand-placed in
 * their district. Any other topology (an imported JSON) falls back to its real coordinates via
 * `createWarsawProjection`.
 */

import type { InfrastructureNode } from '../../../contracts/index.ts'
import { createWarsawProjection } from '../geoProjection.ts'
import type { Point, RouteOrder } from './octilinear.ts'
import { PLATE_HEIGHT, PLATE_WIDTH } from './plate.ts'

/** Main nodes render at 33 px with 22 px tags, secondary at 22 px with 14 px tags; generators as a 16 px icon. */
export type MarkerSize = 'main' | 'secondary' | 'generator'

export interface TagAnchor {
  /** `right`: the tag starts right of the node; `left`: it ends left of it, right-aligned. */
  readonly side: 'left' | 'right'
  /** Horizontal offset from the node centre to the tag's near edge. */
  readonly dx: number
  /** Vertical offset from the node centre to the tag's top, for a tag with a countdown. */
  readonly dy: number
  /** Same for a name-only tag. */
  readonly dyName: number
}

export interface NodePlacement extends Point {
  readonly size: MarkerSize
  readonly tag: TagAnchor
  /** Map name as drawn in the design; defaults to `node.shortLabel`. */
  readonly label?: string
  /** Name tag shown even when the node is nominal (the demo nodes in hq-0). */
  readonly pinned?: boolean
}

/** A leg order, or explicit octilinear waypoints between the two centres. */
export type RouteHint = RouteOrder | readonly Point[]

export interface MapLayout {
  readonly kind: 'schematic' | 'geographic'
  readonly placements: Readonly<Record<string, NodePlacement>>
  /** Per-edge route overrides, keyed `from>to`. */
  readonly routes: Readonly<Record<string, RouteHint>>
}

const right = (dx: number, dy: number, dyName = -12): TagAnchor => ({ side: 'right', dx, dy, dyName })
const left = (dx: number, dy: number, dyName = -12): TagAnchor => ({ side: 'left', dx, dy, dyName })

/** Box-space positions on the design plate (980×796). */
export const SCHEMATIC_PLACEMENTS: Readonly<Record<string, NodePlacement>> = {
  // Praga-Północ: reference positions from design/README.md §7 and the hq-1 tags.
  'gpz-praga-polnoc': { x: 560, y: 300, size: 'main', tag: left(-20, -70, -40), label: 'GPZ Praga-Północ', pinned: true },
  'pompownia-praga': { x: 480, y: 400, size: 'main', tag: right(16, -16), label: 'Pompownia Praga', pinned: true },
  'szpital-praski-dializy': { x: 548, y: 520, size: 'main', tag: right(36, -24), label: 'Szpital Praski', pinned: true },
  'lte-praga-centralna': { x: 760, y: 470, size: 'main', tag: right(16, -22), label: 'Węzeł LTE Praga', pinned: true },
  'przychodnia-jagiellonska': { x: 640, y: 630, size: 'secondary', tag: right(8, -12), label: 'POZ Jagiellońska', pinned: true },
  'schron-sp50-praga': { x: 700, y: 730, size: 'secondary', tag: right(8, -14), label: 'Schron SP 50', pinned: true },
  'agregat-szpital-praski': { x: 598, y: 576, size: 'generator', tag: left(-12, -8, -8) },
  'wezel-cieplny-praga': { x: 860, y: 360, size: 'secondary', tag: left(-14, -44, -36) },
  // Targówek.
  'schron-osir-targowek': { x: 740, y: 160, size: 'main', tag: right(16, -22), label: 'Hala OSiR Targówek', pinned: true },
  'gpz-zeran': { x: 900, y: 100, size: 'secondary', tag: left(-14, -14) },
  'lte-targowek': { x: 660, y: 84, size: 'secondary', tag: right(14, -14) },
  'szpital-brodnowski': { x: 892, y: 210, size: 'secondary', tag: left(-14, -14) },
  'agregat-brodnowski': { x: 922, y: 240, size: 'generator', tag: left(-12, -8, -8) },
  'pompownia-targowek': { x: 880, y: 280, size: 'secondary', tag: left(-14, -14) },
  // Śródmieście and its west-bank neighbours.
  'szpital-kopernika': { x: 380, y: 640, size: 'secondary', tag: right(8, -14), label: 'Szpital Kopernika', pinned: true },
  'gpz-towarowa': { x: 250, y: 520, size: 'secondary', tag: right(14, -14) },
  'lte-pkin-centrum': { x: 190, y: 610, size: 'secondary', tag: right(14, -14) },
  'stacja-filtrow-mpwik': { x: 300, y: 720, size: 'secondary', tag: right(14, -14) },
  'agregat-filtry': { x: 326, y: 748, size: 'generator', tag: right(12, -8, -8) },
  'szpital-banacha': { x: 130, y: 700, size: 'secondary', tag: right(14, -14) },
  'agregat-wum-banacha': { x: 104, y: 728, size: 'generator', tag: left(-12, -8, -8) },
  'schron-osir-polna': { x: 460, y: 740, size: 'secondary', tag: right(14, -14) },
}

/**
 * Edges drawn differently from the default octilinear rule. The river runs along the hospital ring's
 * west side, so the pump's feeds to POZ and SP 50 pass east of the ring and SP 50's continues past
 * POZ, which is how hq-1 draws that corridor.
 */
export const SCHEMATIC_ROUTES: Readonly<Record<string, RouteHint>> = {
  'pompownia-praga>szpital-kopernika': 'diagonal-first',
  'pompownia-praga>przychodnia-jagiellonska': 'diagonal-first',
  // Clears the GPZ marker on its way north-east to OSiR.
  'pompownia-praga>schron-osir-targowek': 'straight-first',
  'pompownia-praga>schron-sp50-praga': [
    { x: 640, y: 560 },
    { x: 640, y: 670 },
  ],
  // Step 9: once the delayed POZ and SP 50 fall, GPZ's own feeds take the same corridor east of the ring.
  'gpz-praga-polnoc>przychodnia-jagiellonska': [
    { x: 560, y: 420 },
    { x: 640, y: 500 },
  ],
  'gpz-praga-polnoc>schron-sp50-praga': [
    { x: 560, y: 420 },
    { x: 640, y: 500 },
    { x: 640, y: 670 },
  ],
}

/** Clearance from a node centre to where an edge starts or its arrowhead stops. */
export const MARKER_RADIUS: Readonly<Record<MarkerSize | 'ring', number>> = { main: 20, secondary: 13, generator: 10, ring: 40 }

export function edgeKey(from: string, to: string): string {
  return `${from}>${to}`
}

/** The design plate fits only the seeded topology: every node must have a schematic position. */
export function hasSchematicLayout(nodes: readonly InfrastructureNode[]): boolean {
  return nodes.length > 0 && nodes.every((n) => SCHEMATIC_PLACEMENTS[n.id] !== undefined)
}

function geographicSize(node: InfrastructureNode): MarkerSize {
  if (node.type === 'BACKUP_SOURCE') return 'generator'
  return node.type === 'SUBSTATION_GPZ' || node.type === 'MEDICAL' ? 'main' : 'secondary'
}

export function layoutFor(nodes: readonly InfrastructureNode[]): MapLayout {
  if (hasSchematicLayout(nodes)) return { kind: 'schematic', placements: SCHEMATIC_PLACEMENTS, routes: SCHEMATIC_ROUTES }
  const projection = createWarsawProjection(PLATE_WIDTH, PLATE_HEIGHT, 'ALL', { nodes, padding: 64 })
  const placements: Record<string, NodePlacement> = {}
  for (const node of nodes) {
    const p = projection.nodePositions[node.id]
    if (!p) continue
    const size = geographicSize(node)
    placements[node.id] = { x: Math.round(p.x), y: Math.round(p.y), size, tag: size === 'main' ? right(16, -22) : right(8, -14) }
  }
  return { kind: 'geographic', placements, routes: {} }
}
