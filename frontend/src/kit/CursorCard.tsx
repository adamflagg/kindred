import { useMemo, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { ChartTooltipCard } from './charts/ChartTooltipCard'
import { pageWidth } from './pageWidth'

export interface CursorCardProps {
  isVisible: boolean
  position: { x: number; y: number }
  /** The box the viewport clamp assumes, px: waitlist 240×180. */
  estimate: { width: number; height: number }
  /** Gap from the cursor before any flip: waitlist 10. */
  cursorGap: number
  children: ReactNode
}

/** The card that follows the cursor, portalled to the body, with its own viewport clamp. */
export function CursorCard({
  isVisible,
  position,
  estimate,
  cursorGap,
  children,
}: CursorCardProps): ReactElement | null {
  const tooltipPosition = useMemo(() => {
    if (!isVisible || position.x <= 0 || position.y <= 0) {
      return { top: 0, left: 0 }
    }

    const tooltipWidth = estimate.width
    const tooltipHeight = estimate.height
    const padding = 10

    let left = position.x + cursorGap
    let top = position.y + cursorGap

    if (left + tooltipWidth > pageWidth()) {
      left = position.x - tooltipWidth - padding
    }
    if (top + tooltipHeight > window.innerHeight) {
      top = Math.max(padding, position.y - tooltipHeight - padding)
    }

    left = Math.max(padding, Math.min(left, pageWidth() - tooltipWidth - padding))
    top = Math.max(padding, Math.min(top, window.innerHeight - tooltipHeight - padding))

    return { top, left }
    // The estimate and gap are fixed per call site; position and visibility are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position.x, position.y, isVisible])

  if (!isVisible) return null

  return createPortal(
    <ChartTooltipCard
      variant="cursor"
      style={{
        top: `${tooltipPosition.top}px`,
        left: `${tooltipPosition.left}px`,
      }}
    >
      {children}
    </ChartTooltipCard>,
    document.body
  )
}
