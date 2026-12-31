/**
 * BunkCellTooltip - Portal-based tooltip for heatmap cells.
 *
 * Shows retention stats (returned/base count) and optionally staff
 * assigned to the bunk. Rendered via createPortal to document.body
 * to avoid clipping from overflow-x-auto on the heatmap table container.
 */
import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { BunkStaffInfo } from '../../hooks/useBunkStaff'
import { formatCount, formatRate } from '../../utils/numberFormat'
import { atFullSize } from '../../kit/fullSize'
import { pageWidth } from '../../kit/pageWidth'
import { RetiredMark } from '../../kit/RetiredMark'
import { ChartTooltipCard } from '../../kit/charts/ChartTooltipCard'

interface RetentionInfo {
  returnedCount: number
  baseCount: number
  rate: number
}

interface BunkCellTooltipProps {
  bunkName: string
  retention: RetentionInfo
  staff?: BunkStaffInfo[] | undefined
  staffLabel?: string
  isVisible: boolean
  position: { x: number; y: number }
}

/** Kept free between the box and the window's edge, and the pointer when it stands above or left of it. */
const EDGE = 10

export function BunkCellTooltip({
  bunkName,
  retention,
  staff,
  staffLabel = 'Staff',
  isVisible,
  position,
}: BunkCellTooltipProps) {
  const card = useRef<HTMLDivElement>(null)

  // Placed before it is painted, by its own size: a cabin with many counselors makes a tall box.
  useLayoutEffect(() => {
    const box = card.current
    if (!box) return
    const [width, height] = atFullSize(box, (el) => [el.offsetWidth, el.offsetHeight] as const)
    const place = (at: number, size: number, room: number) =>
      Math.max(EDGE, Math.min(at + size > room ? at - size - EDGE : at, room - size - EDGE))
    box.style.left = `${place(position.x, width, pageWidth())}px`
    box.style.top = `${place(position.y, height, window.innerHeight)}px`
  }, [position.x, position.y, isVisible, bunkName, staff])

  if (!isVisible) return null

  return createPortal(
    <ChartTooltipCard
      variant="cursor"
      tooltip="bunk-cell"
      ref={card}
      style={{ position: 'fixed', top: '0px', left: '0px' }}
    >
      <h4 className="text-foreground mb-1 text-sm font-semibold">{bunkName}</h4>
      <p className="text-muted-foreground text-xs">
        {formatCount(retention.returnedCount)} of {formatCount(retention.baseCount)} returned (
        {formatRate(retention.rate)})
      </p>
      {staff && staff.length > 0 && (
        <>
          <hr className="border-border my-1.5" />
          <p className="text-muted-foreground mb-0.5 text-[10px] font-medium tracking-wide uppercase">
            {staffLabel}
          </p>
          <ul className="space-y-0.5">
            {staff.map((s) => {
              const isNonActive = s.status && s.status !== 'active'
              return (
                <li key={s.personId} className="text-muted-foreground text-xs">
                  {isNonActive ? (
                    <>
                      <span className="line-through">{s.name}</span>{' '}
                      <span className="text-muted-foreground/60 text-[10px]">({s.status})</span>
                    </>
                  ) : (
                    s.name
                  )}
                  {/* OD-08: a counselor CampMinder no longer returns stays listed, marked. */}
                  {s.retiredAt !== undefined && (
                    <>
                      {' '}
                      <RetiredMark retiredAt={s.retiredAt} />
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </ChartTooltipCard>,
    document.body
  )
}
