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
import { groupOf, isSeveral, type AnalyticsPick, type PickGroup } from '../../utils/analyticsPick'
import { andList } from '../../utils/andList'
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
  viewMode: MetricsViewMode | null
  selectedSession: { name: string; year?: number | undefined } | undefined
  selectedDuration: DurationCategory | null
  selectedTeenType: 'scit' | 'tli' | null
  /** Several things picked at once: the fields above are then null. */
  several?: SeveralWords | null
}

/** Several things picked at once, in words (#3513). */
export interface SeveralWords {
  /** Each by its own name, in the picker's order. */
  names: readonly string[]
  /** What they leave out. */
  left: string | null
  /** They are lengths of At Camp. */
  lengths?: true
}

/** A length counts camp sessions only, on every page: a teen program can change length in one season (2026-12-22). */
const LENGTH_LEFT = 'other session lengths, Quests and Teens not counted'

const GROUP_LABELS: Record<PickGroup, string> = {
  camp: VIEW_MODE_LABELS.sessions,
  quests: VIEW_MODE_LABELS.quests,
  ...TEEN_TYPE_LABELS,
}
const OTHERS_LEFT = 'other sessions not counted'

interface NamedSession {
  cm_id: number
  name: string
  session_type: string
  year?: number | undefined
}

/** The words for a pick of several things. `sessions` are the season's own, in the picker's order. */
export function severalWords(pick: AnalyticsPick, sessions: readonly NamedSession[]): SeveralWords {
  if (pick.lengths.length > 0) {
    return { names: pick.lengths.map((d) => DURATION_LABELS[d]), left: LENGTH_LEFT, lengths: true }
  }
  const whole = (g: PickGroup) => pick.groups.includes(g)
  const allTeens = whole('scit') && whole('tli')
  const one = (g: PickGroup) =>
    whole(g)
      ? [GROUP_LABELS[g]]
      : sessions
          .filter((s) => pick.sessions.includes(s.cm_id) && groupOf(s.session_type) === g)
          .map(pickedSessionName)
  const names = [
    ...one('camp'),
    ...one('quests'),
    ...(allTeens ? [VIEW_MODE_LABELS.teens] : [...one('scit'), ...one('tli')]),
  ]
  // The season's list is still on its way
  const unnamed = pick.sessions.filter((id) => !sessions.some((s) => s.cm_id === id)).length
  if (unnamed > 0) names.push(`${String(unnamed)} session${unnamed === 1 ? '' : 's'}`)
  const groupsAlone = pick.sessions.length === 0 && whole('scit') === whole('tli')
  const missing = [
    ...(whole('camp') ? [] : [VIEW_MODE_LABELS.sessions]),
    ...(whole('quests') ? [] : [VIEW_MODE_LABELS.quests]),
    ...(allTeens ? [] : [VIEW_MODE_LABELS.teens]),
  ]
  return { names, left: groupsAlone ? `${missing.join(' and ')} not counted` : OTHERS_LEFT }
}

/** What a single whole group is called as a view; At Camp for a session, a teen program and a length. */
function viewOf(pick: AnalyticsPick): MetricsViewMode {
  if (pick.sessions.length > 0) return 'sessions'
  if (pick.groups.includes('quests')) return pick.groups.length > 1 ? 'all' : 'quests'
  return pick.groups.length > 1 ? 'teens' : 'sessions'
}

/**
 * The pick by what it is: the one session, teen program, length or group picked, each null while something else, or
 * several things (`several`), are picked.
 */
export function namedPick<T extends NamedSession>(pick: AnalyticsPick, sessions: readonly T[]) {
  const several = isSeveral(pick) ? severalWords(pick, sessions) : null
  const [group] = pick.groups
  const onlyGroup = pick.groups.length === 1 && pick.sessions.length === 0 ? group : undefined
  const selectedSessionCmId = several === null ? (pick.sessions[0] ?? null) : null
  return {
    several,
    selectedSessionCmId,
    selectedSession: sessions.find((s) => s.cm_id === selectedSessionCmId),
    selectedDuration: several === null ? (pick.lengths[0] ?? null) : null,
    selectedTeenType: onlyGroup === 'scit' || onlyGroup === 'tli' ? onlyGroup : null,
    viewMode: several === null ? viewOf(pick) : null,
  }
}

/** How much a picker's button holds: past it the row with the tabs would grow. */
const FACE_ROOM = 24

/** The Length button's words. */
export function lengthFace(pick: AnalyticsPick): string {
  return pick.lengths.length === 0
    ? 'All lengths'
    : faceOf(pick.lengths.map((d) => DURATION_LABELS[d]))
}

/** Names on a picker's button: two while they are short, else the first, and how many more. */
export function faceOf(names: readonly string[]): string {
  const [first = '', second] = names
  if (second === undefined) return first
  const two = `${first}, ${second}`
  const shown = two.length <= FACE_ROOM ? 2 : 1
  const more = names.length - shown
  return `${shown === 2 ? two : first}${more > 0 ? ` +${String(more)}` : ''}`
}

/** Retention reads last year's group; any summer program this year counts as a return (owner, 2026-12-22). */
const RETURN_PAGES = ['/analytics/retention', '/analytics/retention/flow']

/** Who the picks count, without a length: "At Camp", "Session 2", "SCIT". A length counts At Camp. */
export function scopeWho(s: ScopeInputs): string {
  if (s.several && !s.several.lengths) return faceOf(s.several.names)
  if (s.selectedSession) return pickedSessionName(s.selectedSession)
  if (s.selectedTeenType) return TEEN_TYPE_LABELS[s.selectedTeenType]
  if (s.selectedDuration) return VIEW_MODE_LABELS.sessions
  return VIEW_MODE_LABELS[s.viewMode ?? 'sessions']
}

/** The picks in words. The title line, the print header and Retention's "follows" read these, the one source. */
export function scopeWords(s: ScopeInputs): ScopeWords {
  if (s.several) {
    const { names, left, lengths } = s.several
    if (!lengths) return { label: names.join(' + '), left }
    return {
      label: `${VIEW_MODE_LABELS.sessions} · ${names.join(' + ')}`,
      follows: `${VIEW_MODE_LABELS.sessions} ${andList(names)}`,
      left,
    }
  }
  if (s.selectedSession) return { label: pickedSessionName(s.selectedSession), left: OTHERS_LEFT }
  if (s.selectedTeenType) return { label: TEEN_TYPE_LABELS[s.selectedTeenType], left: OTHERS_LEFT }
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
  const view = s.viewMode ?? 'sessions'
  return { label: VIEW_MODE_LABELS[view], left: VIEW_MODE_LEFT[view] }
}

/** How many of several names a file's own name holds. */
const FILE_NAMES = 4

/** What a downloaded file's name says was picked: every name while they are few. */
export function fileWords(s: ScopeInputs): string {
  if (!s.several) return scopeWords(s).label
  const { names, lengths } = s.several
  const fit = names.length <= FILE_NAMES ? names.length : FILE_NAMES - 1
  const more = names.length - fit
  return [
    ...(lengths ? [VIEW_MODE_LABELS.sessions] : []),
    ...names.slice(0, fit),
    ...(more > 0 ? [`and ${String(more)} more`] : []),
  ].join(' ')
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
