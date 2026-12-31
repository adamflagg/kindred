/** The lines that name what a prior figure is made of, under By Session and the pace card: never on hover. */
import type { OneOrMore } from '../../utils/analyticsPick'
import { AddedInLine, type AddedInRow } from '../metrics/AddedInLine'
import { namedCount, type NamedCount } from '../metrics/namedCount'
import { lengthsInWords } from '../../utils/noProgramIn'
import { lengthNotRunLine } from '../../utils/samePointUnavailable'
import type { VelocityResponse } from '../../types/velocity'
import { sessionsOfLength } from './addedIn'
import type { PriorAt } from './addedIn'
import type { VelocityCount } from './velocityCompare'

const LINE = 'text-muted-foreground text-xs'

/** With a length picked: which of the prior year's sessions its total counts, or that it ran none (`notRun`). */
export function LengthLine({
  duration,
  priorYear,
  sessions,
  notRun,
  othersNotRun = [],
}: {
  duration: OneOrMore<string>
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
        ` ${String(priorYear)}’s ${lengthsInWords(duration)} sessions: ${sessions.map(namedCount).join(', ')}.`}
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
  duration: OneOrMore<string> | undefined
  addedIn: readonly AddedInRow[]
  count: VelocityCount
  at: PriorAt
}) {
  if (comparisonYear == null) return null
  if (!duration) return <AddedInLine rows={addedIn} year={data.year} priorYear={comparisonYear} />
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
