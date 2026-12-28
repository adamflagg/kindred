/**
 * What a drop on a bunking board can reach: only what staff see at the pointer.
 *
 * dnd-kit knows where each cabin is, not what is drawn over it. The app header, the row of tabs and figures that stays
 * in view, the list of people to place and an open side panel all cover part of a scrolled board, and a drop on one of
 * them was saved into the cabin behind it. These are dnd-kit's two algorithms without the cabins that are covered.
 * Both boards use them.
 */
import { pointerWithin, rectIntersection } from '@dnd-kit/core'

type CollisionArgs = Parameters<typeof pointerWithin>[0]
type Collisions = ReturnType<typeof pointerWithin>
type Droppable = CollisionArgs['droppableContainers'][number]

/** The class of a board's `DragOverlay`: the picture under the pointer covers nothing. */
export const DRAG_PICTURE = 'board-drag-picture'

/** A message is gone in seconds, so a drop goes past it too. */
const SEEN_THROUGH = `.${DRAG_PICTURE}, [data-rht-toaster]`

/**
 * The two places that take a drop, the cabins and the list of people to place floating over them, and the side panel,
 * which takes none. The weekend board draws its list and its panels inside its own wrapper, so the nearest one counts.
 */
const SURFACE = '[data-board-wrapper], [data-floating-badge], [data-panel]'

/** The element on top at a point of the window; undefined outside it. */
function topAt(x: number, y: number): Element | undefined {
  return document.elementsFromPoint(x, y).find((el) => el.closest(SEEN_THROUGH) === null)
}

/**
 * Whether a drop where `top` is on top can reach this droppable: it is on the same surface, or `top` is the page
 * around the boards. It never asks for the droppable's own card: camper cards slide aside during a drag, away from
 * the box dnd-kit measured, and the drop target would flicker.
 */
function reaches(top: Element | undefined, { node }: Droppable): boolean {
  const el = node.current
  if (top === undefined || el === null) return true
  const surface = top.closest(SURFACE)
  return surface === null ? top.contains(el) : surface === el.closest(SURFACE)
}

/** The droppables under the pointer that are in view there. */
export function pointerWithinVisible(args: CollisionArgs): Collisions {
  const pointer = args.pointerCoordinates
  if (pointer === null) return []
  const top = topAt(pointer.x, pointer.y)
  return pointerWithin({
    ...args,
    droppableContainers: args.droppableContainers.filter((d) => reaches(top, d)),
  })
}

/**
 * The droppables that the dragged card is over, for a pointer in the gap between two cabins. Nothing while the pointer
 * is on something that covers the board, and no droppable that is covered where the card is over it, except `heldId`: the
 * weekend cabin the pointer was just inside, so staff saw it there.
 */
export function rectIntersectionVisible(
  args: CollisionArgs,
  heldId: string | null = null
): Collisions {
  const {
    pointerCoordinates: pointer,
    collisionRect: card,
    droppableContainers,
    droppableRects,
  } = args
  const under = pointer === null ? undefined : topAt(pointer.x, pointer.y)
  if (!droppableContainers.some((d) => reaches(under, d))) return []
  return rectIntersection({
    ...args,
    droppableContainers: droppableContainers.filter((d) => {
      if (String(d.id) === heldId) return true
      const rect = droppableRects.get(d.id)
      if (rect === undefined) return false
      const left = Math.max(rect.left, card.left)
      const right = Math.min(rect.left + rect.width, card.left + card.width)
      const top = Math.max(rect.top, card.top)
      const bottom = Math.min(rect.top + rect.height, card.top + card.height)
      if (left >= right || top >= bottom) return false
      return reaches(topAt((left + right) / 2, (top + bottom) / 2), d)
    }),
  })
}
