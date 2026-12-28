/** Where the words about a point on a chart go: as near to it as they can without lying on a line or on other words. */

export interface Point {
  readonly x: number
  readonly y: number
}
export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** Room between the words and a line, for half its stroke and a gap. */
const CLEAR = 4
/** From the point to its words, at least: the ring round it. */
const NEAREST = 9
/** Words read on from the point: the other side has to be this much nearer. */
const LEFTWARD = 12
/** How far apart the places tried are. */
const STEP = 5
/** How much further away the words may go so that the stroke to them crosses no line either. */
const DETOUR = 60

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)
/** The point of a box nearest to `at`: where the stroke from it ends. */
export const nearestOf = (at: Point, box: Box): Point => ({
  x: between(at.x, box.left, box.right),
  y: between(at.y, box.top, box.bottom),
})
const overlap = (a: Box, b: Box) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
const side = (a: Point, b: Point, p: Point) =>
  Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
const crosses = (a: Point, b: Point, c: Point, d: Point) =>
  side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)

/** Whether the stretch from `a` to `b` touches the box. */
function touches(a: Point, b: Point, box: Box): boolean {
  if (Math.max(a.x, b.x) < box.left || Math.min(a.x, b.x) > box.right) return false
  if (Math.max(a.y, b.y) < box.top || Math.min(a.y, b.y) > box.bottom) return false
  // Their extents meet: it misses only with all four corners on one side of it
  const corners = [
    side(a, b, { x: box.left, y: box.top }),
    side(a, b, { x: box.right, y: box.top }),
    side(a, b, { x: box.left, y: box.bottom }),
    side(a, b, { x: box.right, y: box.bottom }),
  ]
  return !(corners.every((c) => c > 0) || corners.every((c) => c < 0))
}

/** The words' box, or null where every place inside `within` has something in it. */
export function placeWords({
  at,
  width,
  height,
  within,
  lines,
  boxes,
}: {
  readonly at: Point
  readonly width: number
  readonly height: number
  readonly within: Box
  readonly lines: ReadonlyArray<readonly Point[]>
  /** What else is written or drawn there. */
  readonly boxes: readonly Box[]
}): Box | null {
  const places: Array<{ box: Box; far: number; cost: number }> = []
  for (let left = within.left; left + width <= within.right; left += STEP)
    for (let top = within.top; top + height <= within.bottom; top += STEP) {
      const box = { left, top, right: left + width, bottom: top + height }
      const near = nearestOf(at, box)
      const far = Math.hypot(near.x - at.x, near.y - at.y)
      if (far >= NEAREST) places.push({ box, far, cost: far + (left < at.x ? LEFTWARD : 0) })
    }
  places.sort((a, b) => a.cost - b.cost)

  const strokes = lines.flatMap((line) =>
    line.slice(1).map((to, i) => [line[i] ?? to, to] as const)
  )
  const isFree = ({ left, top, right, bottom }: Box) => {
    const room = {
      left: left - CLEAR,
      top: top - CLEAR,
      right: right + CLEAR,
      bottom: bottom + CLEAR,
    }
    return (
      !boxes.some((box) => overlap(room, box)) && !strokes.some(([a, b]) => touches(a, b, room))
    )
  }
  /** Past the ring, or its own line would always count. */
  const isPlain = (box: Box, far: number) => {
    const end = nearestOf(at, box)
    const part = 6 / far
    const from = { x: at.x + (end.x - at.x) * part, y: at.y + (end.y - at.y) * part }
    return !strokes.some(([a, b]) => crosses(from, end, a, b))
  }
  let first: (typeof places)[number] | null = null
  for (const place of places) {
    if (first && place.cost > first.cost + DETOUR) break
    if (!isFree(place.box)) continue
    if (isPlain(place.box, place.far)) return place.box
    first ??= place
  }
  return first?.box ?? null
}
