import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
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
  /** Close button: `md` 36 px on /hq (hq-4), `lg` 48 px touch target on /field (field-2). */
  closeSize?: 'md' | 'lg'
  /** `data-component` / `data-state` of the dialog, e.g. `AirGapIngestModal` / `scanning`. */
  component?: string
  state?: string
  bodyClassName?: string
}

/**
 * Scrim plus bracketed dialog. Mount it only while open; it closes on the button, the scrim and Escape.
 * Focus moves into the dialog (unless a child already took it) and returns to the opener on close.
 */
export function ModalShell({
  title,
  meta,
  onClose,
  children,
  width = 600,
  divider = true,
  closeSize = 'md',
  component = 'ModalShell',
  state = 'open',
  bodyClassName,
}: ModalShellProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLElement>(null)
  // Read during the first render, before any autoFocus inside the dialog moves it.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement))

  useEffect(() => {
    const dialog = dialogRef.current!
    if (!dialog.contains(document.activeElement)) dialog.focus()
    return () => {
      // Still connected means the effect is only re-running (StrictMode), not that the dialog closed.
      if (!dialog.isConnected && opener instanceof HTMLElement) opener.focus()
    }
  }, [opener])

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
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-component={component}
        data-state={state}
        className={cx('flex max-h-full max-w-full flex-col bg-panel outline outline-1 outline-offset-0 outline-line-2', BRACKET_TONE.text)}
        style={{ width }}
      >
        <header
          className={cx(
            'flex flex-none items-center justify-between gap-3 pr-4 pl-7',
            // 56 px of content; the hairline adds one more, as in hq-4.
            divider ? 'h-14.25 border-b border-line' : 'h-14',
          )}
        >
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
              className={cx(
                'flex flex-none cursor-pointer items-center justify-center border bg-transparent text-text-2',
                closeSize === 'lg' ? 'size-12 border-line-2' : 'size-9 border-line',
              )}
              onClick={onClose}
            >
              <PixelIcon name="close" size={closeSize === 'lg' ? 14 : 12} />
            </button>
          </span>
        </header>
        <div className={cx('min-h-0 overflow-auto', bodyClassName)}>{children}</div>
      </section>
    </div>
  )
}
