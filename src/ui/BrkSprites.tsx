import { SPRITE_MARKUP } from './sprites.ts'

/**
 * The whole sprite library, mounted once in App so `<use href="#brk-…">` and `url(#brk-pattern-…)` work offline.
 * Zero-sized rather than `display: none`: patterns inside a `display: none` SVG do not paint.
 * `brk-pattern-dither50` resolves `currentColor` here, not at the referencing element, hence the alert colour.
 */
export function BrkSprites() {
  return (
    <svg
      data-component="BrkSprites"
      data-state="mounted"
      aria-hidden="true"
      focusable="false"
      width={0}
      height={0}
      className="absolute overflow-hidden text-alert"
      dangerouslySetInnerHTML={{ __html: SPRITE_MARKUP }}
    />
  )
}
