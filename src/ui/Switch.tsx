import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from './cx.ts'
import type { PixelIconName } from './icons.ts'
import { PixelIcon } from './PixelIcon.tsx'

export type SwitchVariant = 'alert' | 'neutral' | 'commit'

export interface SwitchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** alert = simulate, neutral = confirm a conflict, commit = dispatch (design/README.md §8). */
  variant: SwitchVariant
  children: ReactNode
  icon?: PixelIconName
  /** Right-hand telemetry such as `[ 28 B ]`. */
  meta?: ReactNode
  /** `md`: 56 px rail switch, label left and meta right. `lg`: 64 px centred /field switch. */
  size?: 'md' | 'lg'
  component?: string
  state?: string
}

const VARIANT: Record<SwitchVariant, string> = {
  alert: 'brk-switch--alert',
  neutral: 'brk-switch--neutral [--brk-bracket:var(--brk-text)]',
  commit: 'brk-switch--commit',
}

export function Switch({
  variant,
  children,
  icon,
  meta,
  size = 'md',
  component = 'Switch',
  state,
  className,
  disabled,
  type = 'button',
  ...button
}: SwitchProps) {
  const large = size === 'lg'
  return (
    <button
      {...button}
      type={type}
      disabled={disabled}
      data-component={component}
      data-state={state ?? (disabled ? 'disabled' : 'default')}
      data-variant={variant}
      className={cx(
        'brk-switch brk-brackets w-full disabled:cursor-not-allowed',
        VARIANT[variant],
        large && 'h-16 justify-center text-[15px]',
        className,
      )}
    >
      <span className="flex flex-none items-center gap-2.5 whitespace-nowrap">
        {icon && <PixelIcon name={icon} size={large ? 16 : 14} />}
        {children}
      </span>
      {meta !== undefined && (
        <span
          className={cx(
            'min-w-0 truncate text-[11px] font-normal normal-case leading-3.5 tracking-normal',
            disabled ? 'text-(--brk-disabled-fg)' : variant === 'commit' ? 'text-(--brk-rescue-ink)' : 'text-text-2',
          )}
        >
          {meta}
        </span>
      )}
    </button>
  )
}
