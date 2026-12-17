import { createContext } from 'react'
import type { EdgeUi, TriccEdge } from '@tricc/core'

/** A point on the canvas, in flow coordinates. */
export interface Point {
  x: number
  y: number
}

/**
 * Edits the bends of a link. The canvas provides it when the viewer may write; `undefined`
 * points remove them all. Stored in the edge's `ui.waypoints`, which `tricc_oo` ignores.
 */
export const EdgeWaypointsContext = createContext<
  ((edgeId: string, points: Point[] | undefined) => void) | undefined
>(undefined)

/** Corner rounding of a bent link, as on the step links without bends. */
const CORNER = 8

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/**
 * Add `at` to the bends of a link from `source` to `target`, on the stretch it lengthens the
 * least: double-clicking a link puts the new bend between the two it lies between.
 */
export function insertWaypoint(
  points: readonly Point[],
  source: Point,
  target: Point,
  at: Point,
): Point[] {
  const route = [source, ...points, target]
  let best = 0
  let bestDetour = Infinity
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i]!
    const b = route[i + 1]!
    const detour = distance(a, at) + distance(at, b) - distance(a, b)
    if (detour < bestDetour) {
      bestDetour = detour
      best = i
    }
  }
  return [...points.slice(0, best), { x: at.x, y: at.y }, ...points.slice(best)]
}

/**
 * The edge with these bends, or with none when `points` is empty or absent. An empty `ui` is
 * dropped, so a link whose bends are all removed saves as it did before it had any.
 */
export function withWaypoints(edge: TriccEdge, points?: readonly Point[]): TriccEdge {
  const ui: EdgeUi = { ...edge.ui }
  if (points && points.length > 0) ui.waypoints = points.map((p) => ({ x: p.x, y: p.y }))
  else delete ui.waypoints
  const next: TriccEdge = { ...edge }
  if (Object.keys(ui).length > 0) next.ui = ui
  else delete next.ui
  return next
}

/** The same bends without the one at `index`. */
export function removeWaypoint(points: readonly Point[], index: number): Point[] {
  return points.filter((_, i) => i !== index)
}

/**
 * The SVG path of a link through its bends, straight from one to the next with rounded
 * corners, and where its label goes: halfway along it.
 */
export function waypointPath(
  source: Point,
  points: readonly Point[],
  target: Point,
): { path: string; labelX: number; labelY: number } {
  const route = [source, ...points, target]
  let path = `M ${source.x},${source.y}`
  for (let i = 1; i < route.length - 1; i++) {
    const prev = route[i - 1]!
    const bend = route[i]!
    const next = route[i + 1]!
    const r = Math.min(CORNER, distance(prev, bend) / 2, distance(bend, next) / 2)
    const into = toward(bend, prev, r)
    const out = toward(bend, next, r)
    path += ` L ${into.x},${into.y} Q ${bend.x},${bend.y} ${out.x},${out.y}`
  }
  path += ` L ${target.x},${target.y}`
  const half = alongRoute(route, 0.5)
  return { path, labelX: half.x, labelY: half.y }
}

/** The point `r` from `from` toward `to`. */
function toward(from: Point, to: Point, r: number): Point {
  const d = distance(from, to)
  if (d === 0) return { ...from }
  return { x: from.x + ((to.x - from.x) * r) / d, y: from.y + ((to.y - from.y) * r) / d }
}

/** The point at `fraction` of the route's length. */
function alongRoute(route: readonly Point[], fraction: number): Point {
  let total = 0
  for (let i = 1; i < route.length; i++) total += distance(route[i - 1]!, route[i]!)
  let left = total * fraction
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!
    const b = route[i]!
    const d = distance(a, b)
    if (left <= d) return d === 0 ? { ...a } : toward(a, b, left)
    left -= d
  }
  return { ...route[route.length - 1]! }
}
