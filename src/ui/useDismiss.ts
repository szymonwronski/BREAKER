import { useEffect, useRef, type RefObject } from 'react'

export interface DismissOptions {
  /** Elements that count as inside the popover: the popover itself and the button that opens it. */
  readonly inside: readonly RefObject<HTMLElement | null>[]
  /**
   * Extra inside test for an opener rendered elsewhere, e.g. `(el) => !!el.closest('[aria-controls="id"]')`,
   * so pressing it toggles instead of closing and immediately reopening.
   */
  readonly isInside?: (target: Element) => boolean
  readonly onDismiss: () => void
}

/**
 * Light dismiss for popovers, menus and toolbars: while `active`, a pointer press outside, focus moving
 * outside (Tab, or a click that focuses another control) and Escape all call `onDismiss`.
 *
 * Escape is handled in the capture phase and marked `defaultPrevented`, so the topmost transient layer
 * closes first and the drawers / modals underneath (which skip prevented Escapes) stay open.
 */
export function useDismiss(active: boolean, options: DismissOptions): void {
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })

  useEffect(() => {
    if (!active) return
    const isInside = (target: EventTarget | null): boolean => {
      // Events from outside the document tree (window, detached nodes) never dismiss.
      if (!(target instanceof Node) || !target.isConnected) return true
      const { inside, isInside: extra } = latest.current
      if (inside.some((ref) => ref.current?.contains(target))) return true
      return target instanceof Element && extra !== undefined && extra(target)
    }
    const onPointerDown = (event: Event) => {
      if (!isInside(event.target)) latest.current.onDismiss()
    }
    const onFocusIn = (event: FocusEvent) => {
      if (!isInside(event.target)) latest.current.onDismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      latest.current.onDismiss()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [active])
}
