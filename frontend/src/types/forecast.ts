import type { ApiTodayLengthComparison, ApiTodayPriorPart } from './api-types'
import type { DurationCategory } from '../utils/sessionUtils'

/**
 * Per-session forecast data with budget goals and revenue. The optional fields are the comparison's own (what they
 * mean: api/schemas/forecast.py); a total has none of them.
 */
export interface SessionForecast {
  session_cm_id: number
  session_name: string
  session_type: string
  participant_goal: number | null
  /** On a total: the campers in the sessions whose goal is set, which the goal, % Goal and vs Budget compare. */
  goal_enrolled?: number | null
  price: number | null
  enrolled: number
  /** null in week mode: a past waitlist cannot be rebuilt. */
  waitlisted: number | null
  pct_of_goal: number | null
  prior_year_count: number | null
  two_year_prior_count: number | null
  participants_vs_budget: number | null
  participants_vs_prior_year: number | null
  budget_revenue: number | null
  actual_revenue: number | null
  revenue_delta: number | null
  revenue_pct: number | null
  enrolled_boys: number | null
  enrolled_girls: number | null
  /** An all-gender cabin: the session row that already counts it. */
  parent_cm_id?: number | null
  /** The session or cabins with no goal, which leave the session's blank while the others have theirs. */
  goal_missing?: string[] | null
  /** What each prior figure adds up, when that is more than one session. */
  prior_parts?: ApiTodayPriorPart[] | null
  two_year_parts?: ApiTodayPriorPart[] | null
  prior_cabins_not_offered?: number | null
  /** The row that carries a split's comparison: this year's campers in all its parts, each once. */
  compared_enrolled?: number | null
  split_with?: string[] | null
  two_year_split_with?: string[] | null
}

/** What a section's prior totals count beyond its session rows, so the rows shown add up to them. */
export interface ForecastOutsideRow {
  kind: 'not_offered' | 'repeats'
  /** repeats: this year's second places in a split. */
  enrolled?: number | null
  prior_year_count?: number | null
  two_year_prior_count?: number | null
  prior_parts?: ApiTodayPriorPart[] | null
  two_year_parts?: ApiTodayPriorPart[] | null
}

export interface ForecastLengthSession {
  name: string
  count: number
}

/** A session's own comparison, shown for a length last year ran none of. */
export interface ForecastOwnComparison {
  session_name: string
  enrolled: number
  prior_year_count?: number | null
  prior_sessions: string[]
  prior_beds?: number | null
  split_with?: string[] | null
}

/** Every camp session of one length, whatever its lineage. */
export interface ForecastLengthRow {
  /** null on the total. */
  length: DurationCategory | 'unknown' | null
  sessions: ForecastLengthSession[]
  prior_sessions: ForecastLengthSession[]
  two_year_sessions: ForecastLengthSession[]
  enrolled: number
  prior_year_count?: number | null
  participants_vs_prior_year?: number | null
  two_year_prior_count?: number | null
  participant_goal?: number | null
  /** On the total: the campers in the sessions with a goal, which % Goal divides. */
  goal_enrolled?: number | null
  pct_of_goal?: number | null
  beds?: number | null
  prior_beds?: number | null
  by_session?: ForecastOwnComparison[] | null
}

/** With a length picked: the sessions each earlier season's total counts. */
export interface ForecastPickedLength {
  prior: ApiTodayLengthComparison | null
  two_year: ApiTodayLengthComparison | null
}

/** Whole-scope prior totals for a section (camp / quest / teen). */
export interface ForecastPriorTotals {
  prior_year_count: number | null
  two_year_prior_count: number | null
}

/** A registration phase, for Day 1 of its opening. */
export type Opening = 'priority' | 'early' | 'open'

/** What the page is read at: a registration day, Day 1 of an opening, or now (null). */
export type ForecastPoint = number | Opening | null

/** A section's new campers and boys, counted as its Enrolled is. The priors are null when last year can't be read. */
export interface ForecastNewAndBoys {
  new: number
  prior_new?: number | null
  boys: number
  prior_boys?: number | null
}

/** Full forecast response with per-session data and grand total. */
export interface ForecastResponse {
  year: number
  sessions: SessionForecast[]
  grand_total: SessionForecast
  week_number: number | null
  day_offset: number | null
  /** Whether the prior columns are same-point-last-year or last year's final. */
  prior_basis: 'same_point' | 'final' | 'unavailable'
  /** Set with prior_basis 'unavailable' (MG-8): the season's dates could not be read, or none are set. */
  prior_unavailable_reason?: 'season_dates_unreadable' | 'no_registration_anchor' | null
  /** Same-point reads: the day the priors were read at; one more than this year's day on a phase date. */
  prior_day_offset?: number | null
  /** Set when Day 1 of an opening was asked for: each season is read at the end of the day after its own. */
  opening?: Opening | null
  /** A past read: the day whose end this season is counted at. */
  as_of_date?: string | null
  /** Same-point reads: the day last year is counted at. */
  prior_as_of_date?: string | null
  /** Keys: camp, quest, teen. */
  section_totals: Record<string, SessionForecast>
  outside_rows?: Record<string, ForecastOutsideRow[]>
  /** At Camp by program length; null with a session or a length picked, and with no camp sessions in scope. */
  lengths?: { rows: ForecastLengthRow[]; total: ForecastLengthRow } | null
  /** Keys: camp, quest. null with a session or a length picked. */
  new_and_boys?: Record<string, ForecastNewAndBoys> | null
  picked_length?: ForecastPickedLength | null
}

/** A selectable week in the forecast dropdown, or Day 1 of an opening. */
export interface WeekOption {
  week_number: number
  day_offset: number
  label: string
  is_today: boolean
  opening?: Opening | null
}
