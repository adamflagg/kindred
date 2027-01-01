/**
 * Which of Analytics' controls a page shows, and why one is disabled.
 *
 * PR 4 pick 4B (owner, 2026-10-14): each section shows its own control on every one of its pages.
 * Where the control does nothing, it is disabled with the reason written inside it rather than
 * vanishing, so staff can see it exists and why it is off. That covers the two that used to show
 * and silently do nothing: Compare on Day 1, and Expanded analysis on Trends › Cancellations.
 *
 * On an empty season (board 9 A) the page body is the empty state, so every control that would
 * otherwise work reads "no {year} enrollments yet". The session picker stays live: filtering an
 * empty season is harmless, and it is where staff go first once sign-ups arrive.
 */

import { isMainOrEmbedded, type MetricsViewMode } from '../../utils/sessionTypePredicates'
import { getSessionLengthCategory, type DurationCategory } from '../../utils/sessionUtils'
import type { SeveralWords } from '../../pages/metrics/scopeLine'
import { lengthPhrase } from '../../utils/noProgramIn'
import {
  REGISTRATION_SUB_NAV,
  RETENTION_SUB_NAV,
  TRENDS_SUB_NAV,
} from '../../pages/metrics/metricsNav'

export type ControlState =
  | { shown: false; reason: null }
  /** reason null = working; a string = disabled, and the string is written inside the control. */
  | { shown: true; reason: string | null }

export interface MetricsControls {
  compare: ControlState
  expanded: ControlState
  teen: ControlState
  /**
   * The Length picker (the second of Analytics' two session pickers). It works with At Camp only; picked
   * anything else it is greyed with the reason written inside. Not shown on Bunk and Staff Analysis, where
   * one greyed face reads both pickers (`pickerUsed`).
   */
  length: ControlState
  /** False on Bunk and Staff Analysis, which read every cabin unfiltered. */
  pickerUsed: boolean
}

/**
 * What the first picker holds, as far as Length is concerned: At Camp (or At Camp with a length), one camp session
 * (with its own length in words, "2 weeks", null when its dates give none), or anything else.
 */
export type LengthScope =
  { kind: 'camp' } | { kind: 'session'; length: string | null } | { kind: 'other' }

interface Inputs {
  scopeHasTeens: boolean
  /** The viewed season when it has no countable rows, else null. */
  emptyYear: number | null
  /** Defaults to At Camp. */
  lengthScope?: LengthScope | undefined
}

const HIDDEN: ControlState = { shown: false, reason: null }

/** Registration's pages with no Compare. */
export const COMPARE_OFF = [
  '/analytics/registration/forecast',
  '/analytics/registration/availability',
  '/analytics/registration/day1',
]
const EXPANDED_OFF = ['/analytics/trends/velocity', '/analytics/trends/cancellations']
/** Where a picked length only filters the session table: By program length, beside it, compares the length whole. */
export const LENGTH_ONLY_FILTERS = ['/analytics/today', '/analytics/registration/forecast']

export const UNFILTERED = ['/analytics/retention/bunks', '/analytics/retention/staff']

/** The sub-nav label of the page at `pathname`, for "not on {page}". */
function pageLabel(pathname: string): string {
  const item = [...REGISTRATION_SUB_NAV, ...RETENTION_SUB_NAV, ...TRENDS_SUB_NAV].find(
    (i) => i.path === pathname
  )
  return item?.label ?? 'this page'
}

interface LengthScopeInputs {
  selectedSessionCmId: number | null
  selectedSession: { session_type: string; start_date: string; end_date: string } | undefined
  selectedTeenType: 'scit' | 'tli' | null
  selectedDuration: DurationCategory | null
  viewMode: MetricsViewMode | null
  several?: SeveralWords | null
}

/**
 * What the first picker holds, read the way the pages count it: a session (or teen program) in a saved link beside a
 * length wins, then a length (counted as At Camp whatever view the link names), then the view.
 */
export function lengthScopeOf(s: LengthScopeInputs): LengthScope {
  // Several lengths are At Camp's; anything else picked together has no one length
  if (s.several) return { kind: s.several.lengths ? 'camp' : 'other' }
  if (s.selectedSessionCmId !== null) {
    const session = s.selectedSession
    // Not loaded yet, or an id this season lacks: the Who picker reads At Camp then (scopeWho), so Length agrees.
    if (session === undefined) return { kind: 'camp' }
    if (!isMainOrEmbedded(session)) return { kind: 'session', length: null }
    const category = getSessionLengthCategory(session.start_date, session.end_date)
    return { kind: 'session', length: category === 'unknown' ? null : lengthPhrase(category) }
  }
  if (s.selectedTeenType) return { kind: 'other' }
  if (s.selectedDuration) return { kind: 'camp' }
  return s.viewMode === 'sessions' ? { kind: 'camp' } : { kind: 'other' }
}

function lengthOffReason(scope: LengthScope): string | null {
  if (scope.kind === 'camp') return null
  if (scope.kind === 'session' && scope.length !== null) return scope.length
  return 'At Camp only'
}

export function metricsControls(
  pathname: string,
  { scopeHasTeens, emptyYear, lengthScope = { kind: 'camp' } }: Inputs
): MetricsControls {
  const label = pageLabel(pathname)
  const unfiltered = UNFILTERED.includes(pathname)
  const emptyReason = emptyYear !== null ? `no ${emptyYear} enrollments yet` : null

  const control = (inSection: boolean, offReason: string | null): ControlState => {
    if (!inSection) return HIDDEN
    return { shown: true, reason: offReason ?? emptyReason }
  }

  return {
    compare: control(
      pathname.startsWith('/analytics/registration'),
      COMPARE_OFF.includes(pathname) ? `not on ${label}` : null
    ),
    expanded: control(
      pathname.startsWith('/analytics/trends'),
      EXPANDED_OFF.includes(pathname) ? `not on ${label}` : null
    ),
    teen: control(
      pathname.startsWith('/analytics/retention'),
      unfiltered ? `not on ${label}` : scopeHasTeens ? null : 'needs Teens or All Summer'
    ),
    length: unfiltered ? HIDDEN : { shown: true, reason: lengthOffReason(lengthScope) },
    pickerUsed: !unfiltered,
  }
}
