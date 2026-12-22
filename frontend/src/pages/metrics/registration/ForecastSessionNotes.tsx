/**
 * The notes under Forecast's session table, only the ones its figures need: what each dotted figure adds, that
 * all-gender cabins count in their session, whose goal is missing, and what the total counts that no session does.
 */
import { Fragment, type ReactNode } from 'react'
import type {
  ForecastOutsideRow,
  ForecastPickedLength,
  SessionForecast,
} from '../../../types/forecast'
import type { ApiTodayLengthComparison, ApiTodayPriorPart } from '../../../types/api-types'
import { formatCount } from '../../../utils/numberFormat'
import { sessionName } from '../../../utils/sessionName'
import { noProgramWords } from '../today/todayModel'
import { Figure, ForecastNotes, Term, type ForecastRead } from './forecastParts'
import { outsideLabel, type SectionInView } from './forecastRows'

const short = (name: string) => sessionName(name, undefined, 'short')

/** Items in a row, each kept whole when the line wraps. */
function joined(items: readonly ReactNode[], by: string): ReactNode {
  return items.map((item, i) => (
    <Fragment key={i}>
      {i > 0 && by}
      <span className="whitespace-nowrap">{item}</span>
    </Fragment>
  ))
}

const counted = (parts: readonly ApiTodayPriorPart[]) =>
  joined(
    parts.map((p) => (
      <>
        {short(p.name)} <Figure>{formatCount(p.prior)}</Figure>
      </>
    )),
    ' · '
  )

/** "Session 2 130 = Session 2 70 + Session 2a 40": a dotted figure's own breakdown; a negative line takes repeats off. */
const sum = (name: string, figure: number, parts: readonly ApiTodayPriorPart[]) => (
  <>
    {short(name)} <Figure>{formatCount(figure)}</Figure> ={' '}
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

function dottedNotes(rows: readonly SessionForecast[], year: number) {
  const lines = SEASONS.flatMap(([back, figure, parts]) => {
    const dotted = rows.flatMap((r) => {
      const [n, p] = [r[figure], r[parts]]
      return n !== null && p ? [sum(r.session_name, n, p)] : []
    })
    return dotted.length
      ? [
          {
            key: `dotted-${String(back)}`,
            text: (
              <>
                {String(year - back)}: {joined(dotted, '; ')}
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

function cabinNote(section: SectionInView, showPrior: boolean) {
  const gone = showPrior
    ? section.groups.flatMap(({ session: s }) =>
        s.prior_cabins_not_offered && s.prior_year_count !== null
          ? [{ name: short(s.session_name), of: s.prior_year_count, n: s.prior_cabins_not_offered }]
          : []
      )
    : []
  if (!gone.length && !section.groups.some((g) => g.cabins.length)) return []
  return [{ key: 'cabins', gone }]
}

function goalNote(session: string, missing: readonly string[]): string {
  const blank = `${short(session)}'s goal is blank until`
  if (missing.includes(session))
    return `${blank} it has one of its own, not only its all-gender cabins.`
  return `${blank} ${missing.map(short).join(' and ')} ${missing.length === 1 ? 'has' : 'have'} one too.`
}

const outsideNote = (row: ForecastOutsideRow, section: SectionInView, year: number): ReactNode => {
  const label = outsideLabel(row.kind, year)
  if (row.kind === 'repeats')
    return (
      <>
        <Term>{label}</Term>: a camper who held two linked sessions counts once on their row and
        twice in {section.label}.
      </>
    )
  const years = SEASONS.flatMap(([back, , parts]) => {
    const named = row[parts]
    return named?.length
      ? [
          <>
            {counted(named)} ({String(year - back)})
          </>,
        ]
      : []
  })
  return (
    <>
      <Term>{label}</Term> counts in {section.label} but in no session:{' '}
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

/** With a length picked, the sessions each earlier season's total counts: a session can change length. */
function lengthNotes(picked: ForecastPickedLength, year: number, duration: string | undefined) {
  const line = (c: ApiTodayLengthComparison, back: number): ReactNode => {
    const none = noProgramWords(c, duration)
    return none ? (
      `${none}.`
    ) : (
      <>
        {String(year - back)} counted: {counted(c.counted)}
      </>
    )
  }
  return [
    {
      key: 'why',
      text: 'A session can change length from one year to the next, so only the total compares.',
    },
    { key: 'prior', text: line(picked.prior, 1) },
    ...(picked.prior.missing_year === year
      ? []
      : [{ key: 'two-year', text: line(picked.two_year, 2) }]),
  ]
}

export function ForecastSessionNotes({
  section,
  read,
  picked,
  duration,
}: {
  section: SectionInView
  read: ForecastRead
  /** With a length picked. */
  picked: ForecastPickedLength | null
  duration: string | undefined
}) {
  const { year, showPrior } = read
  const rows = section.groups.map((g) => g.session)
  const notes = [
    ...(showPrior && picked ? lengthNotes(picked, year, duration) : []),
    ...(showPrior && !picked ? dottedNotes(rows, year) : []),
    ...cabinNote(section, showPrior && !picked).map(({ key, gone }) => ({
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
              text: goalNote(r.session_name, r.goal_missing),
            },
          ]
        : []
    ),
    ...section.outside.map((row) => ({ key: row.kind, text: outsideNote(row, section, year) })),
  ]
  return <ForecastNotes testId="forecast-session-notes" notes={notes} />
}
