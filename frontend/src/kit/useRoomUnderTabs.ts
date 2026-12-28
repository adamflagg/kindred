import { useLayoutEffect, useState } from 'react'
import { placeInPage } from './heldTabs'

/** `bottom-14`, where the corner list stands, and a gap under the row. */
const UNDER_LIST = 56
const GAP = 8
/** What the list needs for its head, its filters and a few rows. In a window lower than this it covers the row again. */
const LEAST = 280

function roomUnderTabs(): number | null {
  const row = document.querySelector<HTMLElement>('[data-tab-row]')
  if (row === null) return null
  const rowEnd = placeInPage(row) + row.getBoundingClientRect().height
  return Math.max(LEAST, Math.floor(window.innerHeight - UNDER_LIST - rowEnd - GAP))
}

/**
 * How tall the open corner list (`FloatingQueueBadge`) can be without covering the page's row of tabs and figures, whose
 * amber words also close it. Measured with the page at its top, where the row is lowest, so that the list keeps its
 * height while the page scrolls. Null while it is closed, and on a page with no such row. `drawn` is what the page draws:
 * a change of it can give the figures a second line.
 */
export function useRoomUnderTabs(open: boolean, drawn: unknown): number | null {
  const [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!open) return undefined
    const measure = () => {
      setRoom(roomUnderTabs())
    }
    measure()
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
    }
  }, [open, drawn])
  return open ? room : null
}
