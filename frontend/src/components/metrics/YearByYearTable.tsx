import { FileNotes } from './fileNotes'
import { notComparedInFiles, notComparedNote } from '../../utils/notCompared'
import { NotComparedLine } from './NotComparedLine'
import { formatShortDate } from '../../kit/dates'
import { Fragment, useContext } from 'react'
import type { RetentionTrendsResponse, YearMetrics } from '../../types/metrics'
import { useTableSort } from '../../hooks/useTableSort'
import { DELTA_INK, deltaInk } from '../../utils/deltaTokens'
import {
  formatCount,
  formatPercent,
  formatSignedCount,
  formatSignedPercent,
} from '../../utils/numberFormat'
import { DefinitionNotes, DefRef, type DefinitionNote } from '../../kit/DefinitionNotes'
import { CANCELLED_FINAL_NOTE, CANCEL_RATE_NOTE } from '../../pages/metrics/cancelledNotes'
import { AnotherIdentityLine, GenderFallbackSeasonsLine } from './genderIdentityNotes'
import { genderNote } from './genderNotes'
import {
  ANOTHER_IDENTITY,
  GENDER_IDENTITY_GROUPS,
  genderDisplayName,
} from '../../kit/genderIdentity'
import {
  buildYearRows,
  retentionByYear,
  yearNoteCount,
  type LiveCompare,
  type YearRow,
} from './yearByYearRows'
import { changeArrow, formatSignedPoints } from '../../utils/retentionCompare'
import { TableSortHeader } from '../../kit/TableSortHeader'
import { TableExportButtons } from './TableExportButtons'
import { useCsvFilename } from '../../hooks/useCsvFilename'
import { TABLE_LOOK, inCard, narrowSides, startsGroup } from '../../kit/tableLooks'
import { Card } from '../../kit/CardSurface'

const LOOK = inCard(TABLE_LOOK.figures)
/** Fifteen columns and no line that wraps: at 1280px they fit their card only at 4px a side. */
const SNUG = inCard(narrowSides(TABLE_LOOK.figures, 'px-1'))

/** Figure columns sit centred under their headers (owner, 2026-12-22); only the Year column stays left. */
const num = SNUG.tdMid
const TD = {
  year: `${SNUG.td} font-medium`,
  num,
  muted: `${num} text-muted-foreground`,
}

/** A season with nobody enrolled: "None enrolled" wraps, because on one line the table is wider than its card. */
const wraps = (row: YearRow, scoped: boolean, classes: string) =>
  row.noEnrollment && scoped ? classes.replace('whitespace-nowrap', 'whitespace-normal') : classes

/** One line each: the group over them says what they are. */
const oneLine = (classes: string) => classes.replace('whitespace-normal', 'whitespace-nowrap')

type Field =
  | 'year'
  | 'total'
  | 'change'
  | 'new'
  | 'returning'
  | 'newPct'
  | `g:${string}`
  | 'cancelled'
  | 'cancelPct'
  | 'retention'
  | 'retentionChange'

const VS_FINAL_NOTE =
  'Total against the year before, always, however the table is sorted. “Final” is that year’s end-of-season total, because families come off waitlists until the day before a session starts.'

const RETENTION_NOTE =
  'Retention: of the campers enrolled the year before, the share enrolled this year. A camper has returned when they are in any summer program the next year. Not the Returning column, which counts campers by CampMinder years at camp. Retention change is in points, against the year before.'

function liveNote(live: LiveCompare, retention?: RetentionTrendsResponse): string {
  const day = formatShortDate(live.asOf)
  const base = `${String(live.year)} is still registering, so it is compared with ${String(live.priorYear)} at the same registration day (${day}). Earlier rows compare final to final.`
  // #90: the live row's retention reads against the year before on that day, not its final
  const before = retentionByYear(retention).get(live.priorYear)
  if (
    retention?.prior_basis !== 'same_point' ||
    before?.same_point_rate == null ||
    before.retention_rate === null
  )
    return base
  const p = String(live.priorYear)
  return `${base} Its retention is today's, against ${p}'s on that day (${formatPercent(before.same_point_rate * 100)}) rather than ${p}'s final (${formatPercent(before.retention_rate * 100)}).`
}

