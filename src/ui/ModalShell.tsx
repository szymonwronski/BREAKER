import { useEffect, useId, type ReactNode } from 'react'
import { BRACKET_TONE } from './brackets.ts'
import { cx } from './cx.ts'
import { PixelIcon } from './PixelIcon.tsx'

export interface ModalShellProps {
  title: ReactNode
  /** Header telemetry left of the close button, e.g. `[ BEZ SIECI · 0 CHMURY ]`. */
  meta?: ReactNode
  onClose: () => void
  children: ReactNode
  /** Dialog width in px (never wider than the viewport). */
  width?: number
  /** Hairline under the header (the ingest modal has one, the import modal does not). */
  divider?: boolean
  /** `data-component` / `data-state` of the dialog, e.g. `AirGapIngestModal` / `scanning`. */
  component?: string
  state?: string
  bodyClassName?: string
}

/** Scrim plus bracketed dialog. Mount it only while open; it closes on the button, the scrim and Escape. */
export function ModalShell({
  title,
  meta,
  onClose,
  children,
  width = 600,
  divider = true,
  component = 'ModalShell',
  state = 'open',
  bodyClassName,
}: ModalShellProps) {
  const titleId = useId()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      data-component="ModalScrim"
      data-state="open"
      className="fixed inset-0 z-50 flex items-center justify-center bg-(--brk-scrim) p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-component={component}
        data-state={state}
        className={cx('flex max-h-full max-w-full flex-col bg-panel outline outline-1 outline-line-2', BRACKET_TONE.text)}
        style={{ width }}
      >
        <header className={cx('flex h-14 flex-none items-center justify-between gap-3 pr-4 pl-7', divider && 'border-b border-line')}>
          <h2 id={titleId} className="brk-tag m-0 text-[13px] font-medium leading-4.5">
            {title}
          </h2>
          <span className="flex items-center gap-4">
            {meta !== undefined && <span className="brk-mono text-[12px] text-text-3">{meta}</span>}
            <button
              type="button"
              aria-label="Zamknij"
              data-component="ModalClose"
              data-state="default"
              className="flex size-9 cursor-pointer items-center justify-center border border-line bg-transparent text-text-2"
              onClick={onClose}
            >
              <PixelIcon name="close" size={12} />
            </button>
          </span>
        </header>
        <div className={cx('min-h-0 overflow-auto', bodyClassName)}>{children}</div>
      </section>
    </div>
  )
}
