import type { HTMLAttributes } from 'react'
import { cx } from './cx.ts'

export interface PanelProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'aside'
  component?: string
  state?: string
}

/** Rail and modal surface. Layout comes from `className`. */
export function Panel({ as: Element = 'div', component = 'Panel', state = 'default', className, ...rest }: PanelProps) {
  return <Element {...rest} data-component={component} data-state={state} className={cx('bg-panel', className)} />
}
