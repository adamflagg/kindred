/**
 * Analytics › Today (#3207 PR 8): the page's pure model, kept apart from the cards so every rule the owner
 * ruled is pinned by a unit test (todayModel.test.ts).
 */
import { andList } from '../../../utils/andList'
import { isApart } from '../../../utils/notCompared'
import type { ApiSeasonsNotCompared } from '../../../types/api-types'
import type { DefinitionNote } from '../../../kit/DefinitionNotes'
import type {
  ApiTodayLengthComparison,
  ApiTodayLengths,
  ApiTodayPriorPart,
  ApiTodaySessionRow,
  ApiTodayTotal,
} from '../../../types/api-types'
import {
  listedSessionName,
  namedRow,
  seasonSessionNames,
  sessionName,
} from '../../../utils/sessionName'
import { hasLength } from '../../../utils/sessionTypePredicates'
import { lengthPhrase, noProgramIn } from '../../../utils/noProgramIn'
import { lengthSum, nothingButLosses } from '../../../utils/lengthComparisonData'
import { maxGap, maxWaits, placesLeft } from '../../../utils/sessionMax'

/**
 * PM-8 A: Today compares with last year at the same registration day all year and never with its
 * final. 'none' is the one exception: a season with no anchor has no same day, so no comparison.
 */
export type PriorBasis = 'same_point' | 'none'
export type FillBasis = 'max' | 'goal'

/** `?fill=`; a link kept from when Capacity read "Bunk plan" says `plan`. */
export function fillAsked(param: string | null): FillBasis | null {
  if (param === 'plan') return 'max'
  return param === 'goal' || param === 'max' ? param : null
}

/**
 * What Session fill measures against (owner, 2026-12-23): what the address asks for, else the budget goal, else,
 * in a season with no goal entered at all, Capacity. The season's goals decide, never the pick's.
 */
export function fillBasisOf(
  asked: FillBasis | null,
  season: { season_has_goals: boolean }
): FillBasis {
  return asked ?? (season.season_has_goals ? 'goal' : 'max')
}

/**
 * Every change on the page says what it compares with: always the same day, all year. With no
 * same day ('none') it says "no comparison" and the "vs" headers are hidden (owner call 2026-10-26):
 * never another year's date in its place.
 */
export function basisWords(basis: PriorBasis, priorYear: number): string {
  return basis === 'same_point' ? `vs same day ${String(priorYear)}` : 'no comparison'
}

/** The page's basis from a compare answer: the same point, or none when there is no day to read. */
export function priorBasisOf(prior: { prior_basis?: string | null } | undefined): PriorBasis {
  return prior?.prior_basis === 'unavailable' || prior?.prior_basis === null ? 'none' : 'same_point'
}

/**
 * With a length picked: "No 2.5-week program in 2026" when a season ran no session that long, so there is no gain
 * or loss to show. Null when there is a comparison, or no length is picked. The length is the answer's own: the page
 * holds the last pick's answer while the next loads.
 */
export function noProgramWords(length: ApiTodayLengthComparison | null | undefined): string | null {
  return length?.missing_year
    ? noProgramIn(length.durations, length.missing_year, length.teens_only === true)
    : null
}

/** "Registration day 91" (the priority date is day 1), or the days before it, or nothing without an anchor. */
export function registrationDayWords(
  dayOffset: number | null | undefined,
  priorityLabel: string | null
): string | null {
  if (dayOffset == null) return null
  if (dayOffset < 0) {
    return priorityLabel ? `Before priority registration, which opens ${priorityLabel}` : null
  }
  if (dayOffset === 0) return 'Priority registration, day 1'
  return `Registration day ${String(dayOffset + 1)}`
}

