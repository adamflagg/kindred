/**
 * Forecast by session (owner, 2026-12-22): each session's Prior Yr is the session Today compares it with (on a past day
 * counting who was enrolled, where Today counts who had applied), with the breakdown on the dotted figures, and 2yr
 * Prior reads the season before the same way. All-gender cabins count inside their session and are listed under it,
 * muted. The rows add up to the total: what it counts beyond the sessions has a muted row of its own, last.
 */
import type { ReactNode } from 'react'
import { FoldedFigure } from '../../../components/metrics/FoldedFigure'
import { formatDollarsLocale, formatSignedDollarsLocale } from '../../../kit/moneyFormats'
import { useWaiting } from '../../../kit/waiting'
import { TABLE_LOOK, narrowSides } from '../../../kit/tableLooks'
import type { ApiProgramForecast, ApiTodayPriorPart } from '../../../types/api-types'
import type { ForecastOutsideRow, SessionForecast } from '../../../types/forecast'
import { countedWith } from '../../../utils/countedWith'
import { formatCount } from '../../../utils/numberFormat'
import { sessionName } from '../../../utils/sessionName'
import { deltaColor, fmt, fmtPct, fmtSigned, pctColor, vsPriorLabel } from './forecastFormat'
import { ForecastFrame, ForecastSortHead, NoMax, type ForecastRead } from './forecastParts'
import {
  cabinLabel,
  comparedWords,
  comparesNothing,
  outsideChange,
  outsideLabel,
  type ForecastField,
  type ForecastSort,
  type SectionInView,
  figureCell,
} from './forecastRows'

const LOOK = narrowSides(TABLE_LOOK.figures, 'px-1.5')
const MUTED = 'text-muted-foreground'

function SessionHead({ read, sort }: { read: ForecastRead; sort: ForecastSort }) {
  const head = (label: string, field: ForecastField, suffix?: ReactNode) => (
    <ForecastSortHead label={label} field={field} sort={sort} suffix={suffix} />
  )
  return (
    <thead>
      <tr>
        <ForecastSortHead label="Session" field="name" sort={sort} align="left" />
        {head('Goal', 'goal')}
        {head('Max', 'max')}
        {head('Enrolled', 'enrolled')}
        <th className={LOOK.thNum}>B / G</th>
        {head('WL', 'waitlisted')}
        {head('% Goal', 'pctGoal')}
        {head('vs Budget', 'vsBudget')}
        {read.showPrior && (
          <>
            {head('Prior Yr', 'prior')}
            {head(vsPriorLabel(read.priorBasis), 'vsPrior')}
            {head('2yr Prior', 'twoYear')}
          </>
        )}
        <ForecastSortHead wide label="Budget Rev" field="budgetRev" sort={sort} />
        <ForecastSortHead wide label="Actual Rev" field="actualRev" sort={sort} />
        <ForecastSortHead wide label="Delta $" field="revDelta" sort={sort} />
        <ForecastSortHead wide label="Rev%" field="revPct" sort={sort} />
      </tr>
    </thead>
  )
}

export function Genders({
  boys,
  girls,
  muted = false,
}: {
  boys: number | null | undefined
  girls: number | null | undefined
  muted?: boolean
}) {
  if (boys == null || girls == null) return <span className={MUTED}>--</span>
  return (
    <>
      <span className={muted ? '' : 'text-blue-800 dark:text-blue-300'}>{formatCount(boys)}</span>
      <span className={MUTED}> / </span>
      <span className={muted ? '' : 'text-pink-800 dark:text-pink-300'}>{formatCount(girls)}</span>
    </>
  )
}

/** A row's second line, and what a split's row says of its comparison, in Today's words. */
export const ROW_WORDS = 'text-muted-foreground text-xs font-normal'

