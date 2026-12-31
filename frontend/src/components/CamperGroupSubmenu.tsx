import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { MenuPanel } from '../kit/MenuPanel'
import { pageWidth } from '../kit/pageWidth'

/** Room kept to the edges of the window, px. */
const EDGE = 8
/** `ml-1` and `mr-1` of the panel. */
const GAP = 4

interface Place {
  align: 'left' | 'right'
  /** From the top of the row, px. */
  top: number
  origin: 'top' | 'bottom'
}

/**
 * The group list beside the "Add to Group" row (its parent element) of the camper's right-click menu. To the right of
 * it, or to the left when the page ends first; tops in line, or bottoms low in the window. Placed before it is painted.
 */
export function CamperGroupSubmenu({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<Place>({ align: 'left', top: 0, origin: 'top' })

  useLayoutEffect(() => {
    const measure = () => {
      const row = panel.current?.parentElement?.getBoundingClientRect()
      if (!panel.current || !row) return
      // Not its rect: the opening animation scales that.
      const { offsetWidth: width, offsetHeight: height } = panel.current
      const fitsRight = row.right + GAP + width <= pageWidth() - EDGE
      const fitsLeft = row.left - GAP - width >= EDGE
      const fitsBelow = row.top + height <= window.innerHeight - EDGE
      const top = fitsBelow ? row.top : Math.max(EDGE, row.bottom - height)
      setPlace({
        align: fitsRight || !fitsLeft ? 'left' : 'right',
        top: top - row.top,
        origin: fitsBelow ? 'top' : 'bottom',
      })
    }
    measure()
  }, [children])

  return (
    <>
      {/* The gap is part of the row: a pointer that crosses it slowly must not leave the row and close the list. */}
      <div
        data-row-gap=""
        className={`absolute inset-y-0 w-1 ${place.align === 'left' ? 'left-full' : 'right-full'}`}
      />
      <MenuPanel
        ref={panel}
        variant="context-submenu"
        align={place.align}
        style={{
          transformOrigin: `${place.align} ${place.origin}`,
          top: place.top,
          maxHeight: `calc(100vh - ${String(2 * EDGE)}px)`,
          overflowY: 'auto',
        }}
      >
        {children}
      </MenuPanel>
    </>
  )
}
