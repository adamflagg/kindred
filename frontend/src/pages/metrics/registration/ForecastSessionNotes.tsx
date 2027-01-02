/**
 * The notes under Forecast's session table, only the ones its figures need: what each dotted figure adds, that
 * all-gender cabins count in their session, whose goal is missing, and what the total counts that no session does.
 */
import { Fragment, type ReactNode } from 'react'
import type { ForecastOutsideRow, SessionForecast } from '../../../types/forecast'
import type { ApiTodayPriorPart } from '../../../types/api-types'
import { formatCount } from '../../../utils/numberFormat'
import { isApart, notComparedNote } from '../../../utils/notCompared'
import { sessionName } from '../../../utils/sessionName'
import { fmtSigned } from './forecastFormat'
import { Figure, ForecastNotes, Joined, Term, type ForecastRead } from './forecastParts'
import {
  countsLessThanEnrolled,
  maxCountsLessThanEnrolled,
  outsideLabel,
  type SectionInView,
} from './forecastRows'

type Short = ReturnType<ForecastRead['short']>
const rowName = (r: SessionForecast, year: number) => sessionName(r.session_name, 'short', year)

const counted = (parts: ReadonlyArray<Pick<ApiTodayPriorPart, 'name' | 'prior'>>, short: Short) => (
  <Joined
    items={parts.map((p) => (
      <>
        {short(p.name)} <Figure>{formatCount(p.prior)}</Figure>
      </>
    ))}
    mark=" ·"
  />
)

/** "Session 2 130 = Session 2 70 + Session 2a 40": a dotted figure's own breakdown; a negative line takes repeats off. */
const sum = (
  row: SessionForecast,
  figure: number,
  parts: readonly ApiTodayPriorPart[],
  year: number,
  short: Short
) => (
  <>
    {rowName(row, year)} <Figure>{formatCount(figure)}</Figure> ={' '}
    {parts.map((p, i) => (
      <Fragment key={i}>
        {i > 0 && (p.prior < 0 ? ' − ' : ' + ')}
        {short(p.name)} <Figure>{formatCount(Math.abs(p.prior))}</Figure>
      </Fragment>
    ))}
  </>
)

type Prior = 'prior_year_count' | 'two_year_prior_count'
type Parts = 'prior_parts' | 'two_year_parts'
const SEASONS: ReadonlyArray<[number, Prior, Parts]> = [
  [1, 'prior_year_count', 'prior_parts'],
  [2, 'two_year_prior_count', 'two_year_parts'],
]

function dottedNotes(rows: readonly SessionForecast[], { year, short }: ForecastRead) {
  const lines = SEASONS.flatMap(([back, figure, parts]) => {
    const dotted = rows.flatMap((r) => {
      const [n, p] = [r[figure], r[parts]]
      return n !== null && p ? [sum(r, n, p, year, short(year - back))] : []
    })
    return dotted.length
      ? [
          {
            key: `dotted-${String(back)}`,
            text: (
              <>
                {String(year - back)}: <Joined items={dotted} mark=";" />
              </>
            ),
          },
        ]
      : []
  })
  if (lines.length === 0) return []
  const added = rows.some((r) =>
    [r.prior_parts, r.two_year_parts].some((p) => p?.some((x) => x.folded))
  )
  const text = (
    <>
      <Term>Dotted figures</Term>{' '}
      {added
        ? `add sessions with no match in ${String(year)} to the session whose dates contain them.`
        : 'add up more than one session.'}
    </>
  )
  return [{ key: 'dotted', text }, ...lines]
}

function cabinNote(section: SectionInView, showPrior: boolean, year: number) {
  const gone = showPrior
    ? section.groups.flatMap(({ session: s }) =>
        s.prior_cabins_not_offered && s.prior_year_count !== null
          ? [{ name: rowName(s, year), of: s.prior_year_count, n: s.prior_cabins_not_offered }]
          : []
      )
    : []
  if (!gone.length && !section.groups.some((g) => g.cabins.length)) return []
  return [{ key: 'cabins', gone }]
}

/**
 * What a total's Goal, % Goal, vs Budget and revenue count (Today's rule, owner 2026-12-22): only the sessions whose
 * goal is set, on both sides, so the total's % is not Enrolled over Goal. Null when every session is counted.
 */
export function GoalCountNote({
  total,
  rows,
  year,
}: {
  total: SessionForecast
  rows: readonly SessionForecast[]
  year: number
}) {
  return (
    <CountNote
      counts="Goal, % Goal, vs Budget and revenue count"
      set="goal"
      counted={total.goal_enrolled}
      enrolled={total.enrolled}
      year={year}
      left={rows.filter((r) => r.enrolled > 0 && !r.participant_goal)}
    />
  )
}

/** The same for the total's Max. */
export function MaxCountNote({
  total,
  rows,
  year,
}: {
  total: SessionForecast
  rows: readonly SessionForecast[]
  year: number
}) {
  return (
    <CountNote
      counts="Max counts"
      set="Max"
      counted={total.max_enrolled}
      enrolled={total.enrolled}
      year={year}
      left={rows.filter((r) => r.enrolled > 0 && r.max == null)}
    />
  )
}

