/**
 * A session's name, in one of THREE forms (owner, 2026-12-23, kindred#2790).
 *
 *   sessionName(name, sessionType, form)
 *
 * THE ONE ENTRY POINT for printing a session's name. Every call says which form it wants and what type the session
 * is; the type decides the rule, never the words in the name.
 *
 * | form    | camp            | all-gender cabin                                | weekend                                    |
 * |---------|-----------------|-------------------------------------------------|--------------------------------------------|
 * | `full`  | "Session 2"     | "All-Gender Cabin-Session 2 (7th & 8th grades)" | "Family Camp 1: Memorial Day Weekend"      |
 * | `short` | "Session 2"     | "AG 2 (7-8)"                                    | "Family Camp 1", "Women's Weekend"         |
 * | `tiny`  | "S2", "Taste 2" | "AG 2"                                          | "FC1", "WW", "WFC"                         |
 *
 * `full` is that season's own CampMinder name, untouched. `short` drops what a reader does not need: a weekend's theme
 * (it moves between numbers from year to year), an adult weekend's nights or fee, a class's long wording. `tiny` is for
 * a cell with no room.
 *
 * `tiny` ABBREVIATES ONLY WHAT CAMPMINDER NUMBERED OR THE OWNER MAPPED (kindred#2393, and his 2026-10-09 list on
 * #2790). A name neither covers, such as a new weekend, prints whole. Never invent one: an invented abbreviation is how
 * a page starts disagreeing with CampMinder about what a session is called.
 *
 * Two sessions of one season that would print the same both use the next longer form: `seasonSessionNames`. A page that
 * lists several sessions of a season goes through it.
 *
 * What needs the session's RECORD stays out of here, in `sessionDisplay.ts`: what a missing name reads as, and an
 * all-gender cabin that reads as its parent session.
 *
 * `bunking/session_name.py` prints the tiny form on solver runs; both run `tests/fixtures/session_name_cases.json`.
 */

import { namesApart } from './namesApart'
import {
  adultWeekendLabel,
  adultWeekendTitle,
  shortWeekendName,
  weekendLabel,
  weekendTitle,
} from '../components/weekend/weekendNames'

/** Every form, longest first. A closed set: add one only with an owner ruling. */
export const SESSION_NAME_FORMS = ['full', 'short', 'tiny'] as const

export type SessionNameForm = (typeof SESSION_NAME_FORMS)[number]

/** The programs that have a rule of their own. Any other type (main, embedded) reads as a camp session. */
type Program =
  | 'camp'
  | 'ag'
  | 'quest'
  | 'teen'
  | 'family'
  | 'family_adult'
  | 'adult'
  | 'bmitzvah'
  | 'hebrew'
  | 'school'
  | 'other'

type Render = (name: string) => string

const raw: Render = (name) => name

function looksTaste(name: string): boolean {
  return name.toLowerCase().includes('taste')
}

/**
 * `short` for AG — "AG 2 (7-9)", "AG 4 (6-7)", "AG B". A name that does not look AG comes back whole: a cabin named as
 * its parent session is "Session 2".
 */
const agShort: Render = (name) => {
  if (!/gender|\bag[\s-]/i.test(name)) return name
  const sessionId = name.match(/session\s*(\w+)/i)?.[1] ?? ''
  const grades = name.match(/(\d+)\w*\s*[-–&]\s*(\d+)\w*\s*grades?\b/i)
  const gradeRange = grades ? ` (${grades[1]}-${grades[2]})` : ''
  return sessionId ? `AG ${sessionId}${gradeRange}` : `AG${gradeRange}`
}

/**
 * `tiny` for Taste of Camp — "Taste 2" for a split cohort, else "Taste". The
 * 1-2 digit match (with a space before it) keeps a 4-digit year suffix from
 * reading as a cohort.
 */
const tasteTiny: Render = (name) => {
  const cohortMatch = name.match(/\s(\d{1,2})\s*$/)
  return cohortMatch ? `Taste ${cohortMatch[1]}` : 'Taste'
}

/**
 * `tiny` for a camp session — "Taste 2", "S2", "S2a" (#2790); then any number; then the first word. The "S" goes only
 * on a "Session N" match: a bare number pulled out of some other name is not a session number.
 */
const campTiny: Render = (name) => {
  if (looksTaste(name)) return tasteTiny(name)
  const sessionMatch = name.match(/Session\s*(\d+[a-z]?)/i)?.[1]
  if (sessionMatch) return `S${sessionMatch}`
  return name.match(/(\d+[a-z]?)/)?.[1] ?? name.split(' ')[0] ?? name
}

/** `short` for a quest — the backticks CampMinder has round "n" in "Surf `n` Turf" are dropped. "H20" keeps its zero. */
const questShort: Render = (name) => name.replace(/`n`/g, 'n')

