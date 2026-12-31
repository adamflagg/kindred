import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { ChartTooltipCard } from './charts/ChartTooltipCard'
import { atFullSize } from './fullSize'
import { pageWidth } from './pageWidth'

export interface CursorCardProps {
  isVisible: boolean
  position: { x: number; y: number }
  /** The width the viewport clamp assumes, px: waitlist 240. The height is the card's own. */
  width: number
  /** Gap from the cursor before any flip: waitlist 10. */
  cursorGap: number
  children: ReactNode
}

/** The card that follows the cursor, portalled to the body, with its own viewport clamp. */
export function CursorCard({
  isVisible,
  position,
  width,
  cursorGap,
  children,
}: CursorCardProps): ReactElement | null {
  const card = useRef<HTMLDivElement>(null)

  // Placed before it is painted, by its own height: a long waitlist makes a tall card.
  useLayoutEffect(() => {
    const box = card.current
    if (!box) return
    const padding = 10
    let left = 0
    let top = 0
    if (position.x > 0 && position.y > 0) {
      const height = atFullSize(box, (el) => el.offsetHeight)
      left = position.x + cursorGap
      top = position.y + cursorGap
      if (left + width > pageWidth()) left = position.x - width - padding
      if (top + height > window.innerHeight) top = position.y - height - padding
      left = Math.max(padding, Math.min(left, pageWidth() - width - padding))
      top = Math.max(padding, Math.min(top, window.innerHeight - height - padding))
    }
    box.style.top = `${top}px`
    box.style.left = `${left}px`
  }, [position.x, position.y, isVisible, width, cursorGap, children])

  if (!isVisible) return null

  return createPortal(
    <ChartTooltipCard variant="cursor" ref={card} style={{ top: '0px', left: '0px' }}>
      {children}
    </ChartTooltipCard>,
    document.body
  )
}