/** One Session fill row: a session, or one cabin group of the one session the scope picks. */
export interface FillRow {
  readonly key: string
  readonly name: string
  readonly sessionCmId: number
  readonly sessionType: string
  readonly enrolled: number
  readonly waitlisted: number
  readonly max: number | null
  /** "Max not set", naming what it waits on when the others have theirs. */
  readonly maxGap: string
  readonly goal: number | null
  /** "goal not set yet", naming the session or all-gender cabin it waits on when the others have theirs. */
  readonly goalGap: string
  /** A cabin group: the goal and the Max are its session's, not the group's. */
  readonly perSession: boolean
  /** Last year's figure from the session's own match (ruling #15); null when nothing matched. */
  readonly prior: number | null
  /**
   * PR 8b: the breakdown when more than one last-year session makes up `prior`: the matched session (or its
   * parts) first, then each embedded session that folded in (`folded`). Campers in more than one of them count
   * once in `prior`, so a last, negative line takes the repeats off.
   */
  readonly priorParts: readonly ApiTodayPriorPart[] | null
  readonly parts: ApiTodaySessionRow['parts']
  /**
   * This year's side of the comparison: `enrolled`, or, on the row that carries a split's comparison (several
   * sessions this year continue one of last year's), the campers in all its parts, each once.
   */
  readonly compared: number
  /** Last year cancelled it: in every figure of this year, and nothing stands beside it. */
  readonly apart: boolean
  /** A part of a split: the other parts' names on the row with the comparison, that row's name on the rest. */
  readonly splitWith: readonly string[] | null
  /** How long the row it is counted with runs, as a length pick can leave that row out of view. */
  readonly splitLength: string | null
}

/** Each session's type by its name, this season and last (`session_types`). */
export type SessionTypes = Readonly<Record<string, string>>

const PART_NAMES: Record<string, string> = { Girls: 'Girls', Boys: 'Boys', AG: 'AG cabins' }

/** Why a session has no goal to show. */
export function goalGap(
  row: Pick<ApiTodaySessionRow, 'goal_missing'>,
  types: SessionTypes,
  year: number
): string {
  const names = row.goal_missing?.map((name) => listedSessionName(name, types, year))
  return `goal not set yet${names?.length ? ` for ${names.join(', ')}` : ''}`
}

/** The table's rows: each session, or, for a one-session scope, that session's cabin groups (the mock). */
export function scopeRows(
  rows: readonly ApiTodaySessionRow[],
  oneSession: boolean,
  types: SessionTypes,
  year: number,
  told?: ApiSeasonsNotCompared | null
): FillRow[] {
  const only = rows[0]
  // A split's parts compare together, so a part has no comparison by cabin group and stays one row
  if (oneSession && rows.length === 1 && only && only.parts.length > 1 && !only.split_with) {
    return only.parts.map((p) => ({
      key: `${String(only.session_cm_id)}-${p.label}`,
      name: PART_NAMES[p.label] ?? p.label,
      sessionCmId: only.session_cm_id,
      sessionType: only.session_type,
      enrolled: p.enrolled,
      waitlisted: p.waitlisted,
      max: null,
      maxGap: 'Max is set per session',
      goal: null,
      goalGap: 'goal is set per session',
      perSession: true,
      prior: p.prior,
      priorParts: p.prior_parts ?? null,
      parts: [{ ...p, label: '' }],
      compared: p.enrolled,
      apart: isApart(told, only),
      splitWith: null,
      splitLength: null,
    }))
  }
  return rows.map((r) => ({
    key: `${String(r.session_cm_id)}-${r.session_name}`,
    name: sessionName(r.session_name, 'short', year),
    sessionCmId: r.session_cm_id,
    sessionType: r.session_type,
    enrolled: r.enrolled,
    waitlisted: r.waitlisted,
    max: r.max,
    maxGap: maxGap(maxWaits(r, year)),
    goal: r.goal,
    goalGap: goalGap(r, types, year),
    perSession: false,
    prior: r.prior,
    priorParts: r.prior_parts ?? null,
    parts: r.parts,
    compared: r.compared_enrolled ?? r.enrolled,
    apart: isApart(told, r),
    splitWith: r.split_with?.map((name) => listedSessionName(name, types, year)) ?? null,
    splitLength: r.split_length ?? null,
  }))
}

