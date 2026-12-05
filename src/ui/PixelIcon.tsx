import { cx } from './cx.ts'
import type { PixelIconName } from './icons.ts'

export interface PixelIconProps {
  name: PixelIconName
  /** Rendered edge in px; the screens use 10, 12, 14 and 16. */
  size?: number
  component?: string
  /** Accessible name; without it the icon is decorative. */
  label?: string
  className?: string
}

/** Inherits its colour from the surrounding text. */
export function PixelIcon({ name, size = 14, component = 'PixelIcon', label, className }: PixelIconProps) {
  return (
    <svg
      data-component={component}
      data-state="default"
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 8 8"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx('pixelated block flex-none', className)}
    >
      <use href={`#brk-icon-${name}`} />
    </svg>
  )
}
