import { cx } from './cx.ts'
import { formatCountdown, runwayCells, type RunwaySpan } from './time.ts'

export interface RunwayProps extends RunwaySpan {
  variant?: 'alert' | 'rescue'
  /** Accessible name, e.g. `Szpital Praski: T+65m`. */
  label?: string
  component?: string
  state?: string
  /** The bar is 6 px tall; `h-2` gives the 8 px bar of the timeline and mission card. */
  className?: string
}

/** The signature 10-minute pixel runway: 24 cells = 4 hours. */
export function Runway({ minutes, marginFrom, blackoutFrom, variant = 'alert', label, component = 'Runway', state, className }: RunwayProps) {
  return (
    <div
      data-component={component}
      data-state={state ?? variant}
      role="img"
      aria-label={label ?? formatCountdown(minutes)}
      className={cx('brk-runway', variant === 'rescue' && 'brk-runway--rescue', className)}
    >
      {runwayCells({ minutes, marginFrom, blackoutFrom }).map((cell, i) => (
        <span
          key={i}
          data-on={cell === 'on' ? '' : undefined}
          data-margin={cell === 'margin' ? '' : undefined}
          data-blackout={cell === 'blackout' ? '' : undefined}
        />
      ))}
    </div>
  )
}