const GROUPS = [
  { key: 'camp', label: 'At Camp', types: ['main', 'embedded', 'ag'] },
  { key: 'quest', label: 'Quests', types: ['quest'] },
  { key: 'teen', label: 'Teens', types: ['scit', 'tli'] },
]

/**
 * The table's groups in session order, each with the grey rows its last year needs; named only when there is more
 * than one.
 */
export function fillGroups(
  rows: readonly FillRow[],
  outside: ApiTodayTotal['outside_rows'] = {}
): Array<{
  label: string | null
  rows: FillRow[]
  outside: ApiTodayTotal['outside_rows'][string]
}> {
  const groups = GROUPS.map(({ key, label, types }) => ({
    label,
    rows: rows.filter((r) => types.includes(r.sessionType)),
    outside: outside[key] ?? [],
  })).filter((g) => g.rows.length + g.outside.length > 0)
  return groups.length > 1 ? groups : groups.map((g) => ({ ...g, label: null }))
}

export interface FillTotal {
  readonly enrolled: number
  readonly waitlisted: number
  readonly max: number | null
  /** Enrolled in the rows that have a Max: the total's fill reads only those. */
  readonly maxEnrolled: number
  readonly goal: number | null
  readonly goalEnrolled: number
  /** Last year in every session; null when it ran none. */
  readonly prior: number | null
  /** This year's side of the change: Enrolled, unless a split is compared once (one picked, or in two lengths). Null
   *  when last year cancelled all of it: no change, whatever else last year ran. */
  readonly compared: number | null
  /**
   * PR 8b, with one session picked: when anything folded in, last year's session by name (each part named), then
   * each folded session, added up by name.
   */
  readonly priorParts: readonly ApiTodayPriorPart[] | null
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0)

/** The total row. `every` is what it compares; with one session picked there is none, and its rows add up to it. */
export function fillTotal(rows: readonly FillRow[], every?: ApiTodayTotal | null): FillTotal {
  const withMax = rows.filter((r) => r.max != null)
  const withGoal = rows.filter((r) => r.goal != null)
  const matched = rows.filter((r) => r.prior != null)
  const own = matched.length ? sum(matched.map((r) => r.prior ?? 0)) : null
  return {
    enrolled: sum(rows.map((r) => r.enrolled)),
    waitlisted: sum(rows.map((r) => r.waitlisted)),
    max: withMax.length ? sum(withMax.map((r) => r.max ?? 0)) : null,
    maxEnrolled: sum(withMax.map((r) => r.enrolled)),
    goal: withGoal.length ? sum(withGoal.map((r) => r.goal ?? 0)) : null,
    goalEnrolled: sum(withGoal.map((r) => r.enrolled)),
    prior: every ? every.prior : own,
    compared: every ? every.compared_enrolled : sum(matched.map((r) => r.compared)),
    priorParts: every ? null : totalBreakdown(matched, own),
  }
}

/**
 * The total's breakdown (PR 8b): the matched sessions' own figures, then each folded session by name. A row's
 * matched parts (last year's session in parts) count with the matched sessions; only `folded` parts fold.
 */
function totalBreakdown(
  matched: readonly FillRow[],
  prior: number | null
): ApiTodayPriorPart[] | null {
  const folded = addByName(matched, true)
  if (prior == null || folded.size === 0) return null
  const added = sum([...folded.values()])
  const foldedParts = [...folded].map(([name, n]) => ({ name, prior: n, folded: true }))
  if (!matched.every((r) => r.perSession)) {
    const host = `${String(matched.length)} matched ${matched.length === 1 ? 'session' : 'sessions'}`
    return [{ name: host, prior: prior - added, folded: false }, ...foldedParts]
  }
  // One session's cabin groups: last year's session by name. In parts, every group lists each part, so the
  // parts add up exactly; one session alone takes the rest of the total, as a group may list nothing.
  const own = addByName(matched, false)
  if (own.size > 1)
    return [...[...own].map(([name, n]) => ({ name, prior: n, folded: false })), ...foldedParts]
  const host = [...own.keys()][0] ?? ''
  return [{ name: host, prior: prior - added, folded: false }, ...foldedParts]
}

