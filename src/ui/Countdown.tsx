import { cx } from './cx.ts'
import { formatCountdown } from './time.ts'
import { TEXT_TONE, type TextTone } from './tones.ts'

export interface CountdownProps {
  /** Minutes from T0; `null` means it never fails inside the horizon (set `tone` to match). */
  minutes: number | null
  tone?: TextTone
  /** Font size in px: 14 secondary tags, 22 map tags, 32 queue rows. The line height follows the screens. */
  size?: number
  /** Replaces the generated `T+18m` text. */
  label?: string
  component?: string
  state?: string
  className?: string
}

/** Doto 900. Countdowns and KPIs only. */
export function Countdown({ minutes, tone = 'alert', size = 32, label, component = 'Countdown', state, className }: CountdownProps) {
  return (
    <span
      data-component={component}
      data-state={state ?? (minutes === null ? 'none' : tone)}
      className={cx('brk-countdown whitespace-nowrap', TEXT_TONE[tone], className)}
      // 14/16 and 22/24 for map tags, 32/36 and larger elsewhere.
      style={{ fontSize: size, lineHeight: `${size <= 22 ? size + 2 : size + 4}px` }}
    >
      {label ?? formatCountdown(minutes)}
    </span>
  )
}
