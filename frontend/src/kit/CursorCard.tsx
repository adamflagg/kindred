import { useMemo, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { ChartTooltipCard } from './charts/ChartTooltipCard'

export interface CursorCardProps {
  isVisible: boolean
  position: { x: number; y: number }
  /** The box the viewport clamp assumes, px: waitlist 240×180, bunk cell 220×120. */
  estimate: { width: number; height: number }
  /** Gap from the cursor before any flip: waitlist 10, bunk cell 0. */
  cursorGap: number
  /** Bunk cell repeats `position: 'fixed'` inline; kept so its DOM is unchanged. */
  inlineFixed?: boolean
  'data-tooltip'?: string
  children: ReactNode
}

/** The card that follows the cursor, portalled to the body, with its own viewport clamp. */
export function CursorCard({
  isVisible,
  position,
  estimate,
  cursorGap,
  inlineFixed,
  'data-tooltip': tooltip,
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

    if (left + tooltipWidth > window.innerWidth) {
      left = position.x - tooltipWidth - padding
    }
    if (top + tooltipHeight > window.innerHeight) {
      top = Math.max(padding, position.y - tooltipHeight - padding)
    }

    left = Math.max(padding, Math.min(left, window.innerWidth - tooltipWidth - padding))
    top = Math.max(padding, Math.min(top, window.innerHeight - tooltipHeight - padding))

    return { top, left }
    // The estimate and gap are fixed per call site; position and visibility are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position.x, position.y, isVisible])

  if (!isVisible) return null

  return createPortal(
    <ChartTooltipCard
      variant="cursor"
      {...(tooltip !== undefined ? { tooltip } : {})}
      style={{
        ...(inlineFixed ? { position: 'fixed' as const } : {}),
        top: `${tooltipPosition.top}px`,
        left: `${tooltipPosition.left}px`,
      }}
    >
      {children}
    </ChartTooltipCard>,
    document.body
  )
}
