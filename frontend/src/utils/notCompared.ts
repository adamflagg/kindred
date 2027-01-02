/**
 * The one note about a session camp cancelled in one of two seasons side by side, on every Analytics page: which, how
 * many and why (owner, Jan 1, 2027). The server decides what is not compared (`left_out` in
 * api/services/season_pairing.py); this only says it. The rule: docs/architecture/analytics-counting-rules.md.
 */
import { andList } from './andList'
import { formatCount } from './numberFormat'
import { pickedSessionName } from './sessionName'
import { isTeenProgram } from './sessionTypePredicates'
import type { ApiApartSession, ApiNotCompared, ApiSeasonsNotCompared } from '../types/api-types'

/**
 * What the page does with such a session:
 * - `forecast`, `today`, `line` (Velocity, Trends > Cancellations), `day1`, `trends` (Trends > Overview): this season
 *   keeps it in its own figures, and only the change leaves it out
 * - `compare` (Overview, Geographic, Waitlist, Cancellations): both seasons leave it out
 * - `follows` (Retention, Session Flow): nobody is left out, people can move to another session
 */
export type NotComparedOn =
  'forecast' | 'today' | 'line' | 'day1' | 'trends' | 'compare' | 'follows'

/** One view's facts; `cancelled_seasons` and `nothing_left` only where the read is of two seasons in one view. */
type Told = Partial<ApiNotCompared & ApiSeasonsNotCompared>

interface Seasons {
  year: number
  otherYear: number
}

export interface NotComparedNote {
  /** Bold before the text. Null where the text itself says there is no comparison, or nobody is left out. */
  label: 'Not compared:' | null
  text: string
}

const were = (sessions: readonly ApiApartSession[]) => (sessions.length === 1 ? 'was' : 'were')
const it = (sessions: readonly ApiApartSession[]) => (sessions.length === 1 ? 'it' : 'them')
const isIt = (sessions: readonly ApiApartSession[]) =>
  sessions.length === 1 ? 'it is' : 'they are'

const campersOf = (sessions: readonly ApiApartSession[]) =>
  sessions.reduce((n, s) => n + (s.campers ?? 0), 0)

/** As the page prints them, each in the season that ran it. */
const namesIn = (sessions: readonly ApiApartSession[], season: number) =>
  sessions.map((s) => pickedSessionName({ name: s.name, year: season }))

/** "Taste of Camp and River Quest were cancelled in 2024", each named as `season`, which ran them, calls it. */
const cancelledIn = (sessions: readonly ApiApartSession[], season: number, cancelled: number) =>
  `${andList(namesIn(sessions, season))} ${were(sessions)} cancelled in ${String(cancelled)}`

/** The line in place of a comparison that a cancellation leaves nothing of; null while there is one. */
export function nothingToCompare(
  told: Told | null | undefined,
  { year, otherYear }: Seasons
): string | null {
  if (told?.cancelled_seasons?.length)
    return `${andList(told.cancelled_seasons.map(String))} ${told.cancelled_seasons.length === 1 ? 'is' : 'are'} not compared: all ${told.cancelled_seasons.length === 1 ? 'its' : 'their'} sessions were cancelled.`
  if (!told?.nothing_left) return null
  const [sessions, ran, cancelled] = told.this_year?.length
    ? [told.this_year, year, otherYear]
    : [told.prior ?? [], otherYear, year]
  return sessions.length > 0
    ? `${cancelledIn(sessions, ran, cancelled)}, so there is nothing to compare.`
    : 'No comparison: what is shown here was cancelled in one of the two years.'
}

/**
 * The season a list opens beside on a page with Compare on, so that it is as long as the figure it opens from: undefined
 * where both seasons count everything.
 */
export const listedBeside = (
  told: Told | null | undefined,
  season: number | null
): number | undefined =>
  told && !told.nothing_left && (told.this_year?.length || told.prior?.length)
    ? (season ?? undefined)
    : undefined

/** Whether a row of this season is one the other season cancelled. A teen program is told once for all its sessions. */
export const isApart = (
  told: Told | null | undefined,
  row: { session_cm_id: number; session_type: string }
): boolean =>
  (told?.this_year ?? []).some(
    (s) =>
      s.cm_id === row.session_cm_id || (isTeenProgram(s) && s.session_type === row.session_type)
  )

