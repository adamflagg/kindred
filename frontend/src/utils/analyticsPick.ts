/**
 * What the two Analytics pickers hold (#3513): whole groups and single sessions together, or At Camp with lengths. The
 * Campers list's session picker holds one too, without a length.
 *
 * One value, and one place that reads it from the address, writes it there and turns it into what the server is asked
 * for. A single pick keeps the address and the request it always had, so every old link works. The order things were
 * ticked in never matters: each list is kept sorted.
 *
 * In the address a mix is `?session=` with a comma list of group names and session ids (`session=quests,1002,1004`),
 * and several lengths are `?duration=2-week,3-week`. One group alone stays `?view=` / `?teen=`.
 */
import {
  AT_CAMP_TYPES,
  LENGTH_SESSION_TYPES,
  QUEST_SESSION_TYPES,
  SUMMER_CAMP_TYPES,
  TEEN_PROGRAM_TYPES,
} from './sessionTypePredicates'
import { DURATION_CATEGORIES, type DurationCategory } from './sessionUtils'

/** A group of the picker that can be picked whole. Teens is its two programs. */
export const PICK_GROUPS = ['camp', 'quests', 'scit', 'tli'] as const
export type PickGroup = (typeof PICK_GROUPS)[number]

export interface AnalyticsPick {
  readonly groups: readonly PickGroup[]
  /** Single sessions, by CampMinder ID. */
  readonly sessions: readonly number[]
  /** Only with At Camp alone: a length counts camp sessions. */
  readonly lengths: readonly DurationCategory[]
}

/** One value, or several of them: one is asked for exactly as before several could be picked. */
export type OneOrMore<T> = T | readonly T[]

/** The sessions picked, with the session types picked whole beside them: `1002`, or `[1002, 1004, 'quest']`. */
export type PickedSessions = OneOrMore<number | string>

export const AT_CAMP_PICK: AnalyticsPick = { groups: ['camp'], sessions: [], lengths: [] }

/** What the Campers list starts from. */
export const ALL_SUMMER_PICK: AnalyticsPick = { groups: PICK_GROUPS, sessions: [], lengths: [] }

const SESSION_PARAM = 'session'
const VIEW_PARAM = 'view'
const TEEN_PARAM = 'teen'
const DURATION_PARAM = 'duration'

export const PICK_PARAMS = [SESSION_PARAM, VIEW_PARAM, TEEN_PARAM, DURATION_PARAM] as const

const GROUP_TYPES: Record<PickGroup, readonly string[]> = {
  camp: AT_CAMP_TYPES,
  quests: QUEST_SESSION_TYPES,
  scit: ['scit'],
  tli: ['tli'],
}

/** The groups one `?view=` or `?teen=` stands for. */
const VIEWS: ReadonlyArray<{ param: string; value: string; groups: readonly PickGroup[] }> = [
  { param: VIEW_PARAM, value: 'all', groups: PICK_GROUPS },
  { param: VIEW_PARAM, value: 'quests', groups: ['quests'] },
  { param: VIEW_PARAM, value: 'teens', groups: ['scit', 'tli'] },
  { param: TEEN_PARAM, value: 'scit', groups: ['scit'] },
  { param: TEEN_PARAM, value: 'tli', groups: ['tli'] },
]

const sameList = <T>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((v, i) => v === b[i])

/** The pick with each list in its own order and nothing twice. */
export function sortedPick(pick: AnalyticsPick): AnalyticsPick {
  return {
    groups: PICK_GROUPS.filter((g) => pick.groups.includes(g)),
    sessions: [...new Set(pick.sessions)].sort((a, b) => a - b),
    lengths: DURATION_CATEGORIES.filter((d) => pick.lengths.includes(d)),
  }
}

export function samePick(a: AnalyticsPick, b: AnalyticsPick): boolean {
  return (
    sameList(a.groups, b.groups) &&
    sameList(a.sessions, b.sessions) &&
    sameList(a.lengths, b.lengths)
  )
}

const listed = (param: string | null) => (param ?? '').split(',').filter((part) => part !== '')

/**
 * The address's pick. A session is read before a teen program, that before a length, and that before a view. `rest` is
 * what the page shows when the address names none.
 */
export function readPick(
  params: URLSearchParams,
  rest: AnalyticsPick = AT_CAMP_PICK
): AnalyticsPick {
  const parts = listed(params.get(SESSION_PARAM))
  const mix = sortedPick({
    groups: PICK_GROUPS.filter((g) => parts.includes(g)),
    sessions: parts.map((part) => parseInt(part, 10)).filter((id) => !isNaN(id)),
    lengths: [],
  })
  if (mix.groups.length + mix.sessions.length > 0) return mix
  const view = (param: string) =>
    VIEWS.find((v) => v.param === param && v.value === params.get(param))?.groups
  const teen = view(TEEN_PARAM)
  if (teen) return { ...AT_CAMP_PICK, groups: teen }
  const lengths = listed(params.get(DURATION_PARAM))
  const picked = DURATION_CATEGORIES.filter((d) => lengths.includes(d))
  if (picked.length > 0) return { ...AT_CAMP_PICK, lengths: picked }
  return { ...AT_CAMP_PICK, groups: view(VIEW_PARAM) ?? rest.groups }
}

