/** Types for registration velocity API response */
import type { ApiSeasonsNotCompared } from './api-types'

export interface DailyDataPoint {
  date: string
  day_offset: number
  /** Campers who had applied by this day, each once. */
  gross_enrolled: number
  /** Camper-sessions enrolled on this day; on the cancellation metric, the cancelled count. */
  enrolled: number
  cancelled: number
  daily_new: number
  daily_cancelled: number
}

export interface WeeklyDataPoint {
  week_start: string
  week_end: string
  week_label: string
  week_number: number
  enrolled: number
  /** The week's change in enrolled: `weekly_enrolled` less `weekly_cancelled`, except for a camper who left a session
   * and joined it again later, out in one week and back in another. */
  delta: number
  gross_enrolled: number
  /** Campers who first applied in the week. */
  weekly_new: number
  /** Camper-sessions enrolled in the week. */
  weekly_enrolled: number
  weekly_cancelled: number
  is_partial: boolean
  days_in_week: number
}

export interface VelocityCurve {
  year: number
  session_cm_id: number | null
  session_name: string | null
  gender: string | null
  daily: DailyDataPoint[]
  weekly: WeeklyDataPoint[]
}

export interface PhaseMarker {
  phase: string
  date: string
  label: string
  week_number: number
}

export interface SessionGenderBreakdown {
  session_cm_id: number
  session_name: string | null
  boys_enrolled: number
  girls_enrolled: number
  /** Gender identity split only (#2898 answer #78): each identity group with any campers. */
  by_identity?: Record<string, number>
  /** Everyone who applied to it, by 'M'/'F' or identity group; absent or empty on the cancellation metric. */
  applications?: Record<string, number>
}

/** Which gender Velocity's split reads: the Gender field cabins fill by (default) or gender identity. */
export type GenderBasis = 'field' | 'identity'

export interface PriorYearCancelledSummary {
  year: number
  /** Cancelled by the same registration day as the current year's latest point. */
  cancelled_at_current_week: number | null
  /** Null when the year has no cancellation data (see has_cancellation_data). */
  cancelled_final: number | null
  /** False exactly when cancelled_final is null because the year has no registration records. */
  has_cancellation_data?: boolean
  /** The season shown's cancelled so far without the sessions this year cancelled; null when it is the same. */
  beside?: number | null
}

/** A prior session's figures: enrolled (or cancelled) and applied, on the same registration day and at the end. */
export interface PriorSessionFigures {
  /** Enrolled in it on the same registration day as the current year's latest point. */
  enrolled_at_current_week: number | null
  final_enrolled: number
  /** Campers who had applied to it by that day, and in all; null on the cancellation metric. */
  applications_at_current_week?: number | null
  final_applications?: number | null
}

/** One session's share of a summary that has sessions added in, or what is taken off for campers in more than one. */
export interface PriorSessionPart extends PriorSessionFigures {
  name: string
  /** An embedded session added to the match; false for the match itself. */
  folded: boolean
}

/** What one session compares with in a prior year, the sessions added in included. */
export interface PriorYearSessionSummary extends PriorSessionFigures {
  year: number
  session_name: string | null
  session_cm_id: number | null
  /** The current-year session this prior session is "the same session" as; null = no match, or a length picked. */
  current_session_cm_id?: number | null
  /** Set when embedded sessions of that year were added in: the match first, then each of them, then any repeats. */
  parts?: PriorSessionPart[]
}

/** With a session length picked: whether a season ran a camp session of it. */
interface LengthRan {
  length_not_run?: boolean
  /** With `length_not_run`: only a teen program ran that length. */
  length_teens_only?: boolean
}

/**
 * The season shown, counted without the sessions an earlier one cancelled: what a change against that season reads. The
 * season's own line keeps them.
 */
export interface ThisYearBeside {
  daily: DailyDataPoint[]
  weekly: WeeklyDataPoint[]
  by_gender: VelocityCurve[]
}

export interface PriorYearVelocity extends LengthRan {
  year: number
  daily: DailyDataPoint[]
  weekly: WeeklyDataPoint[]
  /** Value on the same registration day as current_day_offset (enrolled, or cumulative cancelled). */
  at_current_point?: number | null
  /** Campers who had applied by that day; null on the cancellation metric. */
  applications_at_current_point?: number | null
  /** Null when this year cancelled nothing the season shown runs: both sides count everyone. */
  beside?: ThisYearBeside | null
}

/** Cancellation Velocity split by gender: how much of a season's total the gender lines cannot show. */
export interface GenderHistoryGap {
  year: number
  /** The season's total minus the lines' sum: campers with no line of their own. */
  unseen_count: number
}

export interface VelocityResponse extends LengthRan {
  year: number
  /** PR 12 (#98): the viewed season's comparison, same registration day while live, else final. */
  prior_basis?: 'same_point' | 'final' | 'unavailable'
  /** Set with prior_basis 'unavailable' (MG-8): the season's dates could not be read, or none are set. */
  prior_unavailable_reason?: 'season_dates_unreadable' | 'no_registration_anchor' | null
  season_start: string
  combined: VelocityCurve
  by_session: VelocityCurve[]
  by_gender: VelocityCurve[]
  prior_years: PriorYearVelocity[]
  /** By compared season, what the change leaves out because it was cancelled. One with nothing left has no line. */
  not_compared?: Record<number, ApiSeasonsNotCompared>
  prior_year_by_gender: VelocityCurve[]
  /** Which gender `by_gender` reads; absent from older responses = the Gender field. */
  gender_basis?: GenderBasis
  /** Gender identity split: this season's campers with no identity answer, counted by the Gender field. */
  gender_fallback_count?: number
  /** The same count for each compared prior year above 0. */
  prior_year_gender_fallback_counts?: Record<number, number>
  /** Cancellation metric split by gender: this season first, then each compared season. */
  gender_history_gaps?: GenderHistoryGap[]
  phase_markers: PhaseMarker[]
  session_gender_breakdown: SessionGenderBreakdown[]
  cancelled_to_date: number | null
  prior_year_cancelled_to_date: PriorYearCancelledSummary[]
  prior_year_session_summaries: PriorYearSessionSummary[]
  prior_year_season_starts: Record<number, string>
  /** Each compared season's own registration openings; absent from older responses. */
  prior_year_phase_markers?: Record<number, PhaseMarker[]>
  daily: DailyDataPoint[]
  weekly: WeeklyDataPoint[]
  /** Cancellations whose camper is still enrolled in another session of the view. */
  session_swap_count?: number
  /** The campers behind the other cancellations, each counted once. */
  departed_camper_count?: number
  /** Day offset of the current year's latest daily point; null without daily data. */
  current_day_offset?: number | null
  /** Today's day offset while the season is live, else null. Drives the TODAY line. */
  today_day_offset?: number | null
  warnings: string[]
}