/** The rows' breakdown parts that folded in (or, with false, the matched ones), added up by name. */
function addByName(rows: readonly FillRow[], folded: boolean): Map<string, number> {
  const out = new Map<string, number>()
  for (const r of rows)
    for (const p of r.priorParts ?? [])
      if (p.folded === folded) out.set(p.name, (out.get(p.name) ?? 0) + p.prior)
  return out
}

/** How full: "83%", or a dash with nothing to measure against. */
export const fillPct = (enrolled: number, of: number | null) =>
  of ? `${String(Math.round((enrolled / of) * 100))}%` : '—'

/** One program length under Session fill: this year's sessions of it, and what last year's add up to. */
export interface LengthFillRow {
  /** The filter's name for the length: "2.5-week". */
  readonly length: string
  readonly name: string
  /** False when this year runs no session of it, so there is nothing enrolled to show. */
  readonly ran: boolean
  /** The sessions counted, in session order: "Session 2 · Session 3". */
  readonly sessions: string
  readonly enrolled: number
  /** Null while any of its sessions waits on one: never a partial figure. */
  readonly max: number | null
  readonly goal: number | null
  readonly maxGap: string
  readonly goalGap: string
  readonly prior: number | null
  readonly priorParts: readonly ApiTodayPriorPart[] | null
  readonly priorSessions: string
  /** Its sessions last year cancelled, by name, and their campers: in `enrolled`, and in no change. */
  readonly cancelled: string
  readonly apart: number
  /** This year's side of its change; null when last year cancelled all of its sessions: no change, whatever `prior` is. */
  readonly compared: number | null
}

export interface LengthFill {
  readonly rows: readonly LengthFillRow[]
  /** Session fill's own total, over its camp sessions. */
  readonly total: FillTotal
  /** How the changes make the total's, when a length only one season ran shows none of its own. */
  readonly note: string | null
  /** Session fill also lists a quest or a teen program, which no length counts. */
  readonly campOnly: boolean
  /** The lengths picked: `rows` are theirs alone. With one, the table has no total and nothing to add up. */
  readonly picked: readonly string[]
}

/** The sum of a length's figures, or null while any session has none. */
function whole(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((v) => v !== null)
  return known.length && known.length === values.length ? sum(known) : null
}

/**
 * Session fill's camp sessions by program length (owner, 2026-12-22). A session counts under its own length in its own
 * season, so a length compares with every session of it last year, and they add up to Session fill's total.
 */
