/**
 * Forecast by program length (owner, 2026-12-22): every camp session counts under its own length, whatever its lineage,
 * beside every session of that length in the two seasons before. A length last year ran none of has no gain or loss, so
 * its sessions' own comparisons are said there instead. Its total is the session table's. A picked length is its row
 * alone, with no total.
 */
import type { ReactNode } from 'react'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { useTableSort } from '../../../hooks/useTableSort'
import { useWaiting } from '../../../kit/waiting'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import type {
  ForecastLengthRow,
  ForecastLengthSession,
  ForecastOwnComparison,
  ForecastResponse,
} from '../../../types/forecast'
import { countedWith } from '../../../utils/countedWith'
import { formatCount } from '../../../utils/numberFormat'
import { placesLeft } from '../../../utils/sessionMax'
import { sessionName } from '../../../utils/sessionName'
import type { SortValue } from '../../../utils/tableSort'
import {
  NO_FIGURE,
  deltaColor,
  fmt,
  fmtPct,
  fmtSigned,
  lengthWords,
  pctColor,
  vsPriorLabel,
} from './forecastFormat'
import {
  Figure,
  ForecastFrame,
  ForecastHeading,
  ForecastNotes,
  ForecastSortHead,
  Joined,
  NoMax,
  Term,
  type ForecastRead,
} from './forecastParts'
import { PRIOR_FIELDS, maxCountsLessThanEnrolled } from './forecastRows'

const LOOK = TABLE_LOOK.forecast
const MUTED = 'text-muted-foreground'
/** A row is as tall as its list of sessions; its figures stay on the first line. */
const TOP = 'align-top'

type LengthField =
  | 'length'
  | 'enrolled'
  | 'prior'
  | 'vsPrior'
  | 'twoYear'
  | 'goal'
  | 'pctGoal'
  | 'max'
  | 'placesLeft'
  | 'priorMax'

const short = (name: string) => sessionName(name, undefined, 'short')
const share = (campers: number | null | undefined, max: number | null | undefined) =>
  campers == null || !max ? null : Math.round((campers / max) * 100)
/** This year's percent of Max; the total's counts the campers of the sessions with a Max. */
const filled = (row: ForecastLengthRow) => share(row.max_enrolled ?? row.enrolled, row.max)

function sortValue(row: ForecastLengthRow, field: LengthField, at: number): SortValue {
  switch (field) {
    case 'length':
      return at
    case 'enrolled':
      return row.sessions.length ? row.enrolled : null
    case 'prior':
      return row.prior_year_count ?? null
    case 'vsPrior':
      return row.participants_vs_prior_year ?? null
    case 'twoYear':
      return row.two_year_prior_count ?? null
    case 'goal':
      return row.participant_goal ?? null
    case 'pctGoal':
      return row.pct_of_goal ?? null
    case 'max':
      return filled(row)
    case 'placesLeft':
      return row.places_left ?? null
    case 'priorMax':
      return share(row.prior_year_count, row.prior_max)
  }
}

function OfMax({ pct, max }: { pct: number | null; max: number | null | undefined }) {
  if (pct === null) return <NoMax />
  return (
    <>
      {String(pct)}% <span className={`${MUTED} text-xs font-normal`}>of {formatCount(max)}</span>
    </>
  )
}

/** A session's own comparison: "30 vs 50 in 2026's Session 4, −20 · it was 50% full". */
function OwnComparison({
  own,
  named,
  read,
}: {
  own: ForecastOwnComparison
  /** Several sessions share the length, so each says its name. */
  named: boolean
  read: ForecastRead
}) {
  const waiting = useWaiting()
  const name = short(own.session_name)
  const priorYear = String(read.year - 1)
  if (own.prior_year_count == null) {
    return own.split_with ? (
      <>
        {name} is {countedWith(own.split_with.map(short), own.split_length, read.picked)}
      </>
    ) : (
      <>
        {name} has no match in {priorYear}
      </>
    )
  }
  const change = own.enrolled - own.prior_year_count
  const full = share(own.prior_year_count, own.prior_max)
  return (
    <>
      {named && `${name} `}
      {formatCount(own.enrolled)}
      {own.split_with && ` with ${own.split_with.map(short).join(' and ')}`} vs{' '}
      {formatCount(own.prior_year_count)} in {priorYear}&apos;s{' '}
      {own.prior_sessions.map(short).join(' and ')},{' '}
      <span className={`font-medium ${deltaColor(change, waiting)}`}>{fmtSigned(change)}</span>
      {full !== null && <span className={MUTED}> · it was {String(full)}% full</span>}
    </>
  )
}