function PriorCells({
  row,
  read,
  num,
  ink,
}: {
  row: SessionForecast
  read: ForecastRead
  /** A figure's cell: the total row's own in the total. */
  num: string
  ink: (color: string) => string
}) {
  const waiting = useWaiting()
  const figure = (
    value: number | null,
    parts: ApiTodayPriorPart[] | null | undefined,
    back: number
  ) =>
    value === null ? (
      fmt(value)
    ) : (
      <FoldedFigure parts={parts} year={read.year} priorYear={read.year - back}>
        {formatCount(value)}
      </FoldedFigure>
    )
  const elsewhere = (names: string[] | null | undefined, length: string | null | undefined) => (
    <span className={ROW_WORDS}>
      {countedWith((names ?? []).map(read.short(read.year)), length, read.picked)}
    </span>
  )
  const change = row.participants_vs_prior_year
  const at = row.prior_year_count === null ? row.split_with?.join(', ') : undefined
  const olderAt =
    row.two_year_prior_count === null ? row.two_year_split_with?.join(', ') : undefined
  if (at !== undefined && at === olderAt) {
    return (
      <td colSpan={3} className={num}>
        {elsewhere(row.split_with, row.split_length)}
      </td>
    )
  }
  return (
    <>
      {at !== undefined ? (
        <td colSpan={2} className={num}>
          {elsewhere(row.split_with, row.split_length)}
        </td>
      ) : (
        <>
          <td className={num}>{figure(row.prior_year_count, row.prior_parts, 1)}</td>
          <td className={`${num} ${ink(deltaColor(change, waiting))}`}>{fmtSigned(change)}</td>
        </>
      )}
      <td className={num}>
        {olderAt !== undefined
          ? elsewhere(row.two_year_split_with, row.two_year_split_length)
          : figure(row.two_year_prior_count, row.two_year_parts, 2)}
      </td>
    </>
  )
}

/** The figures a session's row and a program's have in common. */
export type RowFigures = Pick<
  ApiProgramForecast,
  | 'participant_goal'
  | 'enrolled'
  | 'waitlisted'
  | 'pct_of_goal'
  | 'participants_vs_budget'
  | 'budget_revenue'
  | 'actual_revenue'
  | 'revenue_delta'
  | 'revenue_pct'
>

/** One row of either kind of table: what follows Enrolled, and the prior-year cells, are the caller's. */
export function FigureRow({
  row,
  name,
  max,
  third,
  prior,
  kind,
}: {
  row: RowFigures
  name: ReactNode
  /** A session's Max. A program has no such column. */
  max?: ReactNode
  /** Boys and girls, or infants. */
  third: ReactNode
  /** Its three cells; null when the season has no comparison. */
  prior: ReactNode
  kind: 'session' | 'cabin' | 'total'
}) {
  const muted = kind === 'cabin'
  // A cabin's figures are already in its session's row, so none of them carries a color of its own
  const ink = (color: string) => (muted ? '' : color)
  // The total row is bold throughout
  const total = kind === 'total'
  const num = figureCell(kind)
  const strong = kind === 'session' ? `${num} font-medium` : num
  return (
    <tr className={muted ? `${LOOK.rowMid} ${MUTED}` : LOOK.rowMid}>
      <td className={total ? LOOK.totalCell : muted ? LOOK.tdMuted : LOOK.td}>{name}</td>
      <td className={num}>{fmt(row.participant_goal)}</td>
      {max !== undefined && <td className={num}>{max}</td>}
      <td className={strong}>{formatCount(row.enrolled)}</td>
      <td className={num}>{third}</td>
      <td className={num}>{fmt(row.waitlisted)}</td>
      <td className={`${strong} ${ink(pctColor(row.pct_of_goal))}`}>{fmtPct(row.pct_of_goal)}</td>
      <td className={`${num} ${ink(deltaColor(row.participants_vs_budget))}`}>
        {fmtSigned(row.participants_vs_budget)}
      </td>
      {prior}
      <td className={`hidden ${num} lg:table-cell`}>
        {formatDollarsLocale(row.budget_revenue ?? null)}
      </td>
      <td className={`hidden ${num} lg:table-cell`}>
        {formatDollarsLocale(row.actual_revenue ?? null)}
      </td>
      <td className={`hidden ${num} lg:table-cell ${ink(deltaColor(row.revenue_delta))}`}>
        {formatSignedDollarsLocale(row.revenue_delta ?? null)}
      </td>
      <td className={`hidden ${num} lg:table-cell ${ink(pctColor(row.revenue_pct))}`}>
        {fmtPct(row.revenue_pct)}
      </td>
    </tr>
  )
}