/** This season's sessions that the other one cancelled. */
function thisYears(
  on: NotComparedOn,
  sessions: readonly ApiApartSession[],
  { year, otherYear }: Seasons,
  total: string | undefined
): string {
  const lead = cancelledIn(sessions, year, otherYear)
  const campers = campersOf(sessions)
  const count = `${sessions.length === 1 ? 'its' : 'their'} ${formatCount(campers)} count in`
  switch (on) {
    case 'forecast':
    case 'today': {
      if (campers === 0) return `${lead}, so ${isIt(sessions)} not in the change.`
      const where =
        on === 'forecast' ? 'Enrolled' : total === undefined ? 'the total' : `the ${total}`
      return `${lead}, so ${count} ${where} but not in the change.`
    }
    case 'line':
      return `${lead}. ${sessions.length === 1 ? 'It is' : 'They are'} in ${String(year)}’s line, but not in the change.`
    case 'day1':
      return `${lead}, so ${isIt(sessions)} not in “vs ${String(otherYear)}”.`
    case 'trends':
      return `${lead}, so ${isIt(sessions)} in no change next to that year.`
    case 'compare':
      return `${lead}, so both years leave ${it(sessions)} out here.${total === undefined ? '' : ` With ${it(sessions)}, ${String(year)} has ${total}.`}`
    case 'follows':
      return `${lead}, so none of ${String(otherYear)}’s campers were in ${it(sessions)}.`
  }
}

/** The earlier seasons' sessions that this one cancelled. */
function earlier(on: NotComparedOn, told: Told, { year, otherYear }: Seasons): string[] {
  const prior = told.prior ?? []
  const older = told.two_year ?? []
  const lead = (sessions: readonly ApiApartSession[], ran: number) =>
    cancelledIn(sessions, ran, year)
  const figure = (sessions: readonly ApiApartSession[], ran: number) => {
    const campers = campersOf(sessions)
    return campers === 0 ? String(ran) : `${String(ran)} (${formatCount(campers)})`
  }
  if (prior.length > 0) {
    if (on === 'line')
      return [`${lead(prior, otherYear)}. ${String(otherYear)}’s line leaves ${it(prior)} out too.`]
    if (on === 'trends')
      return [`${lead(prior, otherYear)}, so ${isIt(prior)} in no change next to that year.`]
    if (on === 'compare')
      return [`${lead(prior, otherYear)}, so both years leave ${it(prior)} out here.`]
    if (on === 'follows')
      return [
        `${lead(prior, otherYear)}. ${prior.length === 1 ? 'Its' : 'Their'} ${String(otherYear)} campers could return to another session.`,
      ]
  }
  const sameNames = andList(namesIn(prior, otherYear)) === andList(namesIn(older, otherYear - 1))
  if (prior.length > 0 && older.length > 0 && sameNames)
    return [
      `${lead(prior, otherYear)}, so ${figure(prior, otherYear)} and ${figure(older, otherYear - 1)} leave ${it(prior)} out too.`,
    ]
  return [[prior, otherYear] as const, [older, otherYear - 1] as const].flatMap(
    ([sessions, ran]) =>
      sessions.length > 0
        ? [`${lead(sessions, ran)}, so ${figure(sessions, ran)} leaves ${it(sessions)} out too.`]
        : []
  )
}

/** The note of one page, or null with nothing cancelled. `total`: the page's own figure with the session in it, in words. */
export function notComparedNote(
  on: NotComparedOn,
  told: Told | null | undefined,
  { year, otherYear, total }: Seasons & { total?: string | undefined }
): NotComparedNote | null {
  if (!told) return null
  const seasons = { year, otherYear }
  // People of a cancelled session can be followed to another one, unless the whole season was cancelled
  const nothing =
    on === 'follows' && !told.cancelled_seasons?.length ? null : nothingToCompare(told, seasons)
  if (nothing !== null) return { label: null, text: nothing }
  const sentences = [
    ...(told.this_year?.length ? [thisYears(on, told.this_year, seasons, total)] : []),
    ...earlier(on, told, seasons),
  ]
  if (sentences.length === 0) return null
  return { label: on === 'follows' ? null : 'Not compared:', text: sentences.join(' ') }
}

/** What a page's files say of it (`FileNotes`): a line each. */
export const notComparedInFiles = (
  ...notes: ReadonlyArray<NotComparedNote | null>
): readonly string[] =>
  notes.flatMap((note) =>
    note === null ? [] : [note.label === null ? note.text : `${note.label} ${note.text}`]
  )
