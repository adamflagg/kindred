/**
 * Forecast by program length (owner, 2026-12-22): every camp session counts under its own length, whatever its lineage,
 * beside every session of that length in the two seasons before. A length last year ran none of has no gain or loss, so
 * its sessions' own comparisons are said there instead. Its total is the session table's. A picked length is its row
 * alone, with no total.
 */
import type { ReactNode } from 'react'
import { andList } from '../../../utils/andList'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { useTableSort } from '../../../hooks/useTableSort'
import { useWaiting } from '../../../kit/waiting'
import { TABLE_LOOK, narrowSides } from '../../../kit/tableLooks'
import type {
  ForecastLengthRow,
  ForecastLengthSession,
  ForecastOwnComparison,
  ForecastResponse,
} from '../../../types/forecast'
import { countedWith } from '../../../utils/countedWith'
import { lessNoMatch, nothingButLosses } from '../../../utils/lengthComparisonData'
import { formatCount } from '../../../utils/numberFormat'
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
import { PRIOR_FIELDS, comparesNothing, maxCountsLessThanEnrolled } from './forecastRows'

const LOOK = narrowSides(TABLE_LOOK.figures, 'px-1.5')
const MUTED = 'text-muted-foreground'
/** A row is as tall as its list of sessions; its figures stay on the first line. */
const TOP = 'align-top'

type LengthField =
  'length' | 'enrolled' | 'prior' | 'vsPrior' | 'twoYear' | 'goal' | 'pctGoal' | 'max' | 'priorMax'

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
    case 'priorMax':
      return share(row.prior_year_count, row.prior_max)
  }
}

function OfMax({
  pct,
  max,
  unread = false,
}: {
  pct: number | null
  max: number | null | undefined
  unread?: boolean
}) {
  if (pct === null) return <NoMax unread={unread} />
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
  const [short, priorShort] = [read.short(read.year), read.short(read.year - 1)]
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
      {own.prior_sessions.map(priorShort).join(' and ')},{' '}
      <span className={`font-medium ${deltaColor(change, waiting)}`}>{fmtSigned(change)}</span>
      {full !== null && <span className={MUTED}> · it was {String(full)}% full</span>}
    </>
  )
}

/** A row's sessions that last year cancelled: nothing compares them, so they are no "no match" either. */
const cancelledLastYear = (row: ForecastLengthRow) => row.not_compared ?? []

