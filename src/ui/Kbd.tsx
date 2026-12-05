import type { HTMLAttributes } from 'react'
import { cx } from './cx.ts'

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  component?: string
  state?: string
}

/** Keycap for keyboard shortcuts (stage chaos bar). */
export function Kbd({ component = 'Kbd', state = 'default', className, ...rest }: KbdProps) {
  return (
    <kbd
      {...rest}
      data-component={component}
      data-state={state}
      className={cx(
        'brk-mono inline-flex h-4.5 min-w-4.5 items-center justify-center border border-b-2 border-line-2 bg-canvas px-1 text-[11px] leading-3 text-text',
        className,
      )}
    />
  )
}
