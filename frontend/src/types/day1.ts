import type { ApiSeasonsNotCompared, ApiTodayPriorPart } from './api-types'

export interface Day1CategoryCounts {
  count: number
}

export interface Day1Category {
  category: 'at_camp' | 'quest' | 'teen'
  label: string
  count: number
}

export interface Day1TierData {
  tier: 'priority' | 'early' | 'open'
  tier_label: string
  date: string
  window_start: string
  window_end: string
  categories: Day1Category[]
  total: Day1CategoryCounts
  approximate: boolean
}

export interface Day1YearData {
  year: number
  tiers: Day1TierData[]
  /** With one session picked: the embedded sessions added to its match that season, each with its own count. */
  added_in?: ApiTodayPriorPart[]
  /** The season shown without the sessions this one cancelled: its side of the change. Absent: everybody. */
  this_year?: Day1TierData[] | null
  /** What the two seasons leave out of their change, because one of them cancelled it. */
  not_compared?: ApiSeasonsNotCompared | null
}

export interface Day1Response {
  year: number
  tiers: Day1TierData[]
  prior_years: Day1YearData[]
}
