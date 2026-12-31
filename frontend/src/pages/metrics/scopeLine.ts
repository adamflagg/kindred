/**
 * The line under each Analytics title that says what the page counts (PR 4, pick 1A: it replaces
 * the old subtitle). "2026 · At Camp — Quests and Teens not counted · counted in campers · Summer
 * only: …".
 *
 * Units are board 8's ruling: the plan's wording plus the lead's per-page proposals. A page with
 * no unit clause has none on purpose (a per-session grid, or bands that double-count campers).
 */

import type { MetricsViewMode } from '../../utils/sessionTypePredicates'
import type { DurationCategory } from '../../utils/sessionUtils'
import { pickedSessionName } from '../../utils/sessionName'

/**
 * The end of the line: where the programs outside summer are. Only Forecast shows them (kindred#3696), below its summer
 * total, and only with all of summer picked.
 */
export function outsideSummer(pathname: string, scope: ScopeWords): string {
  if (pathname !== '/analytics/registration/forecast')
    return 'Summer only: Family Camp, B*Mitzvah and winter programs are only on Forecast'
  return scope.label === VIEW_MODE_LABELS.all
    ? 'Weekend and Bay Area programs are below the summer total, never in it'
    : 'Summer only: All Summer also shows the weekend and Bay Area programs'
}

export const DURATION_LABELS: Record<DurationCategory, string> = {
  '1-week': '1 Week',
  '2-week': '2 Week',
  '2.5-week': '2.5 Week',
  '3-week': '3 Week',
  '4-week+': '4 Week+',
}

export const TEEN_TYPE_LABELS: Record<'scit' | 'tli', string> = {
  scit: 'SCIT',
  tli: 'TLI',
}

export const VIEW_MODE_LABELS: Record<MetricsViewMode, string> = {
  all: 'All Summer',
  quests: 'Quests',
  teens: 'Teens',
  sessions: 'At Camp',
}

const VIEW_MODE_LEFT: Record<MetricsViewMode, string | null> = {
  all: null,
  quests: 'At Camp and Teens not counted',
  teens: 'At Camp and Quests not counted',
  sessions: 'Quests and Teens not counted',
}

export interface ScopeWords {
  /** What the picks read together: "At Camp", "Session 2", "At Camp · 2 Week". */
  label: string
  /** What that scope leaves out, or null when it leaves nothing out. */
  left: string | null
  /** The same scope as a noun phrase ("At Camp 3 Week"), where `label` joins its parts with a dot. Only a length has one. */
  follows?: string
}

export interface ScopeInputs {
  viewMode: MetricsViewMode
  selectedSession: { name: string; year?: number | undefined } | undefined
  selectedDuration: DurationCategory | null
  selectedTeenType: 'scit' | 'tli' | null
}

/** Retention reads last year's group; any summer program this year counts as a return (owner, 2026-12-22). */
const RETURN_PAGES = ['/analytics/retention', '/analytics/retention/flow']

/** A length counts camp sessions only, on every page: a teen program can change length in one season (2026-12-22). */
const LENGTH_LEFT = 'other session lengths, Quests and Teens not counted'

/** Who the picks count, without a length: "At Camp", "Session 2", "SCIT". A length counts At Camp. */
export function scopeWho(s: ScopeInputs): string {
  if (s.selectedSession) return pickedSessionName(s.selectedSession)
  if (s.selectedTeenType) return TEEN_TYPE_LABELS[s.selectedTeenType]
  if (s.selectedDuration) return VIEW_MODE_LABELS.sessions
  return VIEW_MODE_LABELS[s.viewMode]
}

/** The picks in words. The title line, the print header and Retention's "follows" read these, the one source. */
export function scopeWords(s: ScopeInputs): ScopeWords {
  if (s.selectedSession)
    return { label: pickedSessionName(s.selectedSession), left: 'other sessions not counted' }
  if (s.selectedTeenType)
    return { label: TEEN_TYPE_LABELS[s.selectedTeenType], left: 'other sessions not counted' }
  if (s.selectedDuration) {
    // The Length picker works with At Camp, and a length is camp sessions only, so a length beside a Quests, Teens or
    // All Summer view in a saved link reads At Camp: the pages count it that way (activeSessionTypes).
    const length = DURATION_LABELS[s.selectedDuration]
    return {
      label: `${VIEW_MODE_LABELS.sessions} · ${length}`,
      follows: `${VIEW_MODE_LABELS.sessions} ${length}`,
      left: LENGTH_LEFT,
    }
  }
  return { label: VIEW_MODE_LABELS[s.viewMode], left: VIEW_MODE_LEFT[s.viewMode] }
}

const CAMPERS = 'counted in campers'
const LAST_YEARS = "counted in last year's campers"

/** Board 8, column "proposed" (the plan's wording where it has one). */
const UNITS: Record<string, string | null> = {
  // Today mixes campers and camper-sessions, so each card names its own unit (#3207 PR 8)
  '/analytics/today': null,
  '/analytics/registration/overview': CAMPERS,
  '/analytics/registration/geo': CAMPERS,
  '/analytics/registration/waitlist': CAMPERS,
  '/analytics/registration/availability': null,
  '/analytics/registration/forecast': null,
  '/analytics/registration/cancellations': CAMPERS,
  '/analytics/registration/day1': CAMPERS,
  '/analytics/retention': null,
  '/analytics/retention/flow': null,
  '/analytics/retention/bunks': LAST_YEARS,
  '/analytics/retention/staff': LAST_YEARS,
  '/analytics/trends': CAMPERS,
  // Applications counts campers and Enrolled camper-sessions, so each view names its own (2026-12-22)
  '/analytics/trends/velocity': null,
  '/analytics/trends/cancellations': 'counted in cancelled camper-sessions',
}

const UNFILTERED = ['/analytics/retention/bunks', '/analytics/retention/staff']

function seasons(pathname: string, year: number): string {
  if (pathname.startsWith('/analytics/retention')) return `${year - 1} → ${year}`
  if (pathname === '/analytics/trends') return `${year - 4}–${year}`
  if (pathname === '/analytics/registration/day1') return `${year - 2}–${year}`
  return String(year)
}

export interface ScopeLine {
  head: string
  left: string | null
  unit: string | null
}

export function scopeLine(pathname: string, year: number, scope: ScopeWords): ScopeLine {
  const unit = UNITS[pathname] ?? null
  if (UNFILTERED.includes(pathname)) {
    return {
      head: `${seasons(pathname, year)} · every ${year - 1} cabin`,
      left: "the session filter doesn't apply here",
      unit,
    }
  }
  if (RETURN_PAGES.includes(pathname)) {
    const last = String(year - 1)
    return {
      head: `${seasons(pathname, year)} · ${scope.label}`,
      left:
        scope.label === 'All Summer'
          ? `follows all of ${last}'s summer campers`
          : `follows ${last}'s ${scope.follows ?? scope.label} campers`,
      unit: `any summer program in ${String(year)} counts as returning`,
    }
  }
  return { head: `${seasons(pathname, year)} · ${scope.label}`, left: scope.left, unit }
}