export function SessionRow({
  row,
  name,
  read,
  kind = 'session',
}: {
  row: SessionForecast
  name: string
  read: ForecastRead
  kind?: 'session' | 'cabin' | 'total'
}) {
  const muted = kind === 'cabin'
  const compared = read.showPrior ? comparedWords(row, read.short(read.year)) : null
  return (
    <FigureRow
      row={row}
      kind={kind}
      name={
        <>
          {muted ? <span className="pl-2 text-xs">{name}</span> : name}
          {compared && <span className={`${ROW_WORDS} block`}>{compared}</span>}
        </>
      }
      max={row.max == null ? <NoMax unread={read.maxUnread} /> : formatCount(row.max)}
      third={<Genders boys={row.enrolled_boys} girls={row.enrolled_girls} muted={muted} />}
      prior={
        read.showPrior && (
          <PriorCells
            row={row}
            read={read}
            num={figureCell(kind)}
            ink={(color: string) => (muted ? '' : color)}
          />
        )
      }
    />
  )
}

/** Only the prior figures: nothing this year continues these sessions, or a row above counts the camper once. */
export function OutsideRow({
  row,
  total,
  read,
  withMax,
}: {
  row: ForecastOutsideRow
  /** The section's: where it has no change, this row is no loss. */
  total: Parameters<typeof outsideChange>[1]
  read: Pick<ForecastRead, 'year'>
  /** A session's table has a Max column; a program's has none. */
  withMax: boolean
}) {
  const figure = (
    value: number | null | undefined,
    parts: ForecastOutsideRow['prior_parts'],
    back: number
  ) =>
    value == null ? null : (
      <FoldedFigure parts={parts} year={read.year} priorYear={read.year - back}>
        {formatCount(value)}
      </FoldedFigure>
    )
  const change = outsideChange(row, total)
  return (
    <tr className={`${LOOK.rowMid} ${MUTED}`}>
      <td className={LOOK.tdMuted}>{outsideLabel(row.kind, read.year)}</td>
      <td colSpan={withMax ? 7 : 6} className={LOOK.td} />
      <td className={LOOK.tdNum}>{figure(row.prior_year_count, row.prior_parts, 1)}</td>
      <td className={LOOK.tdNum}>
        {(change !== null || comparesNothing(total)) && fmtSigned(change)}
      </td>
      <td className={LOOK.tdNum}>{figure(row.two_year_prior_count, row.two_year_parts, 2)}</td>
      <td colSpan={4} className={`hidden ${LOOK.td} lg:table-cell`} />
    </tr>
  )
}

export function ForecastSessionTable({
  section,
  read,
  sort,
}: {
  section: SectionInView
  read: ForecastRead
  sort: ForecastSort
}) {
  return (
    <ForecastFrame>
      <SessionHead read={read} sort={sort} />
      <tbody>
        {section.groups.flatMap(({ session, cabins }) => [
          <SessionRow
            key={`${session.session_type}-${String(session.session_cm_id)}`}
            row={session}
            name={sessionName(session.session_name, 'short', read.year)}
            read={read}
          />,
          ...cabins.map((cabin) => (
            <SessionRow
              key={`cabin-${String(cabin.session_cm_id)}`}
              row={cabin}
              name={cabinLabel(cabin, read.year)}
              kind="cabin"
              read={read}
            />
          )),
        ])}
        {section.outside.map((row) => (
          <OutsideRow key={row.kind} row={row} total={section.total} read={read} withMax />
        ))}
      </tbody>
      {section.withTotal && section.total && (
        <tfoot>
          <SessionRow row={section.total} name={section.totalLabel} kind="total" read={read} />
        </tfoot>
      )}
    </ForecastFrame>
  )
}
