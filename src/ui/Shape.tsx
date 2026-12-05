import { cx } from './cx.ts'
import { SHAPE_STATE_TEXT, type ShapeKind, type ShapeSize, type ShapeState } from './shapes.ts'
import { TEXT_TONE, type TextTone } from './tones.ts'

export interface ShapeProps {
  kind: ShapeKind
  state: ShapeState
  size?: ShapeSize
  /** Replaces the state colour, e.g. `text-2` for a nominal shape in a list. */
  tone?: TextTone
  /** `data-component` name from the design screen, when the shape is one there. */
  component?: string
  /** Accessible name; without it the shape is decorative. */
  label?: string
  className?: string
}

export function Shape({ kind, state, size = 33, tone, component = 'Shape', label, className }: ShapeProps) {
  return (
    <svg
      data-component={component}
      data-state={state}
      data-kind={kind}
      width={size}
      height={size}
      viewBox="0 0 11 11"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx('pixelated block flex-none', tone ? TEXT_TONE[tone] : SHAPE_STATE_TEXT[state], className)}
    >
      <use href={`#brk-shape-${kind}-${state}`} />
    </svg>
  )
}
