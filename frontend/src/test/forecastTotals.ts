import type { ForecastPriorTotals, SessionForecast } from '../types/forecast'

const SECTION: Record<string, string> = { quest: 'quest', scit: 'teen', tli: 'teen' }

/**
 * The section totals the server sends with a Forecast fixture's rows (`_compute_total`, forecast_service.py), for
 * rows with no all-gender cabin inside them. `priors` are a section's whole-scope prior years, where they are not the
 * rows added up.
 */
export function sectionTotals(
  rows: readonly SessionForecast[],
  priors: Record<string, ForecastPriorTotals> = {}
): Record<string, SessionForecast> {
  const out: Record<string, SessionForecast> = {}
  for (const row of rows) {
    const section = SECTION[row.session_type] ?? 'camp'
    if (section in out) continue
    const own = rows.filter((r) => (SECTION[r.session_type] ?? 'camp') === section)
    const add = (value: (r: SessionForecast) => number | null) => {
      const known = own.flatMap((r) => value(r) ?? [])
      return known.length ? known.reduce((a, b) => a + b, 0) : null
    }
    const less = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b)
    const share = (a: number | null, b: number | null) =>
      a === null || !b ? null : Math.round((a / b) * 1000) / 10
    const enrolled = add((r) => r.enrolled) ?? 0
    // Only the sessions with a goal count toward it, on both sides (Today's rule)
    const counted = own.filter((r) => r.participant_goal)
    const goal = counted.length ? counted.reduce((a, r) => a + (r.participant_goal ?? 0), 0) : null
    const goalEnrolled = goal === null ? null : counted.reduce((a, r) => a + r.enrolled, 0)
    const prior = priors[section]?.prior_year_count ?? add((r) => r.prior_year_count)
    const budget = add((r) => r.budget_revenue)
    const actual = add((r) => r.actual_revenue)
    out[section] = {
      session_cm_id: 0,
      session_name: 'Total',
      session_type: 'total',
      participant_goal: goal,
      goal_enrolled: goalEnrolled,
      price: null,
      enrolled,
      waitlisted: add((r) => r.waitlisted),
      pct_of_goal: share(goalEnrolled, goal),
      prior_year_count: prior,
      two_year_prior_count:
        priors[section]?.two_year_prior_count ?? add((r) => r.two_year_prior_count),
      participants_vs_budget: less(goalEnrolled, goal),
      participants_vs_prior_year: less(enrolled, prior),
      budget_revenue: budget,
      actual_revenue: actual,
      revenue_delta: less(actual, budget),
      revenue_pct: share(actual, budget),
      enrolled_boys: add((r) => r.enrolled_boys),
      enrolled_girls: add((r) => r.enrolled_girls),
    }
  }
  return out
}