/** The sessions each season counts in this length, the season on screen first. */
function Counted({ row, read }: { row: ForecastLengthRow; read: ForecastRead }) {
  const line = (back: number, sessions: readonly ForecastLengthSession[], always: boolean) =>
    sessions.length || always ? (
      <div className={back ? MUTED : ''}>
        <span className={`${MUTED} tabular-nums`}>{String(read.year - back)}</span>{' '}
        {sessions.length ? (
          <Joined
            items={sessions.map((s) => (
              <>
                {short(s.name)} <Figure>{formatCount(s.count)}</Figure>
              </>
            ))}
            mark=" ·"
          />
        ) : back && !read.hasPriorDay ? (
          NO_FIGURE
        ) : (
          `no ${row.length ?? ''} program`
        )}
      </div>
    ) : null
  const own = read.showPrior && read.hasPriorDay ? (row.by_session ?? []) : []
  return (
    <>
      {line(0, row.sessions, true)}
      {read.showPrior && line(1, row.prior_sessions, true)}
      {read.showPrior && line(2, row.two_year_sessions, false)}
      {own.map((o, i) => (
        <div key={o.session_name}>
          {i === 0 && 'By session: '}
          <OwnComparison own={o} named={own.length > 1} read={read} />
        </div>
      ))}
    </>
  )
}

function LengthRow({
  row,
  read,
  showPriorMax,
}: {
  row: ForecastLengthRow
  read: ForecastRead
  showPriorMax: boolean
}) {
  const waiting = useWaiting()
  const total = row.length === null
  const num = `${LOOK.tdNum} ${TOP}`
  const strong = `${total ? LOOK.tdNum : LOOK.tdStrong} ${TOP}`
  const ran = total || row.sessions.length > 0
  const change = row.participants_vs_prior_year
  const oneSided = read.hasPriorDay && !total && (row.prior_year_count == null) !== !ran
  return (
    <tr className={total ? LOOK.totalRow : LOOK.row}>
      <td className={`${LOOK.td} align-top ${total ? '' : 'font-medium'}`}>
        {lengthWords(row.length)}
      </td>
      <td className="px-2 py-2 align-top text-xs leading-5">
        {!total && <Counted row={row} read={read} />}
      </td>
      <td className={strong}>{ran ? formatCount(row.enrolled) : NO_FIGURE}</td>
      {read.showPrior && (
        <>
          <td className={num}>{fmt(row.prior_year_count)}</td>
          <td className={`${num} ${change == null ? MUTED : deltaColor(change, waiting)}`}>
            {oneSided ? 'no match' : fmtSigned(change)}
          </td>
          <td className={num}>{fmt(row.two_year_prior_count)}</td>
        </>
      )}
      <td className={num}>{fmt(row.participant_goal)}</td>
      <td className={`${strong} ${pctColor(row.pct_of_goal)}`}>{fmtPct(row.pct_of_goal)}</td>
      <td className={num}>{ran ? <OfMax pct={filled(row)} max={row.max} /> : NO_FIGURE}</td>
      <td className={num}>{row.places_left == null ? NO_FIGURE : placesLeft(row.places_left)}</td>
      {showPriorMax && (
        <td className={num}>
          {row.prior_year_count == null ? (
            NO_FIGURE
          ) : (
            <OfMax pct={share(row.prior_year_count, row.prior_max)} max={row.prior_max} />
          )}
        </td>
      )}
    </tr>
  )
}

/** "−14, −107 and −104" */
function listed(items: readonly string[]): string {
  return items.length > 1
    ? `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`
    : items.join('')
}

/** How the lines make the total's change, when a line with no match is part of it and so shows none of its own. */
function totalNote(
  rows: readonly ForecastLengthRow[],
  total: ForecastLengthRow,
  year: number
): ReactNode {
  if (total.participants_vs_prior_year == null) return null
  const gains = rows.filter((r) => !r.prior_sessions.length && r.enrolled > 0)
  const losses = rows.filter((r) => !r.sessions.length && (r.prior_year_count ?? 0) > 0)
  if (!gains.length && !losses.length) return null
  const parts = [
    listed(
      rows.flatMap((r) =>
        r.participants_vs_prior_year == null ? [] : [fmtSigned(r.participants_vs_prior_year)]
      )
    ),
    ...gains.map((r) => `plus ${lengthWords(r.length)}' ${formatCount(r.enrolled)} with no match`),
    ...losses.map(
      (r) =>
        `less ${lengthWords(r.length)}' ${formatCount(r.prior_year_count)} that ${String(year)} doesn't run`
    ),
  ].filter(Boolean)
  return (
    <>
      <Term>At Camp</Term>: {parts.join(', ')}, make {fmtSigned(total.participants_vs_prior_year)}.
    </>
  )
}

const CSV_LIST = (sessions: readonly ForecastLengthSession[]) =>
  sessions.map((s) => `${short(s.name)} ${String(s.count)}`).join('; ')