const GENDER_AFTER =
  ' CampMinder holds few identity answers before 2023, so an early season’s split is mostly the Gender field.'

/**
 * Notes 1-3 are the column notes, then Retention's (#90) when the table has it; the live row's
 * follows them (ruling #66), then the Gender note (#2898).
 */
function yearNotes(
  live: LiveCompare | null,
  fallbackSeasons: ReadonlyArray<{ season: number; count: number; of: number }>,
  retention: RetentionTrendsResponse | undefined
): DefinitionNote[] {
  const hasFallback = fallbackSeasons.some((s) => s.count > 0)
  const hasRetention = retention !== undefined
  return [
    { n: 1, term: 'vs final', text: VS_FINAL_NOTE },
    { n: 2, term: 'Cancelled', text: CANCELLED_FINAL_NOTE },
    { n: 3, term: 'Cancel %', text: CANCEL_RATE_NOTE },
    ...(hasRetention ? [{ n: RETENTION_NOTE_N, term: 'Retention', text: RETENTION_NOTE }] : []),
    ...(live ? [{ n: liveNoteN(hasRetention), text: liveNote(live, retention) }] : []),
    ...(hasFallback
      ? [genderNote(yearNoteCount(live, hasRetention) + 1, fallbackSeasons, GENDER_AFTER)]
      : []),
  ]
}

const RETENTION_NOTE_N = 4
const liveNoteN = (hasRetention: boolean) => (hasRetention ? 5 : 4)

function RetentionChangeCell({ row, liveN }: { row: YearRow; liveN: number }) {
  if (row.retentionChange === null) return <span className="text-muted-foreground">—</span>
  const ink = deltaInk(Math.round(row.retentionChange * 10) / 10, 'up-good')
  return (
    <span className={`tabular-nums ${ink}`}>
      {changeArrow(row.retentionChange)}
      {formatSignedPoints(row.retentionChange)}
      {row.retentionBasis === 'same point' && <DefRef n={liveN} />}
    </span>
  )
}

function ChangeCell({ row, liveN }: { row: YearRow; liveN: number }) {
  if (row.change === null) return <span className="text-muted-foreground">—</span>
  const ink = row.change === 0 ? DELTA_INK.neutral : deltaInk(row.change, 'up-good')
  return (
    <span className={`tabular-nums ${ink}`}>
      {row.change > 0 ? '▲ ' : row.change < 0 ? '▼ ' : ''}
      {formatSignedCount(row.change)}
      {row.changePct !== null && <> ({formatSignedPercent(row.changePct)})</>}
      {row.basis === 'same point' && <DefRef n={liveN} />}
    </span>
  )
}

function sortValue(row: YearRow, field: Field) {
  switch (field) {
    case 'year':
      return row.year
    case 'total':
      return row.total
    case 'change':
      return row.change
    case 'new':
      return row.newCount
    case 'returning':
      return row.returning
    case 'newPct':
      return row.newPct
    case 'cancelled':
      return row.cancelled
    case 'cancelPct':
      return row.cancelPct
    case 'retention':
      return row.retention
    case 'retentionChange':
      return row.retentionChange
    default:
      return row.groups[field.slice(2)] ?? 0
  }
}

const oneDecimal = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10)

/**
 * Trends › Year-by-Year Summary (#3207 PR 10): sortable, with Copy and Download CSV, and a "vs final"
 * column after Total, a number and a percent in the shared change colours (rulings #66-#67).
 */
