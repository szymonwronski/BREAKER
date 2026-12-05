import type { NodeSilhouette } from '../../contracts/index.ts'

/** Shape = object type (design/README.md §5): hex GPZ, diamond pump, square hospital/POZ, tri LTE, oct shelter. */
export const SHAPE_KINDS = ['hex', 'diamond', 'square', 'tri', 'oct'] as const
export type ShapeKind = (typeof SHAPE_KINDS)[number]

/** Fill = state. */
export const SHAPE_STATES = ['nominal', 'buffer', 'down', 'rescued', 'conflict'] as const
export type ShapeState = (typeof SHAPE_STATES)[number]

/** 33 px (3 px per cell) for main nodes, 22 px (2 px per cell) for secondary ones. */
export type ShapeSize = 33 | 22

/** Colour only reinforces the fill. */
export const SHAPE_STATE_TEXT: Record<ShapeState, string> = {
  nominal: 'text-text-3',
  buffer: 'text-alert',
  down: 'text-alert',
  rescued: 'text-rescue',
  conflict: 'text-text',
}

const KIND_BY_SILHOUETTE: Record<NodeSilhouette, ShapeKind | null> = {
  HEXAGON: 'hex',
  DIAMOND: 'diamond',
  TRIANGLE: 'tri',
  SQUARE_CROSS: 'square',
  OCTAGON: 'oct',
  // Backup generators have no shape in the locked design, which defines five.
  CIRCLE_BOLT: null,
}

export function shapeKindFor(silhouette: NodeSilhouette): ShapeKind | null {
  return KIND_BY_SILHOUETTE[silhouette]
}
