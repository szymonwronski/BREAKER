import type { HTMLAttributes } from 'react'
import { BRACKET_TONE, type BracketTone } from './brackets.ts'
import { cx } from './cx.ts'

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article'
  /** Adds the corner frame (the node inspector has a `text` one). */
  brackets?: BracketTone
  component?: string
  state?: string
}

/** Raised surface with a hairline. Padding and layout come from `className`. */
export function Card({ as: Element = 'div', brackets, component = 'Card', state = 'default', className, ...rest }: CardProps) {
  return (
    <Element
      {...rest}
      data-component={component}
      data-state={state}
      className={cx('bg-card outline outline-1 outline-line-2', brackets && BRACKET_TONE[brackets], className)}
    />
  )
}
