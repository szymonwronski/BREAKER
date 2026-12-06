import type { HTMLAttributes, Ref } from 'react'
import { BRACKET_TONE, type BracketTone } from './brackets.ts'
import { cx } from './cx.ts'

export interface BracketsProps extends HTMLAttributes<HTMLDivElement> {
  /** React 19 passes `ref` as a prop; it lands on the frame's `<div>`. */
  ref?: Ref<HTMLDivElement>
  tone?: BracketTone
  component?: string
  state?: string
}

/** The tactical corner frame around its children. */
export function Brackets({ tone = 'text', component = 'Brackets', state, className, ...div }: BracketsProps) {
  return <div {...div} data-component={component} data-state={state ?? tone} className={cx(BRACKET_TONE[tone], className)} />
}
