/** Forecast's session rows: what each is called, how a column sorts them, and the file they export to. */
import type { useTableSort } from '../../../hooks/useTableSort'
import type { ApiProgramForecast } from '../../../types/api-types'
import type { ForecastOutsideRow, SessionForecast } from '../../../types/forecast'
import { countedWith } from '../../../utils/countedWith'
import type { ForecastSection } from '../../../utils/forecastUtils'
import { formatCount } from '../../../utils/numberFormat'
import { isApart } from '../../../utils/notCompared'
import { sessionName } from '../../../utils/sessionName'
import type { SortValue } from '../../../utils/tableSort'
import { vsPriorLabel, type PriorBasis } from './forecastFormat'
import type { ForecastRead } from './forecastParts'
import { TABLE_LOOK, narrowSides } from '../../../kit/tableLooks'

const LOOK = narrowSides(TABLE_LOOK.figures, 'px-1.5')

/** A figure's cell, in a row of the table or in its total. */
export const figureCell = (kind: 'session' | 'cabin' | 'total') =>
  kind === 'total' ? LOOK.totalNum : LOOK.tdNum

export type ForecastField =
  | 'name'
  | 'goal'
  | 'max'
  | 'enrolled'
  | 'waitlisted'
  | 'pctGoal'
  | 'vsBudget'
  | 'prior'
  | 'vsPrior'
  | 'twoYear'
  | 'budgetRev'
  | 'actualRev'
  | 'revDelta'
  | 'revPct'

export type ForecastSort = Pick<
  ReturnType<typeof useTableSort<ForecastField>>,
  'direction' | 'toggle'
>

/** The columns that compare with prior years: gone when the season has no comparison (MG-8). */
export const PRIOR_FIELDS: ReadonlySet<string> = new Set(['prior', 'vsPrior', 'twoYear'])

export function forecastSortValue(
  s: SessionForecast,
  field: ForecastField,
  year: number
): SortValue {
  switch (field) {
    case 'name':
      return sessionName(s.session_name, 'short', year)
    case 'goal':
      return s.participant_goal
    case 'max':
      return s.max ?? null
    case 'enrolled':
      return s.enrolled
    case 'waitlisted':
      return s.waitlisted
    case 'pctGoal':
      return s.pct_of_goal
    case 'vsBudget':
      return s.participants_vs_budget
    case 'prior':
      return s.prior_year_count
    case 'vsPrior':
      return s.participants_vs_prior_year
    case 'twoYear':
      return s.two_year_prior_count
    case 'budgetRev':
      return s.budget_revenue
    case 'actualRev':
      return s.actual_revenue
    case 'revDelta':
      return s.revenue_delta
    case 'revPct':
      return s.revenue_pct
  }
}

/** A total whose goal compares fewer campers than Enrolled counts: only the sessions whose goal is set (Today's rule). */
export const countsLessThanEnrolled = (total: SessionForecast | null | undefined): boolean =>
  total?.goal_enrolled != null && total.goal_enrolled !== total.enrolled

/** The same for its Max: only the sessions whose Max is set (#2942). */
export const maxCountsLessThanEnrolled = (
  total: Pick<SessionForecast, 'enrolled' | 'max_enrolled'> | null | undefined
): boolean => total?.max_enrolled != null && total.max_enrolled !== total.enrolled

/** The row that adds every summer section up. Weekend and Bay Area programs are never in it. */
export const SUMMER_TOTAL = 'Summer total'
/** The same row with several things picked, which is not all of summer. */
export const PICKED_TOTAL = 'Everything picked'

export const cabinLabel = (cabin: SessionForecast, year: number) =>
  `incl. ${sessionName(cabin.session_name, 'short', year)}`

export const outsideLabel = (kind: ForecastOutsideRow['kind'], year: number) =>
  kind === 'not_offered' ? `Not offered in ${String(year)}` : 'Second place, same camper'

interface Compared {
  readonly prior_year_count?: number | null | undefined
  readonly participants_vs_prior_year?: number | null | undefined
}

/**
 * Last year cancelled every session this total counts, so it has no change though last year has a figure. A session not
 * offered any more is then no loss either.
 */
export const comparesNothing = (total: Compared | null | undefined) =>
  total?.prior_year_count != null && total.participants_vs_prior_year == null

/**
 * The part of the total's change no session shows: last year's campers in a session nothing continues, or the second
 * places a split (this year's) and a merge (last year's) are compared without.
 */
export const outsideChange = (row: ForecastOutsideRow, total: Compared | null | undefined) =>
  comparesNothing(total) || (row.enrolled == null && row.prior_year_count == null)
    ? null
    : (row.enrolled ?? 0) - (row.prior_year_count ?? 0)

/** One line of the file: a session's figures, or a program's: only it has infants, and it has no Max. */
export type CsvFigures = Pick<
  ApiProgramForecast,
  | 'participant_goal'
  | 'enrolled'
  | 'enrolled_boys'
  | 'enrolled_girls'
  | 'infants'
  | 'waitlisted'
  | 'pct_of_goal'
  | 'participants_vs_budget'
  | 'prior_year_count'
  | 'participants_vs_prior_year'
  | 'two_year_prior_count'
  | 'budget_revenue'
  | 'actual_revenue'
  | 'revenue_delta'
  | 'revenue_pct'
> &
  Pick<
    SessionForecast,
    | 'max'
    | 'compared_enrolled'
    | 'split_with'
    | 'split_length'
    | 'two_year_split_with'
    | 'two_year_split_length'
  >
export type CsvLine = Array<string | number | null>