export function lengthFill(data: {
  rows: readonly ApiTodaySessionRow[]
  lengths?: ApiTodayLengths | null | undefined
  session_types?: SessionTypes | undefined
  durations?: readonly string[] | undefined
  not_compared?: ApiSeasonsNotCompared | null | undefined
  year: number
}): LengthFill | null {
  const lengths = data.lengths
  if (!lengths) return null
  const { session_types: types = {}, year } = data
  const short = (r: ApiTodaySessionRow) => sessionName(r.session_name, 'short', year)
  const camp = data.rows.filter((r) => hasLength(r.session_type))
  const rows = lengths.rows.map((l): LengthFillRow => {
    const here = camp.filter((r) => l.session_cm_ids.includes(r.session_cm_id))
    const names = seasonSessionNames(here.map(namedRow), 'short', year)
    const gone = here.filter((r) => isApart(data.not_compared, r))
    const waiting = (has: (r: ApiTodaySessionRow) => boolean) => here.filter((r) => !has(r))
    const noMax = waiting((r) => r.max != null)
    const waitsOnMax = noMax.flatMap((r) => (r.max_missing ? maxWaits(r, year) : [short(r)]))
    const maxNamed = noMax.length < here.length || noMax.some((r) => r.max_missing?.length)
    const noGoal = waiting((r) => r.goal != null)
    const goalWaits = noGoal.flatMap(
      (r) => r.goal_missing?.map((name) => listedSessionName(name, types, year)) ?? [short(r)]
    )
    const goalNamed =
      noGoal.length < here.length || noGoal.some((r) => (r.goal_missing?.length ?? 0) > 0)
    const enrolled = sum(here.map((r) => r.enrolled))
    const apart = sum(gone.map((r) => r.enrolled))
    return {
      length: l.length,
      name: l.length === 'unknown' ? 'No dates set' : lengthPhrase(l.length),
      ran: here.length > 0,
      sessions: names.join(' · '),
      enrolled,
      max: whole(here.map((r) => r.max)),
      goal: whole(here.map((r) => r.goal)),
      maxGap: maxGap(maxNamed ? waitsOnMax : []),
      goalGap: `goal not set yet${goalNamed ? ` for ${goalWaits.join(', ')}` : ''}`,
      prior: l.prior,
      priorParts: l.prior_sessions.length > 1 ? l.prior_sessions : null,
      priorSessions: seasonSessionNames(
        l.prior_sessions.map((p) => ({ name: p.name, session_type: types[p.name] ?? '' })),
        'short',
        year - 1
      ).join(' · '),
      cancelled: andList(gone.map(short)),
      apart,
      compared: gone.length > 0 && gone.length === here.length ? null : enrolled - apart,
    }
  })
  const ran = rows.flatMap((r) => (r.prior === null ? [] : [r.prior]))
  const fill = fillTotal(scopeRows(camp, false, types, year))
  const total = {
    ...fill,
    compared: rows.every((r) => !r.ran || r.compared === null)
      ? null
      : fill.enrolled - sum(rows.map((r) => r.apart)),
    prior: ran.length ? sum(ran) : null,
  }
  const picked = data.durations ?? []
  return {
    rows,
    total,
    note: picked.length === 1 ? null : lengthNote(rows, total, data.year),
    campOnly: camp.length < data.rows.length,
    picked,
  }
}

function lengthNote(
  rows: readonly LengthFillRow[],
  { compared, prior }: FillTotal,
  year: number
): string | null {
  const gains = rows.filter((r) => r.prior === null && r.enrolled > r.apart)
  const losses = rows.filter((r) => !r.ran && (r.prior ?? 0) > 0)
  const unmatched = rows.filter((r) => r.ran && r.compared === null && (r.prior ?? 0) > 0)
  if (prior === null || gains.length + losses.length + unmatched.length === 0) return null
  const named = (found: readonly LengthFillRow[]) =>
    found.map((r) => [r.length, r.prior ?? 0] as const)
  if (compared === null) return `${nothingButLosses(named([...losses, ...unmatched]))}.`
  return `${lengthSum({
    changes: rows.flatMap((r) =>
      r.ran && r.prior !== null && r.compared !== null ? [r.compared - r.prior] : []
    ),
    gains: gains.map((r) => [r.length, r.enrolled - r.apart]),
    losses: named(losses),
    unmatched: named(unmatched),
    year,
    total: compared - prior,
  })}.`
}

export interface OpenPlace {
  readonly words: string
  readonly full: boolean
}

/**
 * A session's open places: "full" at its Max (or how far over), and "n available" once it passes the Availability page's
 * limited threshold (percent). Null with room to spare, and with no Max: that is never open space.
 */