/** The sessions each season counts in this length, the season on screen first. */
function Counted({ row, read }: { row: ForecastLengthRow; read: ForecastRead }) {
  const cancelled = cancelledLastYear(row).map((s) => s.name)
  const gone = <>{andList(cancelled.map(read.short(read.year)))} cancelled</>
  const line = (back: number, sessions: readonly ForecastLengthSession[], always: boolean) =>
    sessions.length || always ? (
      <div className={back ? MUTED : ''}>
        <span className={`${MUTED} tabular-nums`}>{String(read.year - back)}</span>{' '}
        {sessions.length || (back === 1 && cancelled.length) ? (
          <Joined
            items={[
              ...sessions.map((s) => (
                <>
                  {read.short(read.year - back)(s.name)} <Figure>{formatCount(s.count)}</Figure>
                </>
              )),
              ...(back === 1 && cancelled.length ? [gone] : []),
            ]}
            mark=" ·"
          />
        ) : back && !read.hasPriorDay ? (
          NO_FIGURE
        ) : (
          `no ${row.length ?? ''} program`
        )}
      </div>
    ) : null
  const own =
    read.showPrior && read.hasPriorDay
      ? (row.by_session ?? []).filter((o) => !cancelled.includes(o.session_name))
      : []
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

/** A length, or the total: At Camp's, or that of the lengths picked. */
const lineName = (row: ForecastLengthRow, read: ForecastRead) =>
  row.length === null && read.picked.length > 0 ? 'Total' : lengthWords(row.length)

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
  const num = total ? `${LOOK.totalNum} ${TOP}` : LOOK.tdNum
  const strong = total ? num : `${num} font-medium`
  const ran = total || row.sessions.length > 0
  const change = row.participants_vs_prior_year
  const compares = row.sessions.length > cancelledLastYear(row).length
  const oneSided = read.hasPriorDay && !total && (row.prior_year_count == null) === compares
  return (
    <tr>
      <td className={total ? `${LOOK.totalCell} ${TOP}` : `${LOOK.td} font-medium`}>
        {lineName(row, read)}
      </td>
      <td className={total ? LOOK.totalCell : `${LOOK.tdWrap} text-xs leading-5`}>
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
      <td className={num}>
        {ran ? <OfMax pct={filled(row)} max={row.max} unread={read.maxUnread} /> : NO_FIGURE}
      </td>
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

/** How the lines make the total's change, when a line with no match is part of it and so shows none of its own. */
function totalNote(
  rows: readonly ForecastLengthRow[],
  total: ForecastLengthRow,
  year: number,
  /** Lengths are picked: the total is theirs, not At Camp's. */
  picked: boolean
): ReactNode {
  const label = <Term>{picked ? 'Total' : 'At Camp'}</Term>
  const losses = rows.filter((r) => !r.sessions.length && (r.prior_year_count ?? 0) > 0)
  // Run this year only in sessions last year cancelled, and last year in others: a dash on its line
  const unmatched = rows.filter(
    (r) =>
      r.sessions.length > 0 && r.participants_vs_prior_year == null && (r.prior_year_count ?? 0) > 0
  )
  const named = (found: readonly ForecastLengthRow[]) =>
    found.map((r) => [r.length ?? '', r.prior_year_count ?? 0] as const)
  if (total.participants_vs_prior_year == null) {
    // Last year cancelled all this year offers: what it ran beside that is no loss
    const gone = named([...losses, ...unmatched])
    return gone.length > 0 && comparesNothing(total) ? (
      <>
        {label}: {nothingButLosses(gone)}.
      </>
    ) : null
  }
  const gains = rows
    .filter((r) => !r.prior_sessions.length)
    .map((r) => ({
      length: r.length,
      enrolled: r.enrolled - cancelledLastYear(r).reduce((n, s) => n + s.count, 0),
    }))
    .filter((r) => r.enrolled > 0)
  if (!gains.length && !losses.length && !unmatched.length) return null
  const parts = [
    andList(
      rows.flatMap((r) =>
        r.participants_vs_prior_year == null ? [] : [fmtSigned(r.participants_vs_prior_year)]
      )
    ),
    ...gains.map((r) => `plus ${lengthWords(r.length)}' ${formatCount(r.enrolled)} with no match`),
    ...losses.map(
      (r) =>
        `less ${lengthWords(r.length)}' ${formatCount(r.prior_year_count)} that ${String(year)} doesn't run`
    ),
    ...named(unmatched).map(lessNoMatch),
  ].filter(Boolean)
  return (
    <>
      {label}: {parts.join(', ')}, make {fmtSigned(total.participants_vs_prior_year)}.
    </>
  )
}

const csvList = (sessions: readonly ForecastLengthSession[], read: ForecastRead, back: number) =>
  sessions.map((s) => `${read.short(read.year - back)(s.name)} ${String(s.count)}`).join('; ')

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
  const csvFile = useCsvFilename()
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
  const made =
    showPrior && total ? totalNote(lengths.rows, total, year, read.picked.length > 0) : null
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
                <Term>Total</Term>&apos;s Max counts only sessions whose Max is set:{' '}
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
    ...(showPriorMax ? ['Prior Yr Max', 'Prior Yr % of Max'] : []),
  ]
  const csvRows = lines.map((r) => [
    lineName(r, read),
    csvList(r.sessions, read, 0),
    ...(showPrior
      ? [
          [
            csvList(r.prior_sessions, read, 1),
            ...cancelledLastYear(r).map((s) => `${read.short(year)(s.name)} cancelled`),
          ]
            .filter(Boolean)
            .join('; '),
          csvList(r.two_year_sessions, read, 2),
        ]
      : []),
    r.length === null || r.sessions.length ? r.enrolled : null,
    ...(showPrior
      ? [r.prior_year_count, r.participants_vs_prior_year, r.two_year_prior_count]
      : []),
    r.participant_goal,
    r.pct_of_goal,
    r.max,
    filled(r),
    ...(showPriorMax ? [r.prior_max, share(r.prior_year_count, r.prior_max)] : []),
  ])

  return (
    <div>
      <ForecastHeading
        compares={compares}
        right={
          <TableExportButtons
            filename={csvFile(year, 'Forecast by program length')}
            headers={csvHeaders}
            rows={csvRows}
          />
        }
      >
        {heading}
      </ForecastHeading>
      <ForecastFrame>
        <thead>
          <tr>
            <ForecastSortHead label="Length" field="length" sort={sort} align="left" />
            <th className={LOOK.th}>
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