/** `tiny` for AG (#2790) — "AG 2", "AG B": the AG session's own number. Taste of Camp's cabin is "Taste". */
const agTiny: Render = (name) => {
  if (looksTaste(name)) return tasteTiny(name)
  const sessionId = name.match(/session\s*(\w+)/i)?.[1]
  return sessionId ? `AG ${sessionId}` : 'AG'
}

/** A name's identity — the part before a colon. What an unmapped name reads as. */
const whole: Render = (name) => shortWeekendName(name)

/**
 * A mapping key: the identity with a trailing parenthetical dropped, lowercased,
 * punctuation gone — so "Surf `n` Turf Quest" and "Teen Winter Retreat
 * (December)" find their entries, and nothing keys on the camp's own name.
 */
function mapKey(name: string): string {
  return adultWeekendTitle(name)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** A tiny map lookup; an unmapped name reads whole, never invented. */
function mapped(map: Readonly<Record<string, string>>): Render {
  return (name) => map[mapKey(name)] ?? whole(name)
}

/** The quests the owner named (2026-10-09, #2790). An unmapped quest reads whole. */
const questTiny = mapped({
  northwestcanadaquest: 'NW Canada',
  questh20: 'H20',
  rockandriverquest: 'Rock & River',
  sierraslamquest: 'Sierra Slam',
  surfnturfquest: 'Surf n Turf',
  tasteofquest: 'Taste Quest',
  womenofthewildquest: 'WotW',
})

/**
 * CIT, SIT, TLI and TWR (owner, 2026-10-09, #2790). An unmapped name reads
 * whole INCLUDING its colon part: "TLI: Camp to Portland" cut at the colon
 * would be "TLI" — the mapped label, for a different session.
 */
const TEEN_TINY: Readonly<Record<string, string>> = {
  counselorintraining: 'CIT',
  specialistintraining: 'SIT',
  teenleadershipinstitute: 'TLI',
  teenwinterretreat: 'TWR',
}
const teenTiny: Render = (name) => TEEN_TINY[mapKey(name)] ?? name.trim()

/** "Year 1" / "Year 2" of a B*Mitzvah name. */
function bmitzvahYear(name: string): string | undefined {
  return name.match(/\byear\s*([12])\b/i)?.[1]
}

/** The two regions the owner named for B*Mitzvah and Family School. */
function region(
  name: string
): { abbr: 'EB' | 'SF'; words: 'East Bay' | 'San Francisco' } | undefined {
  // The cohort after the dash names the region ("Family School - San Francisco cohort"), even when
  // the rest of the name mentions the other one; else the first region word anywhere.
  const named =
    name.match(/[-–]\s*(east bay|san francisco)\b/i)?.[1] ??
    name.match(/east bay|san francisco/i)?.[0]
  if (named === undefined) return undefined
  return /east bay/i.test(named)
    ? { abbr: 'EB', words: 'East Bay' }
    : { abbr: 'SF', words: 'San Francisco' }
}

/** `tiny` for B*Mitzvah — "BM1 EB". Needs both a ruled year and region. */
const bmitzvahTiny: Render = (name) => {
  const year = bmitzvahYear(name)
  const where = region(name)
  return year && where ? `BM${year} ${where.abbr}` : whole(name)
}

/** `short` for B*Mitzvah — "B*Mitzvah Y1 East Bay". Else whole, as before. */
const bmitzvahShort: Render = (name) => {
  const year = bmitzvahYear(name)
  const where = region(name)
  return year && where ? `B*Mitzvah Y${year} ${where.words}` : name
}

/** `tiny` for Hebrew — "Heb 1". */
const hebrewTiny: Render = (name) => {
  const number = name.match(/^\s*hebrew\s+(\d+)/i)?.[1]
  return number ? `Heb ${number}` : whole(name)
}

/**
 * `short` for Hebrew — "Hebrew 1 · Wed 4pm", from the record's own day and
 * time words ("Hebrew 1 - Wednesdays at 4pm"). A day is cut to its three-letter
 * weekday; the time is kept verbatim. A name without both prints whole.
 */
const hebrewShort: Render = (name) => {
  const match = name.match(
    /^\s*(hebrew\s+\d+)\s*[-–]\s*(mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)days?\s+at\s+(\d{1,2}(?::\d{2})?\s*[ap]m)\b/i
  )
  if (!match) return name
  const day = (match[2] ?? '').slice(0, 3)
  return `${match[1]} · ${day.charAt(0).toUpperCase()}${day.slice(1).toLowerCase()} ${match[3]}`
}

/** `tiny` for Family School — "TFS EB" / "TFS SF". */
const schoolTiny: Render = (name) => {
  const where = region(name)
  return where ? `TFS ${where.abbr}` : whole(name)
}

/** `short` for Family School — "Family School EB" / "Family School SF". */
const schoolShort: Render = (name) => {
  const where = region(name)
  return where ? `Family School ${where.abbr}` : name
}

/** `tiny` for the "other" programs (owner, 2026-10-09, #2790). */
const otherTiny: Render = (name) => {
  const key = mapKey(name)
  if (key === 'staffkids' || key === 'staffkidsatcamp') return 'Staff Kids'
  if (key === 'goldrush') return 'Gold Rush'
  // "{camp} Board": the word closes the name, so "Board Game Weekend" is not it.
  if (/(^|\s)board$/i.test(adultWeekendTitle(name))) return 'Board'
  return whole(name)
}

// ---------------------------------------------------------------------------
// The rules, one row per program. `full` has none: it is the name.
// ---------------------------------------------------------------------------

/**
 * An Adult Reg session's weekend, spelled the way the weekend itself is
 * (kindred#3213): the "Adult Reg:" prefix dropped, and a trailing parenthetical
 * read as the subtitle a weekend carries after its colon —
 * "Adult Reg: Family Camp 4 (Labor Day Weekend)" → "Family Camp 4: Labor Day Weekend".
 */
function adultRegWeekend(name: string): string {
  const weekend = name.replace(/^\s*adult reg:\s*/i, '').trim()
  if (weekend.includes(':')) return weekend
  return weekend.replace(/\s*\(([^()]+)\)\s*$/, ': $1')
}

/** The family weekend's rule for one form, read off the Adult Reg session's weekend, plus "Adults". */
function adultRegForm(rule: Render): Render {
  return (name) => `${rule(adultRegWeekend(name))} Adults`
}

const RULES: Readonly<Record<Program, Readonly<{ short: Render; tiny: Render }>>> = {
  camp: { short: raw, tiny: campTiny },
  ag: { short: agShort, tiny: agTiny },
  quest: { short: questShort, tiny: questTiny },
  // SCIT, TLI and Teen Winter Retreat
  teen: { short: raw, tiny: teenTiny },
  bmitzvah: { short: bmitzvahShort, tiny: bmitzvahTiny },
  hebrew: { short: hebrewShort, tiny: hebrewTiny },
  school: { short: schoolShort, tiny: schoolTiny },
  other: { short: raw, tiny: otherTiny },
  // The weekend rules live in `weekendNames.ts`, beside the slug the tiny label is built from.
  family: { short: weekendTitle, tiny: weekendLabel },
  // Adult Reg (kindred#3213): adult-only guests of a Family Camp weekend read as that weekend plus "Adults".
  family_adult: { short: adultRegForm(weekendTitle), tiny: adultRegForm(weekendLabel) },
  adult: { short: adultWeekendTitle, tiny: adultWeekendLabel },
}

/** The program a session_type names. */
function programOf(sessionType: string): Program {
  if (sessionType === 'scit' || sessionType === 'tli') return 'teen'
  return Object.hasOwn(RULES, sessionType) ? (sessionType as Program) : 'camp'
}

/**
 * A session's name in one form.
 *
 * @param name The session's name as CampMinder stores it. An empty one stays empty.
 * @param sessionType Its `session_type`. A row whose read carries none has to be given one, not guessed from the name.
 * @param form Which of the three; see the table at the top of this file.
 */
export function sessionName(name: string, sessionType: string, form: SessionNameForm): string {
  if (!name) return ''
  return form === 'full' ? name : RULES[programOf(sessionType)][form](name)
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
 * A session's names from `form` up, shortest first: what `namesApart` climbs. A step shorter than the first is no longer
 * name and is left out: the all-gender cabin of Taste of Camp is "Taste", but only "AG" in the short form.
 */
export function sessionNameLadder(
  { name, session_type }: TypedSessionName,
  form: SessionNameForm
): string[] {
  const first = sessionName(name, session_type, form)
  return SESSION_NAME_FORMS.slice(0, SESSION_NAME_FORMS.indexOf(form) + 1)
    .toReversed()
    .filter((f) => f === 'full' || sessionName(name, session_type, f).length >= first.length)
    .map((f) => sessionName(name, session_type, f))
}

/**
 * One season's sessions, each in `form`, except that two that would print the same both use the next longer form:
 * tiny, then short, then full (owner, 2026-12-23, #2790). In the order given.
 */
export function seasonSessionNames(
  sessions: readonly TypedSessionName[],
  form: SessionNameForm
): string[] {
  return namesApart(sessions.map((s) => sessionNameLadder(s, form)))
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
  form: SessionNameForm
): SessionNamer => namerBy(season, (s) => sessionNameLadder(s, form))

/**
 * The short form of a session that a read lists by its name alone, by the types the same read gives (`session_types`).
 * A line that is no session ("in more than one") has no type, and stays as it is.
 */
export function listedSessionName(name: string, types: Readonly<Record<string, string>>): string {
  const type = types[name]
  return type === undefined ? name : sessionName(name, type, 'short')
}