export interface CsvColumns {
  readonly withSection: boolean
  readonly showPrior: boolean
  /** Set with the weekend programs in the file: only they have the column. */
  readonly withInfants: boolean
  /** What a split session's line calls the ones it is compared together with; their own names without it. */
  readonly short?: ((name: string) => string) | undefined
  /** The session length picked, as a split's other row can then be out of the file. */
  readonly picked?: ForecastRead['picked'] | undefined
  /** By section, what a season cancelled: such a session's line says why nothing stands beside it. */
  readonly notCompared?: ForecastRead['notCompared'] | undefined
}

/** Whose campers the row's change counts, when not just its own; null when it is. */
export const comparedWords = (
  row: Pick<SessionForecast, 'compared_enrolled' | 'split_with'>,
  short: (name: string) => string
): string | null =>
  row.compared_enrolled == null
    ? null
    : `${formatCount(row.compared_enrolled)} ${
        row.split_with ? `together with ${row.split_with.map(short).join(' and ')}` : 'compared'
      }`

/** Why a split's other part has no prior figures of its own: the row that has them. Null when it is not one. */
function elsewhereWords(
  row: CsvFigures,
  short: (name: string) => string,
  picked: CsvColumns['picked']
): string | null {
  const words = (
    figure: number | null | undefined,
    names: string[] | null | undefined,
    length: string | null | undefined
  ) => (figure == null && names ? countedWith(names.map(short), length, picked) : null)
  const prior = words(row.prior_year_count, row.split_with, row.split_length)
  const older = words(row.two_year_prior_count, row.two_year_split_with, row.two_year_split_length)
  return (
    [prior, older !== null && older !== prior && `2yr Prior ${older}`].filter(Boolean).join(', ') ||
    null
  )
}

export function csvLine(
  { withSection, showPrior, withInfants, short = (name) => name, picked }: CsvColumns,
  section: string,
  name: string,
  /** Null: a line of prior figures alone. */
  now: CsvFigures | null,
  prior: Pick<
    CsvFigures,
    'prior_year_count' | 'participants_vs_prior_year' | 'two_year_prior_count'
  > | null = now
): CsvLine {
  const said =
    showPrior && now ? (comparedWords(now, short) ?? elsewhereWords(now, short, picked)) : null
  return [
    ...(withSection ? [section] : []),
    said ? `${name} (${said})` : name,
    now?.participant_goal ?? null,
    now?.max ?? null,
    now?.enrolled ?? null,
    now?.enrolled_boys ?? null,
    now?.enrolled_girls ?? null,
    ...(withInfants ? [now?.infants ?? null] : []),
    now?.waitlisted ?? null,
    now?.pct_of_goal ?? null,
    now?.participants_vs_budget ?? null,
    ...(showPrior
      ? [
          prior?.prior_year_count ?? null,
          prior?.participants_vs_prior_year ?? null,
          prior?.two_year_prior_count ?? null,
        ]
      : []),
    now?.budget_revenue ?? null,
    now?.actual_revenue ?? null,
    now?.revenue_delta ?? null,
    now?.revenue_pct ?? null,
  ]
}

export function forecastCsvHeaders(
  priorBasis: PriorBasis | 'mixed',
  withSection: boolean,
  withInfants = false
): string[] {
  return [
    ...(withSection ? ['Section'] : []),
    'Session',
    'Goal',
    'Max',
    'Enrolled',
    'Boys',
    'Girls',
    ...(withInfants ? ['Infants'] : []),
    'Waitlisted',
    '% Goal',
    'vs Budget',
    ...(priorBasis === 'unavailable'
      ? []
      : [
          'Prior Yr',
          priorBasis === 'mixed' ? 'vs Prior Yr' : vsPriorLabel(priorBasis),
          '2yr Prior',
        ]),
    'Budget Rev',
    'Actual Rev',
    'Delta $',
    'Rev %',
  ]
}

export interface SectionInView extends ForecastSection {
  readonly withTotal: boolean
  /** What the total row adds up: the section, or only the picked part of it. */
  readonly totalLabel: string
}

/** Every section's rows in the order on screen, each section's Total after it, the summer total last. */
export function forecastCsvRows(
  sections: readonly SectionInView[],
  options: {
    year: number
    withSection: boolean
    grandTotal: SessionForecast | null
    grandName?: string
    showPrior: boolean
    withInfants?: boolean
    short?: CsvColumns['short']
    picked?: CsvColumns['picked']
    notCompared?: CsvColumns['notCompared']
  }
): CsvLine[] {
  const { year, grandTotal, grandName = SUMMER_TOTAL } = options
  const columns: CsvColumns = { ...options, withInfants: options.withInfants ?? false }
  const out: CsvLine[] = []
  for (const section of sections) {
    for (const { session, cabins } of section.groups) {
      const apart = options.showPrior && isApart(options.notCompared?.[section.key], session)
      const name = `${sessionName(session.session_name, 'short', year)}${apart ? ` (cancelled in ${String(year - 1)})` : ''}`
      out.push(csvLine(columns, section.label, name, session))
      for (const cabin of cabins)
        out.push(csvLine(columns, section.label, cabinLabel(cabin, year), cabin))
    }
    for (const row of section.outside) {
      out.push(
        csvLine(columns, section.label, outsideLabel(row.kind, year), null, {
          prior_year_count: row.prior_year_count ?? null,
          participants_vs_prior_year: outsideChange(row, section.total),
          two_year_prior_count: row.two_year_prior_count ?? null,
        })
      )
    }
    if (section.withTotal && section.total)
      out.push(csvLine(columns, section.label, 'Total', section.total))
  }
  if (grandTotal) out.push(csvLine(columns, '', grandName, grandTotal))
  return out
}
