import { pageWidth } from './pageWidth'

/** What the list keeps free between itself and the edge it stops at. */
const EDGE = 8
/** The gap the list's own class leaves under the button (`top-[calc(100%+4px)]`). */
const GAP = 4
/** Four rows: a list gets no lower than this, however little room there is. */
const LEAST = 104

interface Room {
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}

/**
 * Where a picker's list goes, as the browser's own dropdown would put it: under the button, unless it would run past
 * the bottom and there is more room above, enough for four rows. On a side too low for all of it, it scrolls inside. It runs from the
 * button's left edge (`fromRight`: its right one), unless it would lose its end there and not at the other.
 */
export function listPlace(
  button: Room,
  list: { readonly width: number; readonly height: number },
  room: Room,
  fromRight = false
): { above: boolean; fromRight: boolean; maxHeight: number | null } {
  const under = room.bottom - button.bottom - GAP - EDGE
  const over = button.top - room.top - GAP - EDGE
  const above = list.height > under && over > under && over >= LEAST
  const height = above ? over : under
  const fitsFromLeft = button.left + list.width <= room.right - EDGE
  const fitsFromRight = button.right - list.width >= room.left + EDGE
  return {
    above,
    fromRight: fromRight ? fitsFromRight || !fitsFromLeft : !fitsFromLeft && fitsFromRight,
    maxHeight: list.height > height ? Math.max(LEAST, Math.floor(height)) : null,
  }
}

/** The part of the window a list can be seen in: every box around it that scrolls or cuts takes its share. */
function roomAround(element: HTMLElement): Room {
  const room = { top: 0, bottom: window.innerHeight, left: 0, right: pageWidth() }
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
    const { overflowX, overflowY, position } = getComputedStyle(box)
    const cutsAcross = overflowX !== 'visible' && overflowX !== ''
    const cutsDown = overflowY !== 'visible' && overflowY !== ''
    if (cutsAcross || cutsDown) {
      const edge = box.getBoundingClientRect()
      if (cutsDown) {
        room.top = Math.max(room.top, edge.top)
        room.bottom = Math.min(room.bottom, edge.bottom)
      }
      if (cutsAcross) {
        room.left = Math.max(room.left, edge.left)
        room.right = Math.min(room.right, edge.right)
      }
    }
    // Nothing outside a fixed box cuts what is in it.
    if (position === 'fixed') break
  }
  return room
}

/** The ref of a list that stands `absolute` beside its button in one box: puts it where it can be read, before the paint. */
export function placeList(list: HTMLElement | null): void {
  const wrap = list?.parentElement
  if (!list || !wrap) return
  const asked = list.classList.contains('right-0')
  const place = listPlace(
    wrap.getBoundingClientRect(),
    { width: list.offsetWidth, height: list.offsetHeight },
    roomAround(wrap),
    asked
  )
  if (place.above) {
    list.style.top = 'auto'
    list.style.bottom = `calc(100% + ${String(GAP)}px)`
  }
  if (place.fromRight !== asked) {
    list.style.left = place.fromRight ? 'auto' : '0px'
    list.style.right = place.fromRight ? '0px' : 'auto'
  }
  if (place.maxHeight !== null) list.style.maxHeight = `${String(place.maxHeight)}px`
}