export function YearByYearTable({
  years,
  live,
  retention,
  scoped = false,
  withheldYear = null,
  changeWaitsYear = null,
  onePick = false,
}: {
  years: readonly YearMetrics[]
  live: LiveCompare | null
  /** MG-8: the season whose registration dates can't be used; its row shows no change. */
  withheldYear?: number | null
  /** The live season while last year's same-day figure is not in: its change stays blank until it is. */
  changeWaitsYear?: number | null
  /** One session or length is picked: the first season it ran has no change, never a gain from nothing. */
  onePick?: boolean
  /** Any view but the default At Camp one (quests, teens, a session, a duration): a year with nobody enrolled may only lack that program. */
  scoped?: boolean
  /** Trends' retention transitions (#3207 PR 11, ruling #90): adds Retention and Retention change. */
  retention?: RetentionTrendsResponse | undefined
}) {
  const csvFile = useCsvFilename()
  const hasRetention = retention !== undefined
  // What the page says over its tables: a read that failed
  const pageNotes = useContext(FileNotes)
  const noEnrollmentText = scoped ? 'None enrolled' : 'No camp'
  const liveN = liveNoteN(hasRetention)
  const natural = buildYearRows(years, live, retention, withheldYear, changeWaitsYear, onePick)
  const fallbackSeasons = years.map((y) => ({
    season: y.year,
    count: y.gender_fallback_count ?? 0,
    of: y.total_enrolled,
  }))
  const genderN = fallbackSeasons.some((x) => x.count > 0)
    ? yearNoteCount(live, hasRetention) + 1
    : undefined
  const tableGroups = GENDER_IDENTITY_GROUPS.filter((g) =>
    natural.some((r) => (r.groups[g] ?? 0) > 0)
  )
  const fallbackByYear = new Map(fallbackSeasons.map((x) => [x.season, x.count]))
  const sort = useTableSort<Field>('year')
  const rows = sort.apply(natural, sortValue)
  const newest = natural.at(-1)?.year ?? 0
  // The group says what its columns are, so each heading is short enough for one line
  const columnGroups = [
    { name: 'Enrollment', span: 6 },
    ...(tableGroups.length > 0 ? [{ name: 'Gender identity', span: tableGroups.length }] : []),
    { name: 'Cancelled', span: 2 },
    ...(hasRetention ? [{ name: 'Retention', span: 2 }] : []),
  ]

  /** The first column of each group but the first takes the firmer line, head and cells. */
  const groupStarts = new Set<Field>([
    ...(tableGroups[0] === undefined ? [] : [`g:${tableGroups[0]}` as Field]),
    'cancelled',
    'retention',
  ])
  const inGroup = (field: Field, classes: string) =>
    groupStarts.has(field) ? startsGroup(classes) : classes

  const h = (label: string, field: Field, align: 'left' | 'center' = 'center', mark?: number) => (
    <TableSortHeader
      label={label}
      align={align}
      direction={sort.direction(field)}
      onSort={() => sort.toggle(field)}
      // #3207 PR 11: fifteen columns fit a 1440 screen with tighter cells, the card edges kept (no side scroll)
      bare
      hangMarks={align === 'center'}
      // Centred headers hang the arrow and note mark into their side padding: 8px, or 14px beside a mark
      className={
        align === 'left'
          ? oneLine(LOOK.th)
          : inGroup(
              field,
              oneLine(LOOK.thMid).replace('px-2', mark === undefined ? 'px-2' : 'px-3.5')
            )
      }
      labelSuffix={mark === undefined ? undefined : <DefRef n={mark} />}
    />
  )

  // One line per cancelled session or season, however many years it stands beside
  const notes = new Map(
    years.flatMap((y) => {
      const note = notComparedNote('trends', y.not_compared, {
        year: y.year,
        otherYear: y.year - 1,
      })
      return note ? [[note.text, note] as const] : []
    })
  )
  const count = (r: YearRow, n: number) => (r.cancelledInView ? '—' : formatCount(n))

  const table = (
    <>
      <Card className="overflow-hidden" tour="trends-table">
        <div className={LOOK.titleBar}>
          <h3 className="text-foreground text-base font-semibold">Year-by-Year Summary</h3>
          <TableExportButtons
            filename={csvFile(newest, 'Trends year-by-year')}
            headers={[
              'Year',
              'Total',
              'Change vs prior year',
              'Change vs prior year %',
              'Change basis',
              'New',
              'Returning',
              'New %',
              ...tableGroups.map((g) => genderDisplayName(g)),
              'Cancelled',
              'Cancel %',
              ...(hasRetention ? ['Retention %', 'Retention change pts'] : []),
            ]}
            rows={rows.map((r) => [
              r.year,
              r.cancelledInView ? null : r.total,
              r.change,
              oneDecimal(r.changePct),
              r.basis,
              r.cancelledInView ? null : r.newCount,
              r.cancelledInView ? null : r.returning,
              r.cancelledInView ? null : oneDecimal(r.newPct),
              ...tableGroups.map((g) => (r.cancelledInView ? null : (r.groups[g] ?? 0))),
              r.cancelledInView ? null : r.cancelled,
              r.cancelledInView ? null : oneDecimal(r.cancelPct),
              ...(hasRetention
                ? [
                    oneDecimal(r.retention),
                    sortValue(r, 'retentionChange') === null ? null : oneDecimal(r.retentionChange),
                  ]
                : []),
            ])}
          />
        </div>
        <div className="overflow-x-auto">
          <table className={LOOK.table}>
            <thead>
              <tr>
                {columnGroups.map((group, i) => (
                  <th
                    key={group.name}
                    colSpan={group.span}
                    className={i > 0 ? startsGroup(LOOK.thMid) : LOOK.thMid}
                  >
                    {group.name}
                  </th>
                ))}
              </tr>
              <tr>
                {h('Year', 'year', 'left')}
                {h('Total', 'total')}
                {h('vs final', 'change', 'center', 1)}
                {h('New', 'new')}
                {h('Returning', 'returning')}
                {h('New %', 'newPct')}
                {tableGroups.map((g) => (
                  <Fragment key={g}>
                    {h(g === ANOTHER_IDENTITY ? 'Another' : genderDisplayName(g), `g:${g}`)}
                  </Fragment>
                ))}
                {h('Count', 'cancelled', 'center', 2)}
                {h('%', 'cancelPct', 'center', 3)}
                {hasRetention && h('%', 'retention', 'center', RETENTION_NOTE_N)}
                {hasRetention && h('Change', 'retentionChange')}
              </tr>
            </thead>
            <tbody className={LOOK.bodyEnd}>
              {rows.map((r) => (
                <tr key={r.year} className={LOOK.rowMid}>
                  <td className={TD.year}>
                    {r.year}
                    {hasRetention && r.retentionBasis === 'same point' && (
                      <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                        to date
                      </span>
                    )}
                    {genderN !== undefined && (fallbackByYear.get(r.year) ?? 0) > 0 && (
                      <DefRef n={genderN} />
                    )}
                  </td>
                  <td className={TD.num}>{count(r, r.total)}</td>
                  <td className={TD.num}>
                    <ChangeCell row={r} liveN={liveN} />
                  </td>
                  <td className={TD.num}>{count(r, r.newCount)}</td>
                  <td className={TD.num}>{count(r, r.returning)}</td>
                  <td className={TD.muted}>{r.cancelledInView ? '—' : formatPercent(r.newPct)}</td>
                  {tableGroups.map((g) => (
                    <td key={g} className={inGroup(`g:${g}`, TD.num)}>
                      {count(r, r.groups[g] ?? 0)}
                    </td>
                  ))}
                  <td className={inGroup('cancelled', TD.num)}>
                    {r.cancelled === null ? '—' : count(r, r.cancelled)}
                  </td>
                  <td className={wraps(r, scoped, TD.muted)}>
                    {r.noEnrollment && !r.cancelledInView
                      ? noEnrollmentText
                      : r.cancelPct === null || r.cancelledInView
                        ? '—'
                        : formatPercent(r.cancelPct)}
                  </td>
                  {hasRetention && (
                    <td className={inGroup('retention', wraps(r, scoped, TD.num))}>
                      {r.retention !== null
                        ? formatPercent(r.retention)
                        : r.noEnrollment && !r.cancelledInView
                          ? noEnrollmentText
                          : '—'}
                    </td>
                  )}
                  {hasRetention && (
                    <td className={TD.num}>
                      <RetentionChangeCell row={r} liveN={liveN} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={LOOK.notes}>
          {[...notes.values()].map((note) => (
            <NotComparedLine key={note.text} note={note} />
          ))}
          {/* Every label, not the table's groups: the line says who each group holds */}
          <AnotherIdentityLine
            counts={years.map((y) =>
              Object.fromEntries(y.by_gender.map((g) => [g.gender, g.count]))
            )}
          />
          {genderN !== undefined && (
            <GenderFallbackSeasonsLine n={genderN} seasons={fallbackSeasons} />
          )}
        </div>
      </Card>
      <DefinitionNotes notes={yearNotes(live, fallbackSeasons, retention)} boldTerm />
    </>
  )
  return (
    <FileNotes value={[...notComparedInFiles(...notes.values()), ...pageNotes]}>{table}</FileNotes>
  )
}
