/**
 * A session's name, in one of THREE forms (owner, 2026-12-23, kindred#2790).
 *
 *   sessionName(name, sessionType, form, year)
 *
 * THE ONE ENTRY POINT for printing a session's name. Every call says which form it wants, what type the session is and
 * which season it belongs to.
 *
 * | form    | what it is                                                   | for example                             |
 * |---------|--------------------------------------------------------------|-----------------------------------------|
 * | `full`  | that season's own CampMinder name, untouched                 | "Family Camp 1: Memorial Day Weekend"   |
 * | `short` | the short name staff gave it that season, else CampMinder's  | "Session 2", "AG 2 (7-8)"               |
 * | `tiny`  | the tiny one, for a cell with no room, else the short one    | "S2", "AG 2", "FC1"                     |
 *
 * The names staff give stand on the session's own record (`camp_sessions.short_name`, `tiny_name`), and
 * `SessionNamesGate` reads every season's before a page draws. Up to 2027 the old rule (`sessionNameRule.ts`) names a
 * session that has none. `bunking/session_name.py` makes the same choice for what the server prints.
 *
 * Two sessions of one season that would print the same both use the next longer form: `seasonSessionNames`. A page that
 * lists several sessions of a season goes through it. A name staff gave never moves: no other session has it.
 *
 * What needs the session's RECORD stays out of here, in `sessionDisplay.ts`: what a missing name reads as, and an
 * all-gender cabin that reads as its parent session.
 */

import { namesApart } from './namesApart'
import { storedNames } from './sessionNameBook'
import { LAST_RULE_SEASON, ruleName } from './sessionNameRule'

/** Every form, longest first. A closed set: add one only with an owner ruling. */
export const SESSION_NAME_FORMS = ['full', 'short', 'tiny'] as const

export type SessionNameForm = (typeof SESSION_NAME_FORMS)[number]

/** The name staff gave the session in this form, or '' where it has none to print. */
function ownName(name: string, sessionType: string, form: 'short' | 'tiny', year: number): string {
  const { short, tiny } = storedNames(year, name)
  if (form === 'short' || tiny) return form === 'short' ? short : tiny
  // The one-time fill leaves out a tiny name two sessions share ("AG 2"). A short name that is still the rule's says
  // nobody typed one here, so the rule's tiny name goes on too.
  return year <= LAST_RULE_SEASON && short === ruleName(name, sessionType, 'short') ? '' : short
}

/**
 * A session's name in one form.
 *
 * @param name The session's name as CampMinder stores it. An empty one stays empty.
 * @param sessionType Its `session_type`. A row whose read carries none has to be given one, not guessed from the name.
 * @param form Which of the three; see the table at the top of this file.
 * @param year The season the session belongs to, which is not always the one the page shows.
 */
export function sessionName(
  name: string,
  sessionType: string,
  form: SessionNameForm,
  year: number
): string {
  if (!name || form === 'full') return name
  const own = ownName(name, sessionType, form, year)
  if (own) return own
  return year <= LAST_RULE_SEASON ? ruleName(name, sessionType, form) : name
}

/**
 * A session's name in a detail table, which keeps CampMinder's full ones, except that a camp session goes by the name
 * staff gave it: the chart or table beside it does too, and its CampMinder name says no more.
 */
export function detailSessionName(name: string, year: number): string {
  const { short, camp } = storedNames(year, name)
  return camp && short ? short : name
}

/**
 * What Analytics calls the session its picker holds, a camp session or a quest: in the picker, the line under each page
 * title, the print header, every sentence that repeats the pick, and Session Flow's boxes. It is the short name staff
 * typed for the session's own season, else CampMinder's. A stored name the old rule makes too was put there by the
 * one-time fill, not typed.
 */
export function pickedSessionName({
  name,
  year,
}: {
  readonly name: string
  readonly year?: number | undefined
}): string {
  if (year === undefined) return name
  const { short, type } = storedNames(year, name)
  const typed = year > LAST_RULE_SEASON || short !== ruleName(name, type, 'short')
  return short && typed ? short : name
}

/** What the clash rule reads: any session's name and type. */
export interface TypedSessionName {
  readonly name: string
  readonly session_type: string
}

/** An Analytics row's session, as the functions here read one. */
export const namedRow = (row: {
  session_name: string
  session_type?: string | null | undefined
}): TypedSessionName => ({ name: row.session_name, session_type: row.session_type ?? '' })

/**
 * A session's names from `form` up, shortest first: what `namesApart` climbs. It ends at one staff gave, which no other
 * session has. An Adult Reg session's goes on: it is its weekend's, and a second one of that weekend has it too. A step
 * shorter than the first is no longer name and is left out: the all-gender cabin of Taste of Camp is "Taste", but only
 * "AG" in the short form.
 */
export function sessionNameLadder(
  { name, session_type }: TypedSessionName,
  form: SessionNameForm,
  year: number
): string[] {
  const names: string[] = []
  for (const f of SESSION_NAME_FORMS.slice(0, SESSION_NAME_FORMS.indexOf(form) + 1).toReversed()) {
    const next = sessionName(name, session_type, f, year)
    if (f !== 'full' && next.length < (names[0]?.length ?? 0)) continue
    names.push(next)
    if (f !== 'full' && session_type !== 'family_adult' && ownName(name, session_type, f, year))
      break
  }
  return names
}

/**
 * One season's sessions, each in `form`, except that two that would print the same both use the next longer form:
 * tiny, then short, then full (owner, 2026-12-23, #2790). In the order given.
 */
export function seasonSessionNames(
  sessions: readonly TypedSessionName[],
  form: SessionNameForm,
  year: number
): string[] {
  return namesApart(sessions.map((s) => sessionNameLadder(s, form, year)))
}

/** Names a season's sessions one at a time. */
export type SessionNamer = (session: TypedSessionName) => string

/** The clash rule over a season, for a page with words of its own: `ladder` is a session's names, shortest first. */
export function namerBy(
  season: readonly TypedSessionName[],
  ladder: (session: TypedSessionName) => readonly string[]
): SessionNamer {
  const names = namesApart(season.map(ladder))
  const byName = new Map(season.map((s, i) => [s.name, names[i]]))
  return (s) => byName.get(s.name) ?? ladder(s)[0] ?? ''
}

/** `seasonSessionNames` for a page that prints a season's sessions one at a time. One not in `season` prints in `form`. */
export const seasonNamer = (
  season: readonly TypedSessionName[],
  form: SessionNameForm,
  year: number
): SessionNamer => namerBy(season, (s) => sessionNameLadder(s, form, year))

/**
 * The short form of a session that a read lists by its name alone, by the types the same read gives (`session_types`).
 * A line that is no session ("in more than one") has no type, and stays as it is.
 */
export function listedSessionName(
  name: string,
  types: Readonly<Record<string, string>>,
  year: number
): string {
  const type = types[name]
  return type === undefined ? name : sessionName(name, type, 'short', year)
}
