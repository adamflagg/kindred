/**
 * Analytics › Today: the cells Session fill and By program length share, so the two tables read as one.
 */
import type { ReactNode } from 'react'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { FillMeter } from '../../../kit/charts/Bars'
import { TD_NUMBER } from '../../../kit/reportStyles'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { KIT_SMALL } from '../../../kit/tokens'
import type { ApiTodayPriorPart } from '../../../types/api-types'
import { formatCount } from '../../../utils/numberFormat'
import { Change } from './todayParts'
import type { FillBasis } from './todayModel'

const LOOK = TABLE_LOOK.reportMid

/** The words under or in place of a comparison: the number cell never wraps, these do. */
export const SPLIT_LINE = `${KIT_SMALL} block font-normal whitespace-normal`

/** The kit meter (Meter's track): forest to the fill, amber stripes past 100% on the bunk plan. */
function Meter({ enrolled, of, basis }: { enrolled: number; of: number | null; basis: FillBasis }) {
  const filled = of ? (enrolled / of) * 100 : null
  return (
    <FillMeter
      pct={filled}
      over={filled !== null && basis === 'plan' && filled > 100 ? filled - 100 : 0}
      testId="fill-meter"
    />
  )
}

const pct = (enrolled: number, of: number | null) =>
  of ? `${String(Math.round((enrolled / of) * 100))}%` : '—'

/** Beds or Goal, the meter and the percent; or, across the three, why there is none (with no hover needed). */
export function BasisCells({
  enrolled,
  of,
  basis,
  gap,
}: {
  enrolled: number
  of: number | null
  basis: FillBasis
  gap: string | null
}) {
  if (gap !== null) {
    return (
      <td colSpan={3} className={LOOK.tdMuted}>
        {gap}
      </td>
    )
  }
  return (
    <>
      <td className={TD_NUMBER}>{formatCount(of)}</td>
      <td className={LOOK.td}>
        <Meter enrolled={enrolled} of={of} basis={basis} />
      </td>
      <td className={TD_NUMBER}>{pct(enrolled, of)}</td>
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
  children,
}: {
  now: number
  prior: number | null
  parts: readonly ApiTodayPriorPart[] | null
  data: { year: number; prior_year: number }
  /** Small words on a line of their own. */
  line?: string | null
  children?: ReactNode
}) {
  return (
    <>
      <Change now={now} prior={prior} />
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
