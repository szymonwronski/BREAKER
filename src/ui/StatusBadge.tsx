import type { HTMLAttributes } from 'react'
import { cx } from './cx.ts'
import type { ShapeState } from './shapes.ts'

export interface StatusBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  state: ShapeState
  component?: string
}

const STYLE: Record<ShapeState, string> = {
  nominal: 'border-line-2 text-text-2',
  buffer: 'border-alert text-alert',
  down: 'border-alert bg-alert text-canvas',
  rescued: 'border-rescue text-rescue',
  conflict: 'border-text text-text',
}

/** Facility status chip. The copy (`W normie`, `Awaria 0m`, ...) comes from the screen. */
export function StatusBadge({ state, component = 'StatusBadge', className, children, ...span }: StatusBadgeProps) {
  return (
    <span
      {...span}
      data-component={component}
      data-state={state}
      className={cx(
        'brk-tag inline-flex flex-none items-center gap-1.5 whitespace-nowrap border px-1.75 py-0.75 text-[11px] font-medium leading-3.5',
        STYLE[state],
        className,
      )}
    >
      {state === 'conflict' && <span aria-hidden="true" className="brk-stripes block size-1.5" />}
      {children}
    </span>
  )
}
