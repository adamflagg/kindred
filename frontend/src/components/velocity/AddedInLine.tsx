/** The lines that name what a prior figure is made of, under By Session, the pace card and the cards: never on hover. */
import { Fragment } from 'react'
import { foldName } from '../metrics/foldedLine'
import { formatCount } from '../../utils/numberFormat'
import { lengthNotRunLine } from '../../utils/samePointUnavailable'
import type { VelocityResponse } from '../../types/velocity'
import { sessionsOfLength } from './addedIn'
import type { AddedInRow, NamedCount, PriorAt } from './addedIn'
import type { VelocityCount } from './velocityCompare'

const LINE = 'text-muted-foreground text-xs'

const named = (session: NamedCount) => `${foldName(session.name)} (${formatCount(session.prior)})`

function listed(items: readonly string[]): string {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${String(items.at(-1))}`
}

/** "Added in, as Today does: **Session 2** includes 2025’s 2a (14) and Starter Camp 2 (10)." */
export function AddedInLine({
  rows,
  priorYear,
  className = 'mt-2',
}: {
  rows: readonly AddedInRow[]
  priorYear: number
  className?: string
}) {
  if (rows.length === 0) return null
  return (
    <p className={`${LINE} ${className}`}>
      Added in, as Today does:{' '}
      {rows.map((row, i) => (
        <Fragment key={row.cmId}>
          {i > 0 && ' · '}
          <b className="text-foreground font-medium">{row.name}</b>
          {` includes ${String(priorYear)}’s ${listed(row.added.map(named))}`}
        </Fragment>
      ))}
      .
    </p>
  )
}

/** With a length picked: which of the prior year's sessions its total counts, or that it ran none (`notRun`). */
export function LengthLine({
  duration,
  priorYear,
  sessions,
  notRun,
  othersNotRun = [],
}: {
  duration: string
  priorYear: number
  sessions: readonly NamedCount[]
  notRun: string | null
  /** The other compared years that ran none, so their line is missing from the chart. */
  othersNotRun?: readonly string[]
}) {
  if (notRun) return <p className={`${LINE} mt-2`}>{[notRun, ...othersNotRun].join('. ')}.</p>
  return (
    <p className={`${LINE} mt-2`}>
      A session can change length from one year to the next, so only the total compares.
      {sessions.length > 0 &&
        ` ${String(priorYear)}’s ${duration} sessions: ${sessions.map(named).join(', ')}.`}
      {othersNotRun.map((line) => ` ${line}.`)}
    </p>
  )
}

/** The line under By Session: what was added in or, with a length picked, what the prior total is made of. */
export function ComparedWithLine({
  data,
  comparisonYear,
  duration,
  addedIn,
  count,
  at,
}: {
  data: VelocityResponse
  comparisonYear: number | null
  duration: string | undefined
  addedIn: readonly AddedInRow[]
  count: VelocityCount
  at: PriorAt
}) {
  if (comparisonYear == null) return null
  if (!duration) return <AddedInLine rows={addedIn} priorYear={comparisonYear} />
  return (
    <LengthLine
      duration={duration}
      priorYear={comparisonYear}
      sessions={sessionsOfLength(
        data.prior_year_session_summaries.filter((s) => s.year === comparisonYear),
        count,
        at
      )}
      notRun={lengthNotRunLine(duration, {
        primary: data,
        compare: data.prior_years.find((py) => py.year === comparisonYear),
      })}
      othersNotRun={data.prior_years.flatMap((py) =>
        py.year === comparisonYear ? [] : (lengthNotRunLine(duration, { primary: py }) ?? [])
      )}
    />
  )
}