export function ForecastLengthTable({
  lengths,
  read,
  heading,
  compares = null,
  hasCabins,
  pastWeek,
}: {
  lengths: NonNullable<ForecastResponse['lengths']>
  read: ForecastRead
  heading: string
  /** With a length picked: what its row compares, said beside the heading. */
  compares?: string | null
  /** Some session here has all-gender cabins, so the note says where they count. */
  hasCabins: boolean
  /** A week of this season is picked: goals and Maxes are today's all the same. */
  pastWeek: boolean
}) {
  const { year, showPrior } = read
  const sort = useTableSort<LengthField>('length')
  const at = new Map(lengths.rows.map((row, i) => [row, i]))
  const rows = sort.apply(lengths.rows, (row, field) =>
    !showPrior && PRIOR_FIELDS.has(field) ? null : sortValue(row, field, at.get(row) ?? 0)
  )
  const { total } = lengths
  const head = (label: string, field: LengthField, suffix?: ReactNode) => (
    <ForecastSortHead label={label} field={field} sort={sort} suffix={suffix} />
  )

  const lines = total ? [...rows, total] : rows
  const made = showPrior && total ? totalNote(lengths.rows, total, year) : null
  const maxShown = lines.some((r) => r.max != null)
  // Seasons from before staff typed a Max have none to show, so the column goes rather than say so on every line
  const showPriorMax = showPrior && lines.some((r) => r.prior_max != null)
  const goalsShown = rows.some((r) => r.participant_goal != null)
  const plans = [...(goalsShown ? ['Goals'] : []), ...(maxShown ? ['Max'] : [])].join(' and ')
  const notes = [
    ...(made ? [{ key: 'total', text: made }] : []),
    ...(total?.goal_enrolled != null && total.goal_enrolled !== total.enrolled
      ? [
          {
            key: 'goal-total',
            text: (
              <>
                <Term>Total</Term>&apos;s Goal and % Goal count only sessions whose goal is set:{' '}
                {formatCount(total.goal_enrolled)} of {formatCount(total.enrolled)} campers.
              </>
            ),
          },
        ]
      : []),
    ...(total && maxCountsLessThanEnrolled(total)
      ? [
          {
            key: 'max-total',
            text: (
              <>
                <Term>Total</Term>&apos;s Max and Places left count only sessions whose Max is set:{' '}
                {formatCount(total.max_enrolled)} of {formatCount(total.enrolled)} campers.
              </>
            ),
          },
        ]
      : []),
    ...(hasCabins
      ? [
          {
            key: 'cabins',
            text: (
              <>
                <Term>All-gender cabins</Term> count in their session&apos;s length.
              </>
            ),
          },
        ]
      : []),
    ...(pastWeek && plans
      ? [
          {
            key: 'past',
            text: `${plans} ${goalsShown ? 'are as they stand' : 'is as it stands'} now, not that week's.`,
          },
        ]
      : []),
  ]

  const csvHeaders = [
    'Length',
    `${String(year)} sessions`,
    ...(showPrior ? [`${String(year - 1)} sessions`, `${String(year - 2)} sessions`] : []),
    'Enrolled',
    ...(showPrior ? ['Prior Yr', vsPriorLabel(read.priorBasis), '2yr Prior'] : []),
    'Goal',
    '% Goal',
    'Max',
    '% of Max',
    'Places left',
    ...(showPriorMax ? ['Prior Yr Max', 'Prior Yr % of Max'] : []),
  ]
  const csvRows = lines.map((r) => [
    lengthWords(r.length),
    CSV_LIST(r.sessions),
    ...(showPrior ? [CSV_LIST(r.prior_sessions), CSV_LIST(r.two_year_sessions)] : []),
    r.length === null || r.sessions.length ? r.enrolled : null,
    ...(showPrior
      ? [r.prior_year_count, r.participants_vs_prior_year, r.two_year_prior_count]
      : []),
    r.participant_goal,
    r.pct_of_goal,
    r.max,
    filled(r),
    r.places_left,
    ...(showPriorMax ? [r.prior_max, share(r.prior_year_count, r.prior_max)] : []),
  ])

  return (
    <div>
      <ForecastHeading
        compares={compares}
        right={
          <TableExportButtons
            filename={csvFilename(year, 'Forecast by program length')}
            headers={csvHeaders}
            rows={csvRows}
          />
        }
      >
        {heading}
      </ForecastHeading>
      <ForecastFrame>
        <thead>
          <tr className={LOOK.headRow}>
            <ForecastSortHead label="Length" field="length" sort={sort} align="left" />
            <th className={`${LOOK.thSort} text-left`}>
              <span className="font-medium">Sessions counted</span>
            </th>
            {head('Enrolled', 'enrolled')}
            {showPrior && (
              <>
                {head('Prior Yr', 'prior')}
                {head(vsPriorLabel(read.priorBasis), 'vsPrior')}
                {head('2yr Prior', 'twoYear')}
              </>
            )}
            {head('Goal', 'goal')}
            {head('% Goal', 'pctGoal')}
            {head('Max filled', 'max')}
            {head('Places left', 'placesLeft')}
            {showPriorMax && head('Prior Yr Max filled', 'priorMax')}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <LengthRow
              key={row.length ?? 'total'}
              row={row}
              read={read}
              showPriorMax={showPriorMax}
            />
          ))}
        </tbody>
        {total && (
          <tfoot>
            <LengthRow row={total} read={read} showPriorMax={showPriorMax} />
          </tfoot>
        )}
      </ForecastFrame>
      <ForecastNotes testId="forecast-length-notes" notes={notes} />
    </div>
  )
}
