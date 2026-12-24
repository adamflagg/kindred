/** Forecast's session rows: what each is called, how a column sorts them, and the file they export to. */
import type { useTableSort } from '../../../hooks/useTableSort'
import type { ForecastOutsideRow, SessionForecast } from '../../../types/forecast'
import type { ForecastSection } from '../../../utils/forecastUtils'
import { sessionName } from '../../../utils/sessionName'
import type { SortValue } from '../../../utils/tableSort'
import { vsPriorLabel, type PriorBasis } from './forecastFormat'

export type ForecastField =
  | 'name'
  | 'goal'
  | 'max'
  | 'enrolled'
  | 'waitlisted'
  | 'pctGoal'
  | 'vsBudget'
  | 'placesLeft'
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

export function forecastSortValue(s: SessionForecast, field: ForecastField): SortValue {
  switch (field) {
    case 'name':
      return sessionName(s.session_name, undefined, 'short')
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
    case 'placesLeft':
      return s.places_left ?? null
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

export const cabinLabel = (cabin: SessionForecast) =>
  `incl. ${sessionName(cabin.session_name, undefined, 'short')}`

export const outsideLabel = (kind: ForecastOutsideRow['kind'], year: number) =>
  kind === 'not_offered' ? `Not offered in ${String(year)}` : 'Second place, same camper'

/**
 * The part of the total's change no session shows: last year's campers in a session nothing continues, or the second
 * places a split (this year's) and a merge (last year's) are compared without.
 */
export const outsideChange = (row: ForecastOutsideRow) =>
  row.enrolled == null && row.prior_year_count == null
    ? null
    : (row.enrolled ?? 0) - (row.prior_year_count ?? 0)

export function forecastCsvHeaders(priorBasis: PriorBasis, withSection: boolean): string[] {
  return [
    ...(withSection ? ['Section'] : []),
    'Session',
    'Goal',
    'Max',
    'Enrolled',
    'Boys',
    'Girls',
    'Waitlisted',
    '% Goal',
    'vs Budget',
    'Places left',
    ...(priorBasis === 'unavailable' ? [] : ['Prior Yr', vsPriorLabel(priorBasis), '2yr Prior']),
    'Budget Rev',
    'Actual Rev',
    'Delta $',
    'Rev %',
  ]
}

export interface SectionInView extends ForecastSection {
  readonly withTotal: boolean
}

/** Every section's rows in the order on screen, each section's Total after it, the grand total last. */
export function forecastCsvRows(
  sections: readonly SectionInView[],
  options: {
    year: number
    withSection: boolean
    grandTotal: SessionForecast | null
    showPrior: boolean
  }
): Array<Array<string | number | null>> {
  const { year, withSection, grandTotal, showPrior } = options
  const line = (section: string, name: string, s: SessionForecast) => [
    ...(withSection ? [section] : []),
    name,
    s.participant_goal,
    s.max ?? null,
    s.enrolled,
    s.enrolled_boys,
    s.enrolled_girls,
    s.waitlisted,
    s.pct_of_goal,
    s.participants_vs_budget,
    s.places_left ?? null,
    ...(showPrior
      ? [s.prior_year_count, s.participants_vs_prior_year, s.two_year_prior_count]
      : []),
    s.budget_revenue,
    s.actual_revenue,
    s.revenue_delta,
    s.revenue_pct,
  ]
  const out: Array<Array<string | number | null>> = []
  for (const section of sections) {
    for (const { session, cabins } of section.groups) {
      out.push(line(section.label, sessionName(session.session_name, undefined, 'short'), session))
      for (const cabin of cabins) out.push(line(section.label, cabinLabel(cabin), cabin))
    }
    for (const row of section.outside) {
      out.push([
        ...(withSection ? [section.label] : []),
        outsideLabel(row.kind, year),
        ...Array.from({ length: 9 }, () => null),
        row.prior_year_count ?? null,
        outsideChange(row),
        row.two_year_prior_count ?? null,
        ...Array.from({ length: 4 }, () => null),
      ])
    }
    if (section.withTotal && section.total) out.push(line(section.label, 'Total', section.total))
  }
  if (grandTotal) out.push(line('', 'Grand total', grandTotal))
  return out
}
