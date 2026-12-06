import type { ReactNode } from 'react'
import { cx } from './cx.ts'
import { INNER_RING, OUTER_RING, type RingCell } from './ringCells.ts'
import { litCells } from './time.ts'

export interface HospitalDualRingProps {
  /** Own generator (power) minutes left. */
  innerMinutes: number | null
  /** Municipal water minutes left. */
  outerMinutes: number | null
  /** Colour of the outer ring: on buffer, or rescued. The inner ring stays quiet in both (hq-1, hq-3). */
  variant?: 'alert' | 'rescue'
  /** Rendered edge in px. */
  size?: number
  label?: string
  /** Centred content, normally the hospital `<Shape kind="square" />`. */
  children?: ReactNode
  component?: string
  state?: string
  className?: string
}

function ring(name: 'inner' | 'outer', cells: readonly RingCell[], minutes: number | null, on: string, off: string) {
  const lit = litCells(minutes)
  return cells.map((cell, i) => (
    <rect
      key={`${name}-${i}`}
      data-ring={name}
      data-on={i < lit ? '' : undefined}
      x={cell.x}
      y={cell.y}
      width={cell.size}
      height={cell.size}
      className={i < lit ? on : off}
    />
  ))
}

/** Two 24-cell rings, 10 minutes per cell. */
export function HospitalDualRing({
  innerMinutes,
  outerMinutes,
  variant = 'alert',
  size = 88,
  label,
  children,
  component = 'HospitalDualRing',
  state,
  className,
}: HospitalDualRingProps) {
  const pulseOuter = variant === 'alert' && (state ?? variant) !== 'nominal'
  return (
    <span
      data-component={component}
      data-state={state ?? variant}
      role={label ? 'img' : undefined}
      aria-label={label}
      className={cx('relative block flex-none', className)}
      style={{ width: size, height: size }}
    >
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 88 88" className="pixelated block">
        {ring('inner', INNER_RING, innerMinutes, 'fill-text-2', 'fill-cell-off')}
        <g className={pulseOuter ? 'brk-radar-pulse' : undefined}>
          {ring('outer', OUTER_RING, outerMinutes, variant === 'rescue' ? 'fill-rescue' : 'fill-alert', 'fill-ring-off')}
        </g>
      </svg>
      {children !== undefined && <span className="absolute inset-0 flex items-center justify-center">{children}</span>}
    </span>
  )
}