/** Write the pick over whatever the address picked before; `rest`, as in `readPick`, needs no word. */
export function writePick(
  params: URLSearchParams,
  unsorted: AnalyticsPick,
  rest: AnalyticsPick = AT_CAMP_PICK
): void {
  const pick = sortedPick(unsorted)
  for (const param of PICK_PARAMS) params.delete(param)
  if (pick.lengths.length > 0) {
    params.set(DURATION_PARAM, pick.lengths.join(','))
  } else if (pick.sessions.length > 0) {
    params.set(SESSION_PARAM, [...pick.groups, ...pick.sessions].join(','))
  } else if (!samePick(pick, rest)) {
    const view = VIEWS.find((v) => sameList(v.groups, pick.groups))
    if (view) params.set(view.param, view.value)
    else params.set(SESSION_PARAM, pick.groups.join(','))
  }
}

/** A link to another Analytics page: it keeps the season and the pick, and nothing else of this page. */
export function keepPick(path: string, search: string): string {
  const from = new URLSearchParams(search)
  const kept = new URLSearchParams()
  for (const param of ['year', ...PICK_PARAMS]) {
    const value = from.get(param)
    if (value) kept.set(param, value)
  }
  return kept.size > 0 ? `${path}?${kept.toString()}` : path
}

/** Whether more than one thing is picked. Teens and All Summer are one: each has a row of its own. */
export function isSeveral(pick: AnalyticsPick): boolean {
  if (pick.lengths.length > 0) return pick.lengths.length > 1
  if (pick.sessions.length > 0) return pick.sessions.length + pick.groups.length > 1
  return pick.groups.length > 1 && !VIEWS.some((v) => sameList(v.groups, pick.groups))
}

/**
 * The session types a page reads. Beside a single session they are every camp type, as they always were (the server
 * applies types and sessions together), and the teen programs picked with it.
 */
export function pickTypes(pick: AnalyticsPick): readonly string[] {
  if (pick.lengths.length > 0) return LENGTH_SESSION_TYPES
  const types = pick.groups.flatMap((g) => GROUP_TYPES[g])
  if (pick.sessions.length === 0) return types
  return [...SUMMER_CAMP_TYPES, ...TEEN_PROGRAM_TYPES.filter((t) => types.includes(t))]
}

/** What the server is asked for beside those types: the sessions with the whole kinds beside them, or the lengths. */
export function sentPick(pick: AnalyticsPick): {
  sessionCmId?: PickedSessions
  duration?: OneOrMore<DurationCategory>
} {
  const [onlyLength] = pick.lengths
  if (onlyLength !== undefined) {
    return { duration: pick.lengths.length === 1 ? onlyLength : pick.lengths }
  }
  const [onlySession] = pick.sessions
  if (onlySession === undefined) return {}
  if (pick.sessions.length + pick.groups.length === 1) return { sessionCmId: onlySession }
  return { sessionCmId: [...pick.sessions, ...pick.groups.flatMap((g) => GROUP_TYPES[g])] }
}

/** Put what `sentPick` says into a request: each session and each length once, and the whole kinds in one list. */
export function sendPick(
  params: URLSearchParams,
  picked: {
    sessionCmId?: PickedSessions | null | undefined
    duration?: OneOrMore<string> | null | undefined
  }
): void {
  const parts = [picked.sessionCmId ?? []].flat()
  for (const id of parts) if (typeof id === 'number') params.append('session_cm_id', String(id))
  const kinds = parts.filter((part) => typeof part === 'string')
  if (kinds.length > 0) params.set('whole_types', kinds.join(','))
  for (const length of [picked.duration ?? []].flat()) if (length) params.append('duration', length)
}

/** The group a session belongs to, null for a type the pickers do not hold. */
export function groupOf(sessionType: string): PickGroup | null {
  return PICK_GROUPS.find((g) => GROUP_TYPES[g].includes(sessionType)) ?? null
}

/**
 * The pick against the season's own sessions: one inside a group picked whole goes with it, and a teen session is read
 * as its program, which is how teens are picked. The same pick when neither happens.
 */
export function settlePick(
  pick: AnalyticsPick,
  sessions: ReadonlyArray<{ cm_id: number; session_type: string }>
): AnalyticsPick {
  const groupById = new Map(sessions.map((s) => [s.cm_id, groupOf(s.session_type)]))
  const teens = pick.sessions.flatMap((id) => {
    const group = groupById.get(id)
    return group === 'scit' || group === 'tli' ? [group] : []
  })
  const groups = [...pick.groups, ...teens]
  const kept = pick.sessions.filter((id) => {
    const group = groupById.get(id)
    return group == null || !groups.includes(group)
  })
  if (kept.length === pick.sessions.length) return pick
  return sortedPick({ ...pick, groups, sessions: kept })
}
