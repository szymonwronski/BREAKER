import { SPRITE_MARKUP } from './sprites.ts'

export interface RingCell {
  x: number
  y: number
  size: number
}

function cellsOf(path: string): RingCell[] {
  return [...path.matchAll(/M(\d+) (\d+)h(\d+)v\d+h-\d+z/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), size: Number(m[3]) }))
}

// Geometry comes from the brk-hospital-dual-ring symbol: two paths of 24 cells, clockwise from 12 o'clock.
const symbol = /<symbol id="brk-hospital-dual-ring"[\s\S]*?<\/symbol>/.exec(SPRITE_MARKUP)![0]
const [inner, outer] = [...symbol.matchAll(/ d="([^"]+)"/g)].map((m) => cellsOf(m[1]!))

export const INNER_RING: readonly RingCell[] = inner!
export const OUTER_RING: readonly RingCell[] = outer!
