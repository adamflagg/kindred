/**
 * BunkCellTooltip - Portal-based tooltip for heatmap cells.
 *
 * Shows retention stats (returned/base count) and optionally staff
 * assigned to the bunk. Rendered via createPortal to document.body
 * to avoid clipping from overflow-x-auto on the heatmap table container.
 */
import type { BunkStaffInfo } from '../../hooks/useBunkStaff'
import { formatCount, formatRate } from '../../utils/numberFormat'
import { RetiredMark } from '../../kit/RetiredMark'
import { CursorCard } from '../../kit/CursorCard'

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

export function BunkCellTooltip({
  bunkName,
  retention,
  staff,
  staffLabel = 'Staff',
  isVisible,
  position,
}: BunkCellTooltipProps) {
  if (!isVisible) return null

  return (
    <CursorCard
      isVisible={isVisible}
      position={position}
      estimate={{ width: 220, height: 120 }}
      cursorGap={0}
      inlineFixed
      data-tooltip="bunk-cell"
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
    </CursorCard>
  )
}
