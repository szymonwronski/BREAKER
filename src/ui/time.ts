export const RUNWAY_CELLS = 24
export const MINUTES_PER_CELL = 10

export function formatCountdown(minutes: number | null): string {
  return minutes === null ? '—' : `T+${Math.max(0, Math.round(minutes))}m`
}

const clampCells = (cells: number) => Math.min(RUNWAY_CELLS, Math.max(0, cells))

/** Cells lit by a duration on the shared 4 h axis: `ceil(minutes / 10)`, 0..24. */
export function litCells(minutes: number | null): number {
  return minutes === null ? 0 : clampCells(Math.ceil(minutes / MINUTES_PER_CELL))
}

export type RunwayCell = 'on' | 'margin' | 'blackout' | 'off'

export interface RunwaySpan {
  /** Total lit span (the failure minute, or the limit when an ETA margin is shown). */
  minutes: number | null
  /** ETA: lit cells from here to `minutes` are the margin. */
  marginFrom?: number | null
  /** GSM blackout start: every cell from the one containing this minute is striped. */
  blackoutFrom?: number | null
}

export function runwayCells({ minutes, marginFrom = null, blackoutFrom = null }: RunwaySpan): RunwayCell[] {
  const lit = litCells(minutes)
  const margin = marginFrom === null ? lit : litCells(marginFrom)
  const blackout = blackoutFrom === null ? RUNWAY_CELLS : clampCells(Math.floor(blackoutFrom / MINUTES_PER_CELL))
  return Array.from({ length: RUNWAY_CELLS }, (_, i) => {
    if (i >= blackout) return 'blackout'
    if (i >= lit) return 'off'
    return i >= margin ? 'margin' : 'on'
  })
}