function CountNote({
  counts,
  set,
  counted,
  enrolled,
  left,
  year,
}: {
  counts: string
  set: 'goal' | 'Max'
  counted: number | null | undefined
  enrolled: number
  left: readonly SessionForecast[]
  year: number
}) {
  if (counted == null) return null
  return (
    <>
      <Term>Total</Term>&apos;s {counts} only sessions whose {set} is set:{' '}
      <Figure>{formatCount(counted)}</Figure> of {formatCount(enrolled)} campers.
      {left.length > 0 && (
        <>
          {' '}
          Left out: <Joined items={leftOut(left, year)} mark=";" />.
        </>
      )}
    </>
  )
}

const leftOut = (rows: readonly SessionForecast[], year: number) =>
  rows.map((r) => (
    <>
      {rowName(r, year)} <Figure>{formatCount(r.enrolled)}</Figure>
    </>
  ))

function gapNote(
  figure: 'goal is blank' | 'Max is not set',
  session: SessionForecast,
  missing: readonly string[],
  { year, short }: ForecastRead
): string {
  const named = missing.filter((name) => name !== session.session_name)
  const cabins = named.map(short(year))
  const blank = `${rowName(session, year)}'s ${figure} until`
  if (cabins.length === missing.length)
    return `${blank} ${cabins.join(' and ')} ${cabins.length === 1 ? 'has' : 'have'} one too.`
  return cabins.length
    ? `${blank} it and ${cabins.join(' and ')} have one too.`
    : `${blank} it has one of its own, not only its all-gender cabins.`
}

const outsideNote = (
  row: ForecastOutsideRow,
  section: SectionInView,
  { year, short }: ForecastRead
): ReactNode => {
  const label = outsideLabel(row.kind, year)
  if (row.kind === 'repeats')
    return (
      <>
        <Term>{label}</Term>: a camper in two linked sessions is compared once on their row and
        counts twice in {section.totalLabel}.
      </>
    )
  const years = SEASONS.flatMap(([back, , parts]) => {
    const named = row[parts]
    return named?.length
      ? [
          <>
            {counted(named, short(year - back))} ({String(year - back)})
          </>,
        ]
      : []
  })
  return (
    <>
      <Term>{label}</Term> counts in {section.totalLabel} but in no session:{' '}
      {years.map((text, i) => (
        <Fragment key={i}>
          {i > 0 && '; '}
          {text}
        </Fragment>
      ))}
      .
    </>
  )
}

/** The total's change counts a session with no match, whose own row shows no change. */
function unmatchedNote(section: SectionInView, read: ForecastRead) {
  const change = section.withTotal ? section.total?.participants_vs_prior_year : null
  const alone = section.groups
    .map((g) => g.session)
    .filter(
      (s) =>
        s.enrolled > 0 &&
        s.prior_year_count === null &&
        !s.split_with?.length &&
        !isApart(read.notCompared[section.key], s)
    )
  if (change == null || !alone.length) return []
  const text = (
    <>
      {section.totalLabel}&apos;s {fmtSigned(change)} also counts sessions with no match in{' '}
      {String(read.year - 1)}:{' '}
      {counted(
        alone.map((s) => ({ name: s.session_name, prior: s.enrolled })),
        read.short(read.year)
      )}
      .
    </>
  )
  return [{ key: 'unmatched', text }]
}

export function ForecastSessionNotes({
  section,
  read,
}: {
  section: SectionInView
  read: ForecastRead
}) {
  const { year, showPrior } = read
  const rows = section.groups.map((g) => g.session)
  const apart = notComparedNote('forecast', showPrior ? read.notCompared[section.key] : null, {
    year,
    otherYear: year - 1,
  })
  const notes = [
    ...(apart
      ? [
          {
            key: 'not-compared',
            text: (
              <>
                <Term>{apart.label}</Term> {apart.text}
              </>
            ),
          },
        ]
      : []),
    ...(showPrior ? dottedNotes(rows, read) : []),
    ...cabinNote(section, showPrior, year).map(({ key, gone }) => ({
      key,
      text: (
        <>
          <Term>All-gender cabins</Term> count in their session{showPrior && ', this year and last'}
          .
          {gone.map((g) => (
            <Fragment key={g.name}>
              {' '}
              {g.name}&apos;s <Figure>{formatCount(g.of)}</Figure> includes {formatCount(g.n)}{' '}
              {g.n === 1 ? 'camper' : 'campers'} in all-gender cabins not offered in {String(year)}.
            </Fragment>
          ))}
        </>
      ),
    })),
    ...rows.flatMap((r) =>
      r.goal_missing?.length
        ? [
            {
              key: `goal-${String(r.session_cm_id)}`,
              text: gapNote('goal is blank', r, r.goal_missing, read),
            },
          ]
        : []
    ),
    ...rows.flatMap((r) =>
      r.max_missing?.length
        ? [
            {
              key: `max-${String(r.session_cm_id)}`,
              text: gapNote('Max is not set', r, r.max_missing, read),
            },
          ]
        : []
    ),
    ...(section.withTotal && section.total && countsLessThanEnrolled(section.total)
      ? [
          {
            key: 'goal-total',
            text: <GoalCountNote total={section.total} rows={rows} year={year} />,
          },
        ]
      : []),
    ...(section.withTotal && section.total && maxCountsLessThanEnrolled(section.total)
      ? [{ key: 'max-total', text: <MaxCountNote total={section.total} rows={rows} year={year} /> }]
      : []),
    ...section.outside.map((row) => ({ key: row.kind, text: outsideNote(row, section, read) })),
    ...(showPrior && !read.pairingUnread ? unmatchedNote(section, read) : []),
  ]
  return <ForecastNotes testId="forecast-session-notes" notes={notes} />
}