export function openPlaces(
  row: Pick<FillRow, 'enrolled' | 'max'>,
  limitedThreshold: number
): OpenPlace | null {
  if (!row.max) return null
  const left = row.max - row.enrolled
  if (left === 0) return { words: 'full', full: true }
  if (left < 0) return { words: placesLeft(left), full: true }
  if ((row.enrolled / row.max) * 100 < limitedThreshold) return null
  return { words: `${placesLeft(left)} available`, full: false }
}

export type TodayNoteKey = 'enrolled' | 'same' | 'dash' | 'sessions' | 'fill' | 'pace' | 'recent'

export interface TodayNote extends DefinitionNote {
  readonly key: TodayNoteKey
}

interface NoteInputs {
  readonly basis: PriorBasis
  readonly dayOffset: number | null | undefined
  readonly priorYear: number
  /** Something on the page reads "—" for a figure last year can't be rebuilt for. */
  readonly dash: boolean
  /** Null while Session fill loads: its note is left out, and keeps its number. */
  readonly fill: FillBasis | null
  /** Session fill failed to load: with no basis, its note goes and takes no number. */
  readonly fillFailed?: boolean
  /** Newly enrolled is showing (it folds away when empty). */
  readonly recent: boolean
  /** Newly enrolled's "+N joined waitlists" line is showing (the note explains it only then). */
  readonly recentWaitlist: boolean
  /** Several sessions this year continue one of last year's (the same-day note explains it only then). */
  readonly split?: boolean
  /** One session this year continues several of last year's (explained only then, too). */
  readonly merge?: boolean
  /** A length is picked: the headline and Pace compare it whole, Session fill each session with its own match. */
  readonly byLength?: boolean
  /** Several sessions or groups are picked together. */
  readonly severalPicked?: boolean
  /** Session fill's total compares every session: not one picked, and there is a same day. */
  readonly total?: boolean
  /** The by-length table shows under Session fill. */
  readonly lengths?: boolean
  /** `noProgramWords`: a season ran nothing that long, so the length has no comparison. */
  readonly noProgram?: string | null
  /** `datesUnreadableLine`: there is no same day because the dates could not be read, not because none are set. */
  readonly datesUnread?: string | null
}

