import type { HTMLAttributes } from 'react'
import { cx } from './cx.ts'
import { TEXT_TONE, type TextTone } from './tones.ts'

export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: TextTone
  /** Hairline box in the text colour, as on `[ OR ]`. */
  outline?: boolean
  component?: string
  state?: string
}

/** Uppercase mono telemetry. Defaults to 11/16 px; override the size with `className`. */
export function Tag({ tone = 'text-2', outline, component = 'Tag', state, className, ...span }: TagProps) {
  return (
    <span
      {...span}
      data-component={component}
      data-state={state ?? tone}
      className={cx('brk-tag text-[11px] leading-4', TEXT_TONE[tone], outline && 'border border-current px-2 py-0.5', className)}
    />
  )
}
