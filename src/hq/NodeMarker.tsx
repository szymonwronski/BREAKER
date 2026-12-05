/**
 * BREAKER — one facility on the /hq map (T11): the type shape (src/ui Shape) in its state, the
 * hospital dual ring, the backup-generator pixel icon, and the selection / plan-target brackets.
 * Positioned in the 980×796 box; clicking selects the node for the inspector.
 */

import { HospitalDualRing, PixelIcon, Shape, cx } from '../ui/index.ts'
import type { ShapeState } from '../ui/index.ts'
import type { NodeView } from './map/mapModel.ts'
import { bracketPath } from './map/octilinear.ts'

const SHAPE_PX = { main: 33, secondary: 22 } as const
const GENERATOR_PX = 16
const RING_PX = 88

/** Bracket square half-size and arm length: hq-0 selection around the ring, hq-3 plan targets. */
const BRACKETS = {
  selected: { ring: [46, 10], main: [26, 10], secondary: [18, 8], generator: [14, 6] },
  target: { ring: [46, 8], main: [26, 8], secondary: [18, 8], generator: [14, 6] },
} as const

const ICON_TONE: Record<ShapeState, string> = {
  nominal: 'text-text-3',
  buffer: 'text-alert',
  down: 'text-alert',
  rescued: 'text-rescue',
  conflict: 'text-text',
}

export interface NodeMarkerProps {
  readonly view: NodeView
  readonly onSelect: (nodeId: string) => void
  readonly onHover?: (nodeId: string | null) => void
  readonly hovered?: boolean
}

export function NodeMarker({ view, onSelect, onHover, hovered = false }: NodeMarkerProps) {
  const { placement, state, kind, ring } = view
  const size = ring ? RING_PX : kind === null ? GENERATOR_PX : SHAPE_PX[placement.size === 'main' ? 'main' : 'secondary']
  const bracketKey = ring ? 'ring' : kind === null ? 'generator' : placement.size === 'main' ? 'main' : 'secondary'
  const brackets = view.selected ? BRACKETS.selected[bracketKey] : view.target ? BRACKETS.target[bracketKey] : null
  const bracketBox = brackets ? brackets[0] * 2 + 4 : 0
  const zoneDimmed = view.outOfZone && !view.selected && !hovered

  const shape =
    kind === null ? (
      <PixelIcon name="gen" size={GENERATOR_PX} className={ICON_TONE[state]} />
    ) : (
      <Shape kind={kind} state={state} size={SHAPE_PX[placement.size === 'main' ? 'main' : 'secondary']} tone={state === 'nominal' ? (placement.pinned ? 'text-2' : 'text-3') : undefined} />
    )

  return (
    <div
      data-component="NodeMarker"
      data-state={state}
      data-node-id={view.id}
      data-kind={kind ?? 'generator'}
      data-selected={view.selected ? '' : undefined}
      data-target={view.target ? '' : undefined}
      data-out-of-zone={view.outOfZone ? '' : undefined}
      data-hovered={hovered ? '' : undefined}
      className="absolute"
      style={{ left: placement.x, top: placement.y }}
    >
      <button
        type="button"
        aria-label={view.name}
        aria-pressed={view.selected}
        onClick={(e) => {
          e.stopPropagation()
          onSelect(view.id)
        }}
        onMouseEnter={() => onHover?.(view.id)}
        onMouseLeave={() => onHover?.(null)}
        onFocus={() => onHover?.(view.id)}
        onBlur={() => onHover?.(null)}
        className={cx(
          'absolute flex cursor-pointer items-center justify-center border-0 bg-transparent p-0 transition-opacity duration-150',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rescue',
          zoneDimmed ? 'opacity-35' : view.dimmed && 'opacity-50',
        )}
        style={{ left: -size / 2, top: -size / 2, width: size, height: size }}
      >
        {ring ? (
          <HospitalDualRing
            innerMinutes={ring.innerMinutes}
            outerMinutes={ring.outerMinutes}
            variant={ring.variant === 'rescue' ? 'rescue' : 'alert'}
            state={ring.variant}
            size={RING_PX}
            // Nominal (hq-0): the outer ring reads as a quiet full track.
            className={ring.variant === 'nominal' ? '[&_rect[data-ring=outer][data-on]]:fill-text-3' : undefined}
          >
            {shape}
          </HospitalDualRing>
        ) : (
          shape
        )}
      </button>
      {brackets && (
        <svg
          aria-hidden="true"
          data-component={view.selected ? 'SelectionBrackets' : 'TargetBrackets'}
          className="pointer-events-none absolute"
          style={{ left: -bracketBox / 2, top: -bracketBox / 2, shapeRendering: 'crispEdges' }}
          width={bracketBox}
          height={bracketBox}
          viewBox={`${-bracketBox / 2} ${-bracketBox / 2} ${bracketBox} ${bracketBox}`}
        >
          <path
            d={bracketPath({ x: 0, y: 0 }, brackets[0], brackets[1])}
            className={cx('fill-none', view.selected ? 'stroke-text' : 'stroke-rescue')}
            strokeWidth={2}
            strokeLinecap="square"
          />
        </svg>
      )}
    </div>
  )
}
