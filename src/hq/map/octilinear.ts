/**
 * BREAKER — /hq map: octilinear (45° / 90°) edge routing (T11, design/README.md §7).
 *
 * An edge is a straight leg along the dominant axis plus one 45° leg, trimmed at both ends so it
 * starts outside the source marker and its pixel arrowhead stops outside the target marker.
 */

export interface Point {
  readonly x: number
  readonly y: number
}

/** Which leg comes first. The design runs the straight leg first when the edge is steeper than 45°. */
export type RouteOrder = 'straight-first' | 'diagonal-first'

export function defaultOrder(from: Point, to: Point): RouteOrder {
  return Math.abs(to.y - from.y) > Math.abs(to.x - from.x) ? 'straight-first' : 'diagonal-first'
}

/** Centre-to-centre route: 2 or 3 points, every segment horizontal, vertical or at 45°. */
export function octilinearRoute(from: Point, to: Point, order: RouteOrder = defaultOrder(from, to)): Point[] {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const diag = Math.min(Math.abs(dx), Math.abs(dy))
  const sx = Math.sign(dx)
  const sy = Math.sign(dy)
  const horizontal = Math.abs(dx) >= Math.abs(dy)
  const straight = (horizontal ? Math.abs(dx) : Math.abs(dy)) - diag
  if (diag === 0 || straight === 0) return [from, to]
  const bend =
    order === 'diagonal-first'
      ? { x: from.x + sx * diag, y: from.y + sy * diag }
      : horizontal
        ? { x: from.x + sx * straight, y: from.y }
        : { x: from.x, y: from.y + sy * straight }
  return [from, bend, to]
}

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

export function routeLength(points: readonly Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1]!, points[i]!)
  return total
}

/** The point `distance` px along the route from its start, and the unit direction there. */
export function pointAlong(points: readonly Point[], distance: number): { point: Point; dir: Point } {
  let left = Math.max(0, distance)
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const len = dist(a, b)
    if (len === 0) continue
    const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
    if (left <= len || i === points.length - 1) {
      const t = Math.min(left, len)
      return { point: { x: a.x + dir.x * t, y: a.y + dir.y * t }, dir }
    }
    left -= len
  }
  const only = points[0] ?? { x: 0, y: 0 }
  return { point: only, dir: { x: 0, y: 0 } }
}

/** Cuts `startTrim` px off the start and `endTrim` px off the end. Empty if nothing is left. */
export function trimRoute(points: readonly Point[], startTrim: number, endTrim: number): Point[] {
  const total = routeLength(points)
  const end = total - endTrim
  if (end - startTrim <= 0.5) return []
  const out: Point[] = [pointAlong(points, startTrim).point]
  let walked = 0
  for (let i = 1; i < points.length - 1; i++) {
    walked += dist(points[i - 1]!, points[i]!)
    if (walked > startTrim && walked < end) out.push(points[i]!)
  }
  out.push(pointAlong(points, end).point)
  return out
}

const fmt = (n: number) => String(Math.round(n * 100) / 100)

export function pathData(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(p.x)} ${fmt(p.y)}`).join(' ')
}

/** Distance from the choke point to the last bar and to the bar before it (hq-3: 49 and 39 px for a 20 px marker). */
export const CUT_GAP_PX = 29
export const CUT_SPACING_PX = 10
export const CUT_HALF_LENGTH_PX = 8

/**
 * A severed edge (hq-3): the line stops short of the target and two bars cross it, perpendicular
 * to its direction. `endRadius` is the target marker's clearance.
 */
export function severedEdge(points: readonly Point[], startRadius: number, endRadius: number): { d: string; bars: string } | null {
  const total = routeLength(points)
  const lineEnd = endRadius + CUT_GAP_PX
  const line = trimRoute(points, startRadius, lineEnd)
  if (line.length === 0) return null
  const bars = [lineEnd, lineEnd - CUT_SPACING_PX].map((fromEnd) => {
    const { point, dir } = pointAlong(points, total - fromEnd)
    const nx = -dir.y * CUT_HALF_LENGTH_PX
    const ny = dir.x * CUT_HALF_LENGTH_PX
    return `M${fmt(point.x - nx)} ${fmt(point.y - ny)}L${fmt(point.x + nx)} ${fmt(point.y + ny)}`
  })
  return { d: pathData(line), bars: bars.join('') }
}

/** Corner brackets around a square of half-size `half` with `arm`-long arms (hq-0 selection, hq-3 targets). */
export function bracketPath(c: Point, half: number, arm: number): string {
  const l = c.x - half
  const r = c.x + half
  const t = c.y - half
  const b = c.y + half
  return [
    `M${l} ${t + arm}L${l} ${t}L${l + arm} ${t}`,
    `M${l} ${b - arm}L${l} ${b}L${l + arm} ${b}`,
    `M${r} ${t + arm}L${r} ${t}L${r - arm} ${t}`,
    `M${r} ${b - arm}L${r} ${b}L${r - arm} ${b}`,
  ].join('')
}
