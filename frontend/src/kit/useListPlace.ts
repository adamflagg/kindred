import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { atFullSize } from './fullSize'
import { listPlace } from './listPlace'
import { pageWidth } from './pageWidth'

const EDGE = 8
const GAP = 4

/** Where a list that `useListPlace` places starts out, for the moment before it is measured. */
export const LIST_START = { top: 0, left: 0 } as const

/** The list as tall as it wants to be. The rows inside it stay where they were scrolled to. */
function wanted(list: HTMLElement): { width: number; height: number } {
  const scrolled = Array.from(list.querySelectorAll('*'), (box) => ({ box, at: box.scrollTop }))
  list.style.maxHeight = ''
  const size = atFullSize(list, ({ offsetWidth, offsetHeight }) => ({
    width: offsetWidth,
    height: offsetHeight,
  }))
  for (const { box, at } of scrolled) if (at > 0) box.scrollTop = at
  return size
}

/**
 * Places a `fixed` list by the button that opens it, by the rules of `listPlace`: under it, over it where there is more
 * room, never past the edge of the window. The list has to let its rows scroll (`flex flex-col`, the rows
 * `overflow-y-auto`) for a window too low for all of it. It stays on its side while staff type and rows drop out.
 * Says whether that is over the button.
 */
export function useListPlace(
  open: boolean,
  button: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  /** Room to keep from its left edge to the window's right one, when that is not its own width. */
  width?: number
): boolean {
  const [above, setAbove] = useState(false)
  const size = useRef({ width: 0, height: 0 })
  const place = useRef(() => {
    const box = list.current
    const at = button.current?.getBoundingClientRect()
    if (!box || !at) return
    const page = { top: 0, left: 0, bottom: window.innerHeight, right: pageWidth() }
    const { above: over, maxHeight } = listPlace(at, size.current, page)
    box.style.top = over ? 'auto' : `${String(at.bottom + GAP)}px`
    box.style.bottom = over ? `${String(page.bottom - at.top + GAP)}px` : 'auto'
    box.style.left = `${String(Math.max(EDGE, Math.min(at.left, page.right - size.current.width - EDGE)))}px`
    box.style.maxHeight = maxHeight === null ? '' : `${String(maxHeight)}px`
    setAbove(over)
  })

  // After every render, before the paint: what the list holds changes while it loads and while staff type.
  useLayoutEffect(() => {
    if (!open || !list.current) {
      size.current = { width: 0, height: 0 }
      return
    }
    const now = wanted(list.current)
    size.current = {
      width: width ?? now.width,
      height: Math.max(size.current.height, now.height),
    }
    place.current()
  })

  useEffect(() => {
    if (!open) return
    const follow = () => place.current()
    // Capture: the box that scrolls is often one inside the page.
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    return () => {
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
    }
  }, [open])

  return above
}
