import type { ApiNotCompared, ApiTodayPriorPart } from './api-types'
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
  /** The most campers staff would enroll, its all-gender cabins' added; null when not set (`max_missing`). */
  max?: number | null
  /** When only some of the session and its cabins have a Max: the ones with none. */
  max_missing?: string[] | null
  /** On a total: the campers in the sessions with a Max, which `max` is compared with. */
  max_enrolled?: number | null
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
  /**
   * The row that carries a split's comparison: this year's campers in all its parts, each once. On a picked length's
   * total: the campers its change compares, where a split runs in two lengths.
   */
  compared_enrolled?: number | null
  split_with?: string[] | null
  /** On a part compared on another row: how long that row's session runs, as a length pick can leave it out of view. */
  split_length?: DurationCategory | null
  two_year_split_with?: string[] | null
  two_year_split_length?: DurationCategory | null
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
  prior_max?: number | null
  split_with?: string[] | null
  split_length?: DurationCategory | null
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
  max?: number | null
  /** On the total: the campers in the sessions with a Max. */
  max_enrolled?: number | null
  prior_max?: number | null
  by_session?: ForecastOwnComparison[] | null
  /** The ones of `sessions` that camp cancelled last year: in Enrolled, and in no comparison. */
  not_compared?: ForecastLengthSession[]
}

/** Whole-scope prior totals for a section (camp / quest / teen). */
export interface ForecastPriorTotals {
  prior_year_count: number | null
  two_year_prior_count: number | null
}

/** A registration phase, for Day 1 of its opening. */
export type Opening = 'priority' | 'early' | 'open'

/**
 * What the page is read at: a registration day, Day 1 of an opening, now (null), or Final: also now, in a season whose
 * weeks have run out.
 */
export type ForecastPoint = number | Opening | 'final' | null

/**
 * What the link holds: null is nothing picked. That is Today in the newest season, but an older one opens on the newest
 * season's week, so one still running needs its own Today said by name.
 */
export type ForecastPick = ForecastPoint | 'today'

/** Full forecast response with per-session data and grand total. */
export interface ForecastResponse {
  year: number
  /** Each session's type by its name, for every season here: by it the page prints the sessions listed by name alone. */
  session_types?: Record<string, string>
  sessions: SessionForecast[]
  grand_total: SessionForecast
  week_number: number | null
  day_offset: number | null
  /** Whether the prior columns are same-point-last-year or last year's final. */
  prior_basis: 'same_point' | 'final' | 'unavailable'
  /** Set with prior_basis 'unavailable' (MG-8): the season's dates could not be read, or none are set. */
  prior_unavailable_reason?: 'season_dates_unreadable' | 'no_registration_anchor' | null
  /** What could not be read, so its columns are blank: the page says so (`forecastNotLoaded`). */
  not_loaded?: Array<'prior' | 'two_year' | 'pairing' | 'maxes'>
  /** Set when Day 1 of an opening was asked for: each season is read at the end of the day after its own. */
  opening?: Opening | null
  /** A past read: the day whose end this season is counted at. */
  as_of_date?: string | null
  /** Same-point reads: the day last year is counted at. */
  prior_as_of_date?: string | null
  /** Keys: camp, quest, teen. */
  section_totals: Record<string, SessionForecast>
  /** By section, what is in no comparison because a season cancelled it; a section with nothing is absent. */
  not_compared?: Record<string, ApiNotCompared>
  /** Of this season and last, the ones with every summer session cancelled: no comparison at all. */
  cancelled_seasons?: number[]
  outside_rows?: Record<string, ForecastOutsideRow[]>
  /**
   * At Camp by program length; null with a session picked, and with no camp sessions in scope. Lengths picked keep
   * their rows alone; one has no total.
   */
  lengths?: { rows: ForecastLengthRow[]; total: ForecastLengthRow | null } | null
  /** The lengths picked: `sessions` and `lengths` hold only their rows, each as it is with none picked. */
  durations?: DurationCategory[]
  /** This year runs no camp session of the length picked, but a teen program that long: no length counts it. */
  length_teens_only?: boolean
}

/** A selectable week in the forecast dropdown, Day 1 of an opening, or Final. */
export interface WeekOption {
  week_number: number
  day_offset: number
  label: string
  is_today: boolean
  opening?: Opening | null
  is_final?: boolean
  /** The openings in this week, newest first; the label has the date ("Early Reg · Dec 3"). */
  openings?: Array<{ opening: Opening; label: string }>
  /** The month a week starts in, which it is listed under. */
  month?: string | null
}