/** The page's numbered notes (decision 11), in page order, only the ones that show; never on hover. */
export function todayNotes(i: NoteInputs): TodayNote[] {
  const py = String(i.priorYear)
  const fold = `A ${py} embedded session with no ${String(i.priorYear + 1)} match is added to the ${py} figure of the session whose dates contain it (dotted figures show the breakdown)${i.byLength ? '' : `; with ${i.severalPicked ? 'sessions' : 'one session'} picked, the headline counts each camper in them once`}.`
  const split = i.split
    ? ` When several ${String(i.priorYear + 1)} sessions continue one ${py} session, they compare with it together, each camper counted once.`
    : ''
  const merge = i.merge
    ? ` When one ${String(i.priorYear + 1)} session continues several ${py} sessions, a camper in more than one of them counts once.`
    : ''
  const total = !i.total
    ? ''
    : i.byLength
      ? ` The total adds them up, with any ${py} session of that length not offered this year.`
      : i.severalPicked
        ? ` The total adds up the picked sessions, and what each compares with.`
        : ` The total counts every session in both years.`
  const lengths =
    i.lengths && !i.byLength
      ? ` By program length sets every session of a length in ${String(i.priorYear + 1)} beside every one in ${py}, all-gender cabins with their session.`
      : ''
  const own = `compares with its own match in ${py} (the same session, a renamed one, or the same name${i.byLength ? '' : '; teen programs by program'}).${split}${merge}${total} ${fold}${lengths}`
  const whole = i.noProgram
    ? ''
    : `With a length picked, the headline, Pace and By program length compare every session of that length in ${String(i.priorYear + 1)} with every one in ${py}, all-gender cabins with their session. `
  const pairs = i.byLength
    ? `${whole}In Session fill, each session ${own} A session can change length from one season to the next, so the two can differ. Quests and teen programs are left out.`
    : `Each session ${own}`
  const comparison =
    i.basis === 'same_point'
      ? `Same day: ${String(i.priorYear)}'s registration on this day, counted from priority day${
          i.dayOffset != null && i.dayOffset >= 0
            ? ` (today is day ${String(i.dayOffset + 1)})`
            : ''
        }. Enrolled then means approved by that day and not cancelled by it. Registration never closes: families come off waitlists until the day before a session starts, so every change on this page compares this way, all year, even after the season. ${pairs}`
      : `${i.datesUnread?.replace(/\.$/, '') ?? `No comparison: this season's or ${py}'s registration dates aren't set in Kindred`}, so there is no same registration day to read ${py} at. Today never compares with another day in its place.`
  const same = i.noProgram
    ? `${i.noProgram}, so the headline, Pace and By program length show no gain or loss. ${comparison}`
    : comparison
  const fill =
    i.fill === 'max'
      ? 'Fill: Capacity is the most campers we would enroll in a session, its Max in Manage › Registration, with its all-gender cabins\' added, as on Overview, Availability and Forecast. It answers "could we take more?", and counts enrolled campers only. It is not the beds in the cabin plan. A session is "full" at its Max and shows the places available once Availability calls it limited; with none set it reads "Max not set", which does not mean there is room, and the total compares only the sessions that have one.'
      : `Fill: Goal is the participant goal set for each session in the budget config, with its all-gender cabins' goals, as on Forecast. It answers "is registration on plan?". Goals are usually set in October; until each of them has one, the session reads "goal not set yet".`
  const all: Array<[TodayNoteKey, string, boolean]> = [
    [
      'enrolled',
      'Enrolled: campers with a summer enrollment in this scope, each counted once however many sessions they hold. Waiting for approval and Incomplete are separate rows and are never added in.',
      true,
    ],
    ['same', same, true],
    [
      'dash',
      `A dash (—): a waitlist, Waiting for approval and Incomplete can't be rebuilt for a day in ${String(i.priorYear)}, so they have no comparison.`,
      i.dash,
    ],
    [
      'sessions',
      'Camper-sessions: Session fill and Pace count enrollments, so a camper in two sessions counts twice. That is why their totals run higher than Enrolled.',
      true,
    ],
    ['fill', fill, i.fill !== null || !i.fillFailed],
    [
      'pace',
      `Pace: camper-sessions enrolled on each day, from the day the office enrolled them until the day they cancelled. Today's point is Session fill's total. ${py} is who was enrolled on the same registration day, in ${i.byLength ? 'every session of that length' : i.severalPicked ? 'the sessions the picked ones compare with' : 'every session that season ran'}.`,
      true,
    ],
    [
      'recent',
      `Newly enrolled: enrollments whose Enrolled on day (the camp-time day the camper became enrolled) falls in the last 7 days, newest first. One line per camper per day: a camper who joined several sessions that day shows the first and "+N more". The six newest lines are listed; View all opens every one.${
        i.recentWaitlist
          ? ' Waitlist joins are counted on the last line, not listed: a join is the day the sync first saw them waitlisted, or their registration day when they were waitlisted before the first sync saw them.'
          : ''
      }`,
      i.recent,
    ],
  ]
  return (
    all
      .filter(([, , shown]) => shown)
      .map(([key, text], idx) => ({ key, n: idx + 1, text }))
      // Numbered first, then left out: the notes after it never renumber when the basis arrives
      .filter((note) => note.key !== 'fill' || i.fill !== null)
  )
}

/** A note's number by key (the cards mark their figures with it). */
export function noteNumber(notes: readonly TodayNote[], key: TodayNoteKey): number | undefined {
  return notes.find((n) => n.key === key)?.n
}

/** A read that failed before it ever had an answer, so what stands on it has nothing to stand on. */
export const neverLoaded = (read: { data: unknown; error: Error | null } | null | undefined) =>
  read != null && read.error !== null && read.data === undefined
