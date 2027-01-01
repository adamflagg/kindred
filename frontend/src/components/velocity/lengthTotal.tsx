import type { OneOrMore } from '../../utils/analyticsPick'
import { formatCount, formatSignedCount } from '../../utils/numberFormat'
import { lengthRowName } from './addedIn'
import type { SessionColumnDef } from './SessionBreakdownTable'

/** The page's cards: this year so far, and the comparison year at the same point and at its end. */
interface CompareCards {
  current: number
  currentWeekNumber: number
  priorYear: number | null
  priorAtWeek: number | null
  priorFinal: number | null
  delta: number | null
}

/**
 * The first cell of By Session's total row with a session length picked. A length compares as one total, never session
 * by session (owner, 2026-12-22), so this row alone says how it stands against last year, by the cards' own figures.
 */
export function lengthTotal(
  duration: OneOrMore<string>,
  { current, currentWeekNumber, priorYear, priorAtWeek, priorFinal, delta }: CompareCards,
  ink: string
): Pick<SessionColumnDef, 'total'> {
  const name = lengthRowName(duration)
  return {
    total: {
      value: name,
      cell: (
        <>
          <span className="block">{name}</span>
          {priorAtWeek != null && delta != null && (
            <span className="text-muted-foreground block text-xs font-normal tabular-nums">
              {`${formatCount(current)} vs ${formatCount(priorAtWeek)} in ${String(priorYear)} at Wk ${String(currentWeekNumber)} · `}
              <span className={ink}>{formatSignedCount(delta)}</span>
              {` · ${String(priorYear)} Final ${formatCount(priorFinal)}`}
            </span>
          )}
        </>
      ),
    },
  }
}

/**
 * The same comparison for the copy and the CSV, under the headers a session's own comparison has: on the page it is
 * the total row's first cell.
 */
export function lengthExport({
  currentWeekNumber,
  priorYear,
  priorAtWeek,
  priorFinal,
  delta,
}: Omit<CompareCards, 'current'>): SessionColumnDef[] {
  if (priorYear == null) return []
  const column = (header: string, value: number | null): SessionColumnDef => ({
    header,
    accessor: () => null,
    exportOnly: true,
    total: { cell: null, value },
  })
  return [
    column(`${String(priorYear)} (Wk ${String(currentWeekNumber)})`, priorAtWeek),
    column(`${String(priorYear)} Final`, priorFinal),
    column(`vs ${String(priorYear)}`, delta),
  ]
}
