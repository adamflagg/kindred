/**
 * Analytics › Today: the cells Session fill and By program length share, so the two tables read as one.
 */
import type { ReactNode } from 'react'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { FillMeter } from '../../../kit/charts/Bars'
import { COLUMN_APART, TABLE_LOOK, noLines } from '../../../kit/tableLooks'
import { KIT_SMALL } from '../../../kit/tokens'
import type { ApiTodayPriorPart } from '../../../types/api-types'
import type { DeltaKind } from '../../../utils/deltaTokens'
import { formatCount } from '../../../utils/numberFormat'
import { Change } from './todayParts'
import { fillPct, type FillBasis } from './todayModel'

/** Session fill's two files draw one table: figures without lines (owner, 2027-01-01, 465). */
const LOOK = noLines(TABLE_LOOK.figures)
/** The words across Max, Fill and % start where the bars start: past Max's 52px and the bar's own 24. */
const AT_THE_BARS = 'pl-[76px]'
/** A line of small words across the figures it stands for; a long one wraps, so no session's name is cut. */
export const SMALL = `${LOOK.tdWrap} text-muted-foreground text-xs`

/** The words under or in place of a comparison: the number cell never wraps, these do. */
export const SPLIT_LINE = `${KIT_SMALL} block font-normal whitespace-normal`

/** The kit meter (Meter's track): forest to the fill, amber stripes past 100% of the Max. */
export function FillBar({
  enrolled,
  of,
  basis,
}: {
  enrolled: number
  of: number | null
  basis: FillBasis
}) {
  const filled = of ? (enrolled / of) * 100 : null
  return (
    <FillMeter
      pct={filled}
      over={filled !== null && basis === 'max' && filled > 100 ? filled - 100 : 0}
      testId="fill-meter"
    />
  )
}

/** Max or Goal, the meter and the percent; or, across the three, why there is none (with no hover needed). */
export function BasisCells({
  enrolled,
  of,
  basis,
  gap,
  total = false,
}: {
  enrolled: number
  of: number | null
  basis: FillBasis
  gap: string | null
  /** In the total row. */
  total?: boolean
}) {
  if (gap !== null) {
    return (
      <td
        colSpan={3}
        className={`${total ? `${LOOK.totalCell} text-muted-foreground text-xs` : SMALL} ${AT_THE_BARS}`}
      >
        {gap}
      </td>
    )
  }
  return (
    <>
      <td className={total ? LOOK.totalNum : LOOK.tdNum}>{formatCount(of)}</td>
      <td className={`${total ? LOOK.totalCell : LOOK.td} ${COLUMN_APART}`}>
        <FillBar enrolled={enrolled} of={of} basis={basis} />
      </td>
      {/* 4px at its left: a full session's 100% is 2px too wide for the column otherwise, and would be cut */}
      <td className={`${total ? LOOK.totalNum : LOOK.tdNum} pl-1`}>{fillPct(enrolled, of)}</td>
    </>
  )
}

/** "▲ 5 · 104", last year's figure dotted when several sessions make it up. */
export function SameDay({
  now,
  prior,
  parts,
  data,
  line,
  kind,
  children,
}: {
  now: number | null
  prior: number | null
  parts: readonly ApiTodayPriorPart[] | null
  data: { year: number; prior_year: number }
  /** Small words on a line of their own. */
  line?: string | null
  /** `neutral`: no colour, on a grey row. */
  kind?: DeltaKind
  children?: ReactNode
}) {
  return (
    <>
      <Change now={now} prior={prior} {...(kind && { kind })} />
      {prior != null && (
        <span className="text-muted-foreground font-normal">
          {' · '}
          <FoldedFigure parts={parts} year={data.year} priorYear={data.prior_year}>
            {formatCount(prior)}
          </FoldedFigure>
        </span>
      )}
      {children}
      {line && <span className={SPLIT_LINE}>{line}</span>}
    </>
  )
}
